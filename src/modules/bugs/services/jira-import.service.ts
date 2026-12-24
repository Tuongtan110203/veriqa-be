import { Injectable, Logger } from '@nestjs/common';
import { extname } from 'node:path';
import { RealtimeService } from '../../realtime/realtime.service';
import { openIssueToken } from '../../projects/issue-token';
import { TokenService } from '../../security/token.service';
import { FILE_TYPES, MAX_ATTACHMENT_BYTES } from '../../storage/file-types';
import type { Membership } from '../../workspaces/roles';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import { BugErrors } from '../bugs.errors';
import type {
  ImportJiraIssuesDto,
  ListJiraIssuesQuery,
} from '../dto/jira-import.dto';
import {
  type JiraAuth,
  JiraClient,
  JiraError,
  type JiraIssue,
} from '../jira-client';
import { priorityOf, splitSections, statusOf, titleOf } from '../jira-mapping';
import { BugsRepository } from '../repositories/bugs.repository';
import { JiraImportRepository } from '../repositories/jira-import.repository';
import {
  BugAttachmentsService,
  MAX_ATTACHMENTS_PER_BUG,
} from './bug-attachments.service';
import { BugsService } from './bugs.service';

const PAGE = 25;

export type ImportOutcome = {
  key: string;
  bugId: string;
  code: string;
  created: boolean;
  comments: number;
  files: number;
  /** files left behind: type not accepted, too large, over the plan's storage or the bug's file limit */
  filesSkipped: number;
};

