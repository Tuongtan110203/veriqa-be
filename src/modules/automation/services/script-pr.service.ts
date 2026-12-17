import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AppException } from '../../../common/app.exception';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { AutomationErrors } from '../automation.errors';
import {
  GithubRepoClient,
  GithubRepoError,
  type RepoRef,
} from '../github-repo-client';
import { contentHash } from '../repo-context';
import { ScriptsRepository } from '../repositories/scripts.repository';
import { ScriptsService, type SupportFile } from './scripts.service';

type Script = Awaited<ReturnType<ScriptsService['require']>> & {
  testCases: { code: string; title: string }[];
};

/** Sends an approved script to the project's repository as a pull request; people merge it on GitHub. */
@Injectable()
export class ScriptPrService {
  constructor(
    private readonly scripts: ScriptsRepository,
    private readonly service: ScriptsService,
    private readonly connections: CiConnectionsService,
    private readonly github: GithubRepoClient,
    private readonly notifications: NotificationsService,
  ) {}

  async open(projectId: string, scriptId: string) {
    const row = await this.service.require(projectId, scriptId);
    const { testCases } = await this.service.get(projectId, scriptId);
    const script = { ...row, testCases };
    if (script.status !== 'approved') throw AutomationErrors.notApproved();
    const access = await this.connections.repoAccess(projectId);
    if (!access) throw AutomationErrors.repoNotConnected();

    try {
      await this.send(script, access);
    } catch (e) {
      if (e instanceof GithubRepoError)
        throw AutomationErrors.githubFailed(e.message);
      throw e;
    }
    await this.notifications.send({
      projectId,
      event: 'workspace',
      kind: 'info',
      title: 'An automation pull request was opened',
      body: `Script ${script.path} (${script.testCases.length} linked test case(s))`,
      href: '/automation',
    });
    return this.service.get(projectId, scriptId);
  }

  /** Learns on GitHub whether the pull request was merged or closed. */
  async sync(projectId: string, scriptId: string) {
    const script = await this.service.require(projectId, scriptId);
    const access = await this.connections.repoAccess(projectId);
    if (access) await this.refreshPull(script, access);
    return this.service.get(projectId, scriptId);
  }

  /**
   * Runs this one spec on the repository's CI: on the pull request's branch while it is open, on the
   * default branch once merged. Results come back through the Veriqa reporter.
   */
  async run(projectId: string, scriptId: string, userId: string) {
    const script = await this.service.require(projectId, scriptId);
    const access = await this.connections.repoAccess(projectId);
    if (!access) throw AutomationErrors.repoNotConnected();

    const state = await this.refreshPull(script, access);
    let branch = access.defaultBranch;
    if (state === 'open') branch = script.pullRequest!.branch;
    else if (
      (await this.onGithub(() =>
        this.github.readFile(access, script.path, branch),
      )) === null
    )
      throw AutomationErrors.notInRepo();

    try {
      const started = await this.connections.trigger(
        projectId,
        { branch },
        userId,
        { spec: script.path },
      );
      await this.scripts.update(scriptId, { lastRunId: started.runId });
    } catch (e) {
      if (e instanceof Error && /unexpected inputs/i.test(e.message)) {
        // Fallback for repositories whose workflow_dispatch does not declare `spec` yet.
        const started = await this.connections.trigger(
          projectId,
          { branch },
          userId,
        );
        await this.scripts.update(scriptId, { lastRunId: started.runId });
        return this.service.get(projectId, scriptId);
      }
      throw e;
    }
    return this.service.get(projectId, scriptId);
  }

