import { Inject, Injectable, Logger } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { MailTemplates } from '../../mail/mail-templates';
import { Mailer } from '../../mail/mailer';
import { ProjectErrors } from '../../projects/projects.errors';
import {
  type MemberRole,
  type Membership,
  Roles,
} from '../../workspaces/roles';
import { NotificationsRepository } from '../repositories/notifications.repository';
import { RealtimeService } from '../../realtime/realtime.service';

const LIMIT = 30;

/** What a person can switch on and off, per channel. */
export const EVENTS = [
  'run_failed',
  'assigned',
  'test_activity',
  'bug_activity',
  'ai_finished',
  'workspace',
  'billing',
] as const;
export type NotificationEvent = (typeof EVENTS)[number];
export type Preference = {
  event: NotificationEvent;
  app: boolean;
  email: boolean;
};
/** In the app unless switched off; by email only when asked for. */
const DEFAULTS = { app: true, email: false };

export type Notice = {
  event: NotificationEvent;
  /** one of the two is needed */
  workspaceId?: string;
  projectId?: string;
  /** who is told: these people, or everyone with one of these roles; neither = the whole workspace */
  to?: (string | null | undefined)[];
  roles?: MemberRole[];
  /** the person who did it is not told about it */
  except?: string | null;
  kind: 'fail' | 'pass' | 'ai' | 'mention' | 'info';
  /** a fixed English phrase, so the FE can translate it */
  title: string;
  /** the details: names and numbers. The project name is put in front of it. */
  body?: string;
  href?: string;
};

/** In-app notifications (the bell) and the sidebar counts. */
@Injectable()
export class NotificationsService {
  private readonly log = new Logger(NotificationsService.name);

  constructor(
    private readonly repo: NotificationsRepository,
    private readonly mailer: Mailer,
    private readonly realtime: RealtimeService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  /** Never throws: a notification must not fail what it is about. */
  async send(notice: Notice) {
    try {
      const project = notice.projectId
        ? await this.repo.workspaceOf(notice.projectId)
        : undefined;
      const workspaceId = notice.workspaceId ?? project?.workspaceId;
      const userIds = notice.to?.filter((id): id is string => !!id);
      if (!workspaceId || (userIds && !userIds.length)) return;
      const people = await this.repo.members(workspaceId, {
        userIds,
        roles: notice.roles,
        projectId: notice.projectId,
      });
      const body = [project?.name, notice.body].filter(Boolean).join(' · ');
      const told = people.filter((p) => p.userId !== notice.except);
      if (!told.length) return;
      const off = await this.repo.preferences(
        workspaceId,
        told.map((p) => p.userId),
        notice.event,
      );
      const wants = (userId: string, channel: 'in_app' | 'email') =>
        off.find((o) => o.userId === userId && o.channel === channel)
          ?.enabled ?? (channel === 'in_app' ? DEFAULTS.app : DEFAULTS.email);

      const projectId = project ? (notice.projectId ?? null) : null;
      const rows = told
        .filter((p) => wants(p.userId, 'in_app'))
        .map((p) => ({
          userId: p.userId,
          workspaceId,
          projectId,
          kind: notice.kind,
          title: notice.title,
          body: body.slice(0, 500),
          href: notice.href ?? null,
        }));
      if (rows.length) {
        await this.repo.insert(rows);
        for (const r of rows)
          this.realtime.emitToUser(r.userId, workspaceId, projectId);
      }

      // not awaited: a slow mail server must not slow down what the notice is about
      for (const p of told.filter((x) => wants(x.userId, 'email')))
        void this.mailer
          .send(
            MailTemplates.notification({
              to: p.email,
              title: notice.title,
              body,
              url: this.cfg.appUrl.replace(/\/$/, '') + (notice.href ?? ''),
              appUrl: this.cfg.appUrl.replace(/\/$/, ''),
            }),
          )
          .catch((e: unknown) =>
            this.log.warn(`"${notice.title}" was not emailed — ${String(e)}`),
          );
    } catch (e) {
      this.log.warn(`"${notice.title}" was not sent — ${String(e)}`);
    }
  }

  /**
   * Sends a notice a workspace must get only once, whatever the number of checks or restarts:
   * `key` names the event and its moment (e.g. "ai-turns-100:2026-12"). Never throws.
   */
  async sendOnce(key: string, notice: Notice & { workspaceId: string }) {
    try {
      if (await this.repo.claimOnce(notice.workspaceId, key))
        await this.send(notice);
    } catch (e) {
      this.log.warn(`"${notice.title}" was not sent — ${String(e)}`);
    }
  }

  async preferences(m: Membership) {
    const rows = await this.repo.preferences(m.workspaceId, [m.userId]);
    const value = (event: string, channel: string, fallback: boolean) =>
      rows.find((r) => r.event === event && r.channel === channel)?.enabled ??
      fallback;
    return {
      /** false = no mail server is set up, so nothing would arrive */
      emailDelivers: this.mailer.delivers,
      events: EVENTS.map((event) => ({
        event,
        app: value(event, 'in_app', DEFAULTS.app),
        email: value(event, 'email', DEFAULTS.email),
      })),
    };
  }

  async setPreferences(m: Membership, events: Preference[]) {
    await this.repo.savePreferences(
      events.flatMap((e) => [
        {
          userId: m.userId,
          workspaceId: m.workspaceId,
          event: e.event,
          channel: 'in_app' as const,
          enabled: e.app,
        },
        {
          userId: m.userId,
          workspaceId: m.workspaceId,
          event: e.event,
          channel: 'email' as const,
          enabled: e.email,
        },
      ]),
    );
    return this.preferences(m);
  }

  async inbox(m: Membership, projectId?: string) {
    const visibleToUserId = Roles.atLeast(m.role, 'admin')
      ? undefined
      : m.userId;
    if (projectId) {
      const visible = await this.repo.isProjectVisible(
        m.workspaceId,
        projectId,
        visibleToUserId,
      );
      if (!visible) throw ProjectErrors.notFound();
    }
    const filter = { projectId, visibleToUserId };
    const [items, unread, runningRuns, newFailures] = await Promise.all([
      this.repo.list(m.workspaceId, m.userId, LIMIT, filter),
      this.repo.unread(m.workspaceId, m.userId, filter),
      this.repo.runningRuns(m.workspaceId, visibleToUserId, projectId),
      this.repo.newFailures(m.workspaceId, visibleToUserId, projectId),
    ]);
    return { unread, badges: { runningRuns, newFailures }, items };
  }

  async markRead(m: Membership, ids?: string[], projectId?: string) {
    const visibleToUserId = Roles.atLeast(m.role, 'admin')
      ? undefined
      : m.userId;
    if (projectId) {
      const visible = await this.repo.isProjectVisible(
        m.workspaceId,
        projectId,
        visibleToUserId,
      );
      if (!visible) throw ProjectErrors.notFound();
    }
    await this.repo.markRead(m.workspaceId, m.userId, ids, {
      projectId,
      visibleToUserId,
    });
    this.realtime.emitToUser(m.userId, m.workspaceId, projectId ?? null);
    return this.inbox(m, projectId);
  }
}
