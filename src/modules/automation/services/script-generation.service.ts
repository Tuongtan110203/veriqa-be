import { Injectable, Logger } from '@nestjs/common';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import type { Membership } from '../../workspaces/roles';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { AutomationErrors } from '../automation.errors';
import type { GenerateScriptDto } from '../dto/scripts.dto';
import {
  type CaseForScript,
  SCRIPT_SCHEMA,
  SCRIPT_SYSTEM,
  ScriptResult,
  scriptPrompt,
} from '../prompts';
import { GithubRepoClient, GithubRepoError } from '../github-repo-client';
import {
  contentHash,
  layoutOf,
  mayWrite,
  readRepoContext,
  type RepoContext,
  testDirOf,
} from '../repo-context';
import { ScriptsRepository } from '../repositories/scripts.repository';
import { SPEC_PATH } from '../dto/scripts.dto';
import type { SupportFile } from './scripts.service';

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '') || 'test';

/** Turns test cases into a Playwright spec, in the background (the FE polls the job). */
@Injectable()
export class ScriptGenerationService {
  private readonly log = new Logger(ScriptGenerationService.name);

  constructor(
    private readonly scripts: ScriptsRepository,
    private readonly aiJobs: AiJobsService,
    private readonly connections: CiConnectionsService,
    private readonly github: GithubRepoClient,
  ) {}