  private async onGithub<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      if (e instanceof GithubRepoError)
        throw AutomationErrors.githubFailed(e.message);
      throw e;
    }
  }

  /** The current state of the script's pull request in this repository, if it has one. */
  private async refreshPull(
    script: Awaited<ReturnType<ScriptsService['require']>>,
    access: RepoRef,
  ) {
    const pr = script.pullRequest;
    if (!pr?.id || pr.repo !== `${access.owner}/${access.repo}`)
      return undefined;
    if (pr.state === 'merged') return pr.state;
    const { state } = await this.onGithub(() =>
      this.github.getPull(access, pr.number),
    );
    if (state !== pr.state) {
      await this.scripts.updatePull(pr.id, { state });
      if (state === 'merged') await this.scripts.markAutomated(script.id);
    }
    return state;
  }

  private async send(
    script: Script,
    access: RepoRef & { defaultBranch: string },
  ) {
    const repo = `${access.owner}/${access.repo}`;
    const support = script.supportFiles as SupportFile[];
    const files = [
      {
        path: script.path,
        content: script.content,
        baseHash: script.baseHash,
        sentHash: script.sentHash,
      },
      ...support,
    ];
    await this.assertUnchanged(access, files);
    const cases = script.testCases.map((c) => c.code).join(', ');
    const message = `test: ${script.path.split('/').pop()} (${cases || 'Veriqa'})`;

    // an open pull request for this script gets another commit instead of a second one
    const previous = script.pullRequest;
    if (previous?.id && previous.repo === repo) {
      const pull = await this.github.getPull(access, previous.number);
      await this.scripts.updatePull(previous.id, { state: pull.state });
      if (pull.state === 'open') {
        const sha = await this.commit(access, previous.branch, files, message);
        await this.scripts.updatePull(previous.id, { headSha: sha });
        await this.sent(script, support);
        return;
      }
    }

    const base = access.defaultBranch;
    const name = script.path.split('/').pop()!.split('.')[0];
    const branch = `veriqa/${name}-${randomBytes(3).toString('hex')}`;
    await this.github.createBranch(
      access,
      branch,
      await this.github.branchSha(access, base),
    );
    await this.commit(access, branch, files, message);
    const pull = await this.github.openPull(access, {
      title: message,
      head: branch,
      base,
      body: [
        `Playwright script prepared in Veriqa for ${cases || 'this project'}.`,
        ...script.testCases.map((c) => `- ${c.code} ${c.title}`),
        support.length
          ? `\n**Also changed**\n${support.map((f) => `- ${f.path} (${f.baseHash ? 'updated' : 'new'})`).join('\n')}`
          : '',
        script.notes.length
          ? `\n**Check before merging**\n${script.notes.map((n) => `- ${n}`).join('\n')}`
          : '',
      ].join('\n'),
    });
    const id = await this.scripts.addPull({
      projectId: script.projectId,
      repo,
      number: pull.number,
      title: message,
      branch,
      baseBranch: base,
      headSha: pull.headSha,
      authorLogin: pull.author,
      url: pull.url,
      state: pull.state,
      openedByVeriqa: true,
    });
    await this.scripts.update(script.id, { pullRequestId: id });
    await this.sent(script, support);
  }

  /**
   * A file may be written when the base branch still has what the script was written from (or nothing,
   * for a new file), or what Veriqa itself pushed and someone merged.
   */
  private async assertUnchanged(
    access: RepoRef & { defaultBranch: string },
    files: {
      path: string;
      content: string;
      baseHash: string | null;
      sentHash: string | null;
    }[],
  ) {
    for (const f of files) {
      const now = await this.github.readFile(
        access,
        f.path,
        access.defaultBranch,
      );
      if (now === null) continue;
      const hash = contentHash(now);
      if (![f.baseHash, f.sentHash, contentHash(f.content)].includes(hash))
        throw AutomationErrors.repoChanged(f.path);
    }
  }

  private async commit(
    access: RepoRef,
    branch: string,
    files: { path: string; content: string }[],
    message: string,
  ) {
    let sha = '';
    for (const f of files)
      sha = await this.github.commitFile(
        access,
        branch,
        f.path,
        f.content,
        message,
      );
    return sha;
  }

  private async sent(script: Script, support: SupportFile[]) {
    await this.scripts.update(script.id, {
      sentHash: contentHash(script.content),
      supportFiles: support.map((f) => ({
        ...f,
        sentHash: contentHash(f.content),
      })),
    });
  }
}
