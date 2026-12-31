import { Inject, Injectable } from '@nestjs/common';
import { type AuthConfig, authConfig } from '../../../config/auth.config';
import { ProjectMembersService } from '../../projects/services/project-members.service';
import { TokenService } from '../../security/token.service';
import { type Membership, Roles } from '../../workspaces/roles';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import { WorkspaceErrors } from '../../workspaces/workspaces.errors';
import { ExecutionErrors } from '../executions.errors';
import { EvidenceService, type UploadedFile } from './evidence.service';

const LINK_TTL_MS = 10 * 60_000;

type Target = {
  projectId: string;
  runId: string;
  resultId: string;
  stepId?: string;
};
/** Stores the file where the link says, as the person who asked for the link. */
type Save = (
  m: Membership,
  file: UploadedFile | undefined,
  name: string,
) => Promise<unknown>;
type Link = {
  projectId: string;
  workspaceId: string;
  userId: string;
  name: string;
  save: Save;
  until: number;
};

/** "C:\shots\login.png" → "login.png", safe to store and to send in a header. */
const fileName = (ref: string) =>
  (ref.trim().split(/[\\/]/).pop() ?? '').replace(/[\0\r\n]/g, '_').slice(-200);

/**
 * One-time upload links: how an MCP client, which cannot send a file inside a tool call, attaches evidence.
 * A link stands for one file on one test (or bug), by the person who asked for it. Links live in this process only
 * (a restart ends them) and are kept as hashes.
 */
@Injectable()
export class EvidenceUploadsService {
  private readonly links = new Map<string, Link>();

  constructor(
    private readonly evidence: EvidenceService,
    private readonly access: WorkspaceAccessService,
    private readonly members: ProjectMembersService,
    private readonly tokens: TokenService,
    @Inject(authConfig.KEY) private readonly auth: AuthConfig,
  ) {}

  /** Links to a test of a run; refused when the files could not be attached anyway. */
  async issue(m: Membership, target: Target, files: string[]) {
    await this.evidence.assertUploadable(
      target.projectId,
      target.runId,
      target.resultId,
      files.map(fileName),
      target.stepId,
    );
    return this.issueFor(m, target.projectId, files, (by, file, name) =>
      this.evidence.upload(
        by,
        target.projectId,
        target.runId,
        target.resultId,
        file,
        target.stepId,
        name,
      ),
    );
  }

  /** One link per file name; `save` gets the file when it comes. */
  issueFor(m: Membership, projectId: string, files: string[], save: Save) {
    this.sweep();
    const until = Date.now() + LINK_TTL_MS;
    const uploads = files.map(fileName).map((name) => {
      const token = this.tokens.random();
      this.links.set(this.key(token), {
        projectId,
        save,
        workspaceId: m.workspaceId,
        userId: m.userId,
        name,
        until,
      });
      return { name, url: `${this.auth.apiUrl}/uploads/evidence/${token}` };
    });
    return { uploads, expiresAt: new Date(until).toISOString() };
  }

  /** For the guard: refuses a dead link before its file is read. */
  assertLive(token: string) {
    this.live(this.key(token));
  }

  /**
   * Attaches the file. The link is taken before the work starts, so it cannot be used twice at the same
   * time, and given back when the upload fails.
   */
  async redeem(token: string, file: UploadedFile | undefined) {
    const key = this.key(token);
    const link = this.live(key);
    this.links.delete(key);
    try {
      return await link.save(await this.membership(link), file, link.name);
    } catch (e) {
      this.links.set(key, link);
      throw e;
    }
  }

  /** The role is read again: it may have been taken away since the link was made. */
  private async membership(link: Link): Promise<Membership> {
    const m = await this.access.require(link.workspaceId, link.userId);
    const role = await this.members.roleIn(link.projectId, m.userId, m.role);
    if (role === 'none') throw ExecutionErrors.uploadLinkInvalid();
    if (!Roles.atLeast(role, 'member'))
      throw WorkspaceErrors.insufficientRole('member');
    return { ...m, role, workspaceRole: m.role };
  }

  private live(key: string): Link {
    const link = this.links.get(key);
    if (!link || link.until <= Date.now())
      throw ExecutionErrors.uploadLinkInvalid();
    return link;
  }

  private key(token: string) {
    return this.tokens.hash('evidence_upload', token);
  }

  private sweep() {
    const now = Date.now();
    for (const [key, link] of this.links)
      if (link.until <= now) this.links.delete(key);
  }
}