  /** What Veriqa can see of the connected repository, for the generate form. */
  async repository(projectId: string) {
    const access = await this.connections.repoAccess(projectId);
    if (!access) return { connected: false as const };
    const tree = await this.onGithub(() =>
      this.github.listFiles(access, access.defaultBranch),
    );
    const { config, root, specs, support } = layoutOf(tree);
    const text = config
      ? await this.onGithub(() =>
          this.github.readFile(access, config.path, access.defaultBranch),
        )
      : null;
    return {
      connected: true as const,
      repo: `${access.owner}/${access.repo}`,
      branch: access.defaultBranch,
      testDir: testDirOf(root, text ?? undefined, specs),
      config: config?.path ?? null,
      specs: specs.length,
      supportFiles: support.length,
    };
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

  /** Read before the AI is called, so a repository problem costs nothing. */
  private async context(
    projectId: string,
    useRepo: boolean | undefined,
    cases: CaseForScript[],
  ): Promise<RepoContext | undefined> {
    if (useRepo === false) return undefined;
    const access = await this.connections.repoAccess(projectId);
    if (!access) {
      if (useRepo) throw AutomationErrors.repoNotConnected();
      return undefined;
    }
    const about = cases
      .map((c) => `${c.title} ${c.steps.map((s) => s.action).join(' ')}`)
      .join(' ');
    return this.onGithub(() => readRepoContext(this.github, access, about));
  }

  async start(m: Membership, projectId: string, dto: GenerateScriptDto) {
    const cases = await this.scripts.casesForScript(projectId, dto.caseIds);
    if (cases.length !== dto.caseIds.length)
      throw AutomationErrors.caseNotFound();
    // refuse a taken path before any money is spent
    if (dto.path && (await this.scripts.pathTaken(projectId, dto.path)))
      throw AutomationErrors.pathTaken();

    const repo = await this.context(projectId, dto.useRepo, cases);

    const { job, target } = await this.aiJobs.begin({
      workspaceId: m.workspaceId,
      projectId,
      userId: m.userId,
      kind: 'script_generation',
      tier: 'default',
      input: { caseIds: dto.caseIds, path: dto.path ?? null },
    });

    void this.aiJobs
      .execute(
        job.id,
        target,
        (call) =>
          call(
            {
              system: SCRIPT_SYSTEM,
              user: scriptPrompt(cases, dto.hints ?? '', repo),
              schema: SCRIPT_SCHEMA,
              effort: 'medium',
              maxTokens: repo ? 32_000 : 16_000,
            },
            ScriptResult,
          ),
        async (result) => {
          const path = await this.freePath(
            projectId,
            cases,
            dto.path,
            repo,
            result.path,
          );
          const { files, skipped } = supportFiles(repo, result.files, path);
          await this.scripts.create(
            {
              projectId,
              path,
              status: 'ai_generated',
              content: result.code.replace(/\r\n/g, '\n'),
              notes: [
                ...missingTags(result.code, cases),
                ...skipped,
                ...result.notes,
              ],
              supportFiles: files,
              contextFiles: repo?.files.map((f) => f.path) ?? [],
              // only a path the user chose can point at a file that already exists
              baseHash: existing(repo, path),
              authorId: m.userId,
              aiJobId: job.id,
            },
            cases.map((c) => c.id),
          );
        },
      )
      .catch((e: unknown) =>
        this.log.warn(`Script job ${job.id} failed — ${String(e)}`),
      );

    return { jobId: job.id };
  }

  async job(projectId: string, jobId: string) {
    const job = await this.aiJobs.find(jobId);
    if (!job || job.projectId !== projectId || job.kind !== 'script_generation')
      throw AutomationErrors.jobNotFound();
    return {
      status: job.status,
      error: job.error,
      scriptId: (await this.scripts.idOfJob(jobId)) ?? null,
    };
  }

  /** The user's path; else the AI's, if it is a spec in the test folder; else a name made from the case. */
  private async freePath(
    projectId: string,
    cases: CaseForScript[],
    wanted: string | undefined,
    repo: RepoContext | undefined,
    suggested: string,
  ) {
    const usable =
      !!repo &&
      SPEC_PATH.test(suggested) &&
      (!repo.testDir || suggested.startsWith(`${repo.testDir}/`));
    const name = `${slug(`${cases[0].code} ${cases[0].title}`)}.spec.ts`;
    const folder = repo ? repo.testDir : 'tests';
    const base =
      wanted ?? (usable ? suggested : folder ? `${folder}/${name}` : name);
    const [, stem, ext] = /^(.*?)(\.(?:spec|test)\.(?:ts|js))$/.exec(base)!;
    let path = base;
    for (
      let i = 2;
      (await this.scripts.pathTaken(projectId, path)) ||
      // never silently replace a spec the repository already has
      (!wanted && repo?.paths.has(path));
      i++
    )
      path = `${stem}-${i}${ext}`;
    return path;
  }
}

/** Hash of the file as the AI saw it, so a later pull request can tell whether it changed. */
function existing(repo: RepoContext | undefined, path: string) {
  const file = repo?.files.find((f) => f.path === path);
  return file ? contentHash(file.content) : null;
}

function supportFiles(
  repo: RepoContext | undefined,
  proposed: { path: string; content: string }[],
  specPath: string,
) {
  const files: SupportFile[] = [];
  const skipped: string[] = [];
  for (const f of proposed) {
    const content = f.content.replace(/\r\n/g, '\n');
    if (!repo || f.path === specPath || !mayWrite(repo, f.path)) {
      skipped.push(
        `The AI also wanted to write ${f.path}; it was left out (not a page object or fixture it may change).`,
      );
      continue;
    }
    const baseHash = existing(repo, f.path);
    // unchanged copies add nothing to the pull request
    if (baseHash === contentHash(content)) continue;
    if (!files.some((x) => x.path === f.path))
      files.push({ path: f.path, content, baseHash, sentHash: null });
  }
  return { files, skipped };
}

/** Without its @KEY-N tag a CI result cannot be linked back to the test case. */
function missingTags(code: string, cases: CaseForScript[]) {
  const missing = cases.filter(
    (c) => !new RegExp(`@${c.code}(?!\\d)`).test(code),
  );
  return missing.length
    ? [
        `Add ${missing.map((c) => `@${c.code}`).join(', ')} to the test titles so CI results link to the test cases.`,
      ]
    : [];
}
