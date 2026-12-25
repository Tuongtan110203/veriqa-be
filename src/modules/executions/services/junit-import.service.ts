import { Inject, Injectable } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import type { AuthenticatedApiToken } from '../../api-tokens/services/api-tokens.service';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import { uploadedName } from '../../storage/file-types';
import type { Membership } from '../../workspaces/roles';
import type { JunitRunDto } from '../dto/junit.dto';
import { ExecutionErrors } from '../executions.errors';
import { JunitError, type JunitReport, parseJunit } from '../junit';
import type { UploadedFile } from './evidence.service';
import { IngestService } from './ingest.service';
import { CI_ANSWERS_WITHIN_MS } from './runs.service';

export const MAX_JUNIT_TESTS = 5_000;
const BATCH = 200;

/** JUnit XML files from any test tool → one finished automated run. */
@Injectable()
export class JunitImportService {
  constructor(
    private readonly ingest: IngestService,
    private readonly projects: ProjectsService,
    @Inject(authConfig.KEY) private readonly auth: AuthConfig,
  ) {}

  /** One call from a CI job, which signs in with an API token. */
  async fromCi(
    token: AuthenticatedApiToken,
    projectId: string,
    files: UploadedFile[] | undefined,
    dto: JunitRunDto,
  ) {
    const project = await this.projects.findById(projectId);
    if (!project || project.workspaceId !== token.workspaceId)
      throw ProjectErrors.notFound();
    const report = this.read(files, project.key);
    return this.save(project.id, report, dto, {
      apiTokenId: token.id,
      trigger: 'ci',
      // tools write the file when the tests are over: the run Veriqa asked for may have been waiting for hours
      claimWithinMs: CI_ANSWERS_WITHIN_MS,
    });
  }

  /** Files a person picked on the Test Executions page: nobody is alerted about results they have at hand. */
  async fromPerson(
    m: Membership,
    projectId: string,
    files: UploadedFile[] | undefined,
    dto: JunitRunDto,
  ) {
    const project = await this.projects.findById(projectId);
    if (!project) throw ProjectErrors.notFound();
    const report = this.read(files, project.key);
    return this.save(project.id, report, dto, {
      triggeredBy: m.userId,
      trigger: 'api',
      quiet: true,
    });
  }

  /** Every file is read before anything is saved: a broken one must not leave half a run behind. */
  private read(files: UploadedFile[] | undefined, projectKey: string) {
    if (!files?.length) throw ExecutionErrors.fileRequired();
    const all: JunitReport = { name: null, durationMs: 0, tests: [] };
    for (const file of files) {
      const name = uploadedName(file.originalname);
      try {
        const one = parseJunit(file.buffer, projectKey);
        all.name ??= files.length === 1 ? one.name : null;
        all.durationMs += one.durationMs;
        for (const test of one.tests) all.tests.push(test);
      } catch (e) {
        if (e instanceof JunitError)
          throw ExecutionErrors.junitInvalid(name, e.message);
        throw e;
      }
    }
    if (!all.tests.length) throw ExecutionErrors.junitEmpty();
    if (all.tests.length > MAX_JUNIT_TESTS)
      throw ExecutionErrors.junitTooManyTests(MAX_JUNIT_TESTS);
    return all;
  }

  private async save(
    projectId: string,
    report: JunitReport,
    dto: JunitRunDto,
    by: {
      trigger: 'ci' | 'api';
      apiTokenId?: string;
      triggeredBy?: string;
      claimWithinMs?: number;
      quiet?: boolean;
    },
  ) {
    const run = await this.ingest.openRun(
      projectId,
      {
        ...dto,
        name: dto.name ?? report.name ?? 'JUnit results',
        ciProvider: dto.ciProvider ?? 'junit',
        startedAt: new Date(Date.now() - report.durationMs).toISOString(),
      },
      by,
    );
    let linked = 0;
    try {
      for (let i = 0; i < report.tests.length; i += BATCH) {
        const { inserted } = await this.ingest.ingestResults(
          projectId,
          run.id,
          { results: report.tests.slice(i, i + BATCH) },
          // the file already holds the outcome after the retries
          { mergeRetries: false },
        );
        linked += inserted.filter((r) => r.testCaseId).length;
      }
    } catch (e) {
      await this.ingest
        .finishRun(projectId, run.id, { status: 'cancelled' }, { quiet: true })
        .catch(() => undefined);
      throw e;
    }
    const finished = await this.ingest.finishRun(
      projectId,
      run.id,
      { durationMs: report.durationMs },
      { quiet: by.quiet },
    );
    return {
      run: finished,
      tests: report.tests.length,
      /** results that belong to a test case of the project */
      linkedToCases: linked,
      url: `${this.auth.appUrl.replace(/\/$/, '')}/executions/${run.id}?project=${projectId}`,
    };
  }
}
