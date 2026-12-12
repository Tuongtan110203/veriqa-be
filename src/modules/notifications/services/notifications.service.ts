import { Injectable, Logger } from '@nestjs/common';
import type { MemberRole, Membership } from '../../workspaces/roles';
import { NotificationsRepository } from '../repositories/notifications.repository';

const LIMIT = 30;

export type Notice = {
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

  constructor(private readonly repo: NotificationsRepository) {}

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
      });
      const body = [project?.name, notice.body].filter(Boolean).join(' · ');
      const rows = people
        .filter((p) => p.userId !== notice.except)
        .map((p) => ({
          userId: p.userId,
          workspaceId,
          kind: notice.kind,
          title: notice.title,
          body: body.slice(0, 500),
          href: notice.href ?? null,
        }));
      if (rows.length) await this.repo.insert(rows);
    } catch (e) {
      this.log.warn(`"${notice.title}" was not sent — ${String(e)}`);
    }
  }

  async inbox(m: Membership) {
    const [items, unread, runningRuns, newFailures] = await Promise.all([
      this.repo.list(m.workspaceId, m.userId, LIMIT),
      this.repo.unread(m.workspaceId, m.userId),
      this.repo.runningRuns(m.workspaceId),
      this.repo.newFailures(m.workspaceId),
    ]);
    return { unread, badges: { runningRuns, newFailures }, items };
  }

  async markRead(m: Membership, ids?: string[]) {
    await this.repo.markRead(m.workspaceId, m.userId, ids);
    return this.inbox(m);
  }
}