/** JQL strings: quotes and backslashes escaped. */
const jqlString = (s: string) =>
  `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Brings Jira issues into Veriqa as bugs, with their comments and files, through the project's Jira connection
 * (Settings → Jira & Linear). The same issue imported again — or "Sync from Jira" on its bug — updates that bug and
 * adds only the comments and files not copied yet. Jira is the source: a sync overwrites what changed there.
 */
@Injectable()
export class JiraImportService {
  private readonly log = new Logger(JiraImportService.name);

  constructor(
    private readonly jira: JiraClient,
    private readonly repo: JiraImportRepository,
    private readonly bugs: BugsRepository,
    private readonly bugsService: BugsService,
    private readonly files: BugAttachmentsService,
    private readonly plans: PlanLimitsService,
    private readonly realtime: RealtimeService,
    private readonly tokens: TokenService,
  ) {}

  async list(projectId: string, q: ListJiraIssuesQuery) {
    const cfg = await this.connection(projectId);
    const where = [`project = ${jqlString(cfg.projectKey)}`];
    if ((q.type ?? 'bug') === 'bug') where.push('issuetype = Bug');
    const status = q.status ?? 'open';
    if (status === 'open') where.push('statusCategory != Done');
    if (status === 'done') where.push('statusCategory = Done');
    const text = q.q?.trim();
    if (text) {
      // an issue key is looked up as such; anything else is a full-text search
      where.push(
        /^[A-Z][A-Z0-9_]*-\d+$/i.test(text)
          ? `key = ${jqlString(text.toUpperCase())}`
          : `text ~ ${jqlString(text)}`,
      );
    }
    const jql = `${where.join(' AND ')} ORDER BY updated DESC`;
    const page = await this.call(() =>
      this.jira.search(cfg.auth, jql, { max: PAGE, pageToken: q.pageToken }),
    ).catch((e: unknown) => {
      // a key that does not exist is an error in JQL, not an empty answer
      if (
        text &&
        /does not exist|not exist/i.test(String((e as Error).message))
      )
        return { issues: [], nextPageToken: null };
      throw e;
    });
    const linked = await this.repo.bugsOfKeys(
      projectId,
      page.issues.map((i) => i.key),
    );
    return {
      projectKey: cfg.projectKey,
      items: page.issues.map((i) => {
        const bug = linked.find((b) => b.key === i.key);
        return {
          ...i,
          bug: bug ? { id: bug.id, code: `BUG-${bug.number}` } : null,
        };
      }),
      nextPageToken: page.nextPageToken,
    };
  }

  /** Each issue on its own: one that fails is reported and the others still come in. */
  async import(m: Membership, projectId: string, dto: ImportJiraIssuesDto) {
    const cfg = await this.connection(projectId);
    const prefix = `${cfg.projectKey.toUpperCase()}-`;
    const wrong = dto.keys.find((k) => !k.startsWith(prefix));
    if (wrong) throw BugErrors.jiraWrongProject(cfg.projectKey);

    const imported: ImportOutcome[] = [];
    const failed: { key: string; message: string }[] = [];
    for (const key of dto.keys) {
      try {
        imported.push(await this.importOne(m, projectId, cfg.auth, key));
      } catch (e) {
        failed.push({
          key,
          message: e instanceof JiraError ? e.message : 'Could not import it.',
        });
        if (!(e instanceof JiraError))
          this.log.warn(`Jira ${key} not imported — ${String(e)}`);
      }
    }
    if (imported.length)
      this.realtime.emitToWorkspace(m.workspaceId, 'bugs', projectId);
    return {
      created: imported.filter((i) => i.created).length,
      updated: imported.filter((i) => !i.created).length,
      imported,
      failed,
    };
  }

  /** Pulls the latest from Jira into a bug imported from (or pushed to) it. */
  async sync(m: Membership, projectId: string, bugId: string) {
    const bug = await this.bugs.find(projectId, bugId);
    if (!bug) throw BugErrors.notFound();
    if (bug.externalProvider !== 'jira' || !bug.externalIssueKey)
      throw BugErrors.notFromJira();
    const cfg = await this.connection(projectId);
    const outcome = await this.call(() =>
      this.importOne(m, projectId, cfg.auth, bug.externalIssueKey!),
    );
    this.realtime.emitToWorkspace(m.workspaceId, 'bugs', projectId);
    return { ...outcome, bug: await this.bugsService.get(projectId, bugId) };
  }

  private async importOne(
    m: Membership,
    projectId: string,
    auth: JiraAuth,
    key: string,
  ): Promise<ImportOutcome> {
    const issue = await this.jira.issue(auth, key);
    const [existing] = await this.repo.bugsOfKeys(projectId, [issue.key]);
    const assigneeId = issue.assigneeEmail
      ? await this.repo.memberByEmail(m.workspaceId, issue.assigneeEmail)
      : null;
    const fields = this.fieldsOf(issue);

    let bugId: string;
    if (existing) {
      bugId = existing.id;
      // a Jira assignee who is not a Veriqa member leaves the Veriqa assignee as it is
      await this.bugs.update(bugId, {
        ...fields,
        ...(assigneeId ? { assigneeId } : {}),
        updatedAt: new Date().toISOString(),
      });
    } else {
      bugId = await this.bugs.create({
        projectId,
        ...fields,
        // Jira has no severity: it starts from the priority
        severity: fields.priority,
        assigneeId,
        reporterId: m.userId,
        qaAssigneeId: m.userId,
        externalProvider: 'jira',
      });
    }

    const comments = await this.copyComments(bugId, issue);
    const files = await this.copyFiles(m, projectId, bugId, auth, issue);
    const number =
      existing?.number ?? (await this.bugs.find(projectId, bugId)).number;
    return {
      key: issue.key,
      bugId,
      code: `BUG-${number}`,
      created: !existing,
      comments,
      ...files,
    };
  }

  private fieldsOf(issue: JiraIssue) {
    const text = splitSections(issue.description);
    const { status, resolution } = statusOf(
      issue.statusCategory,
      issue.resolution,
    );
    const closed = status !== 'open' && status !== 'in_progress';
    return {
      title: titleOf(issue.title),
      description: text.description.slice(0, 20_000),
      stepsToReproduce: text.stepsToReproduce.slice(0, 20_000),
      expectedResult: text.expectedResult.slice(0, 5_000),
      actualResult: text.actualResult.slice(0, 5_000),
      environment: issue.environment.slice(0, 500),
      priority: priorityOf(issue.priority),
      status,
      resolution,
      resolvedAt: closed
        ? (issue.resolvedAt ?? new Date().toISOString())
        : null,
      foundInVersion: issue.foundIn.join(', ').slice(0, 100),
      fixedInVersion: issue.fixedIn.join(', ').slice(0, 100),
      externalIssueKey: issue.key,
      externalIssueUrl: issue.url,
      externalStatus: issue.status,
    };
  }

  private async copyComments(bugId: string, issue: JiraIssue) {
    const have = await this.repo.commentIds(bugId);
    return this.repo.addComments(
      issue.comments
        .filter((c) => !have.has(c.id) && c.body)
        .map((c) => ({
          bugId,
          authorId: null,
          externalId: c.id,
          externalAuthor: c.author.slice(0, 200),
          body: c.body.slice(0, 5000),
          createdAt: c.createdAt,
        })),
    );
  }

  private async copyFiles(
    m: Membership,
    projectId: string,
    bugId: string,
    auth: JiraAuth,
    issue: JiraIssue,
  ) {
    const state = await this.repo.attachmentState(bugId);
    let room = MAX_ATTACHMENTS_PER_BUG - state.count;
    let files = 0;
    let filesSkipped = 0;
    for (const a of issue.attachments) {
      if (state.ids.has(a.id)) continue;
      const accepted = !!FILE_TYPES[extname(a.name).toLowerCase()];
      if (!accepted || a.size > MAX_ATTACHMENT_BYTES || room <= 0) {
        filesSkipped++;
        continue;
      }
      try {
        await this.plans.assertStorageSlot(m.workspaceId, a.size);
        const body = await this.jira.attachment(
          auth,
          a.id,
          MAX_ATTACHMENT_BYTES,
        );
        await this.files.storeExternal(projectId, bugId, {
          name: a.name,
          body,
          externalId: a.id,
          uploadedBy: m.userId,
        });
        files++;
        room--;
      } catch (e) {
        filesSkipped++;
        this.log.warn(
          `Jira ${issue.key} file ${a.name} not copied — ${String(e)}`,
        );
      }
    }
    return { files, filesSkipped };
  }

  private async connection(projectId: string) {
    const cfg = await this.repo.integration(projectId);
    if (
      !cfg ||
      !cfg.enabled ||
      !cfg.apiToken ||
      !cfg.baseUrl ||
      !cfg.projectKey ||
      !cfg.email
    )
      throw BugErrors.jiraNotConnected();
    return {
      projectKey: cfg.projectKey,
      auth: {
        baseUrl: cfg.baseUrl,
        email: cfg.email,
        token: openIssueToken(this.tokens, cfg.apiToken),
      },
    };
  }

  /** A Jira refusal becomes a 502 the person can read. */
  private async call<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      if (e instanceof JiraError) throw BugErrors.jiraFailed(e.message);
      throw e;
    }
  }
}
