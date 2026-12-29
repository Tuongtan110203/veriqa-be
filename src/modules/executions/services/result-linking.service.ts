import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import { ImportEvents } from '../../test-management/import-events';
import { ResultsRepository } from '../repositories/results.repository';
import { CiSelectionService } from './ci-selection.service';

/** As far back as Reports & Analytics looks. */
const DAYS = 90;

/** Gives CI results their test case when the case was made (or imported) after the run. */
@Injectable()
export class ResultLinkingService implements OnModuleInit {
  private readonly log = new Logger(ResultLinkingService.name);

  constructor(
    private readonly results: ResultsRepository,
    private readonly selection: CiSelectionService,
    private readonly events: ImportEvents,
    private readonly uow: UnitOfWork,
  ) {}

  onModuleInit() {
    this.events.onCasesImported((projectId) => this.link(projectId));
  }

  /** Same rules as for a result that comes in: the code in its title, else its Testomat.io tag or title. */
  async link(projectId: string): Promise<number> {
    const loose = await this.results.looseTests(projectId, DAYS);
    if (!loose.length) return 0;
    const { byCode } = await this.results.resolveCases(
      projectId,
      loose.flatMap((r) => r.caseCode ?? []),
      [],
    );
    const byTitle = await this.selection.casesOfTitles(
      projectId,
      loose.map((r) => r.title),
    );
    const matches = loose.flatMap((r) => {
      const found =
        (r.caseCode ? byCode.get(r.caseCode.toUpperCase()) : undefined) ??
        byTitle.get(r.title);
      return found
        ? [
            {
              title: r.title,
              old_code: r.caseCode,
              case_id: found.id,
              code: found.code,
              priority: found.priority,
            },
          ]
        : [];
    });
    if (!matches.length) return 0;
    const linked = await this.uow.run(async (tx) => {
      const n = await this.results.linkLoose(projectId, DAYS, matches, tx);
      await this.results.refreshCaseLastResult(
        [...new Set(matches.map((m) => m.case_id))],
        tx,
      );
      return n;
    });
    this.log.log(`${linked} earlier results linked in project ${projectId}`);
    return linked;
  }

  /** For the end of a CI run, which must not fail because of older results. */
  async linkQuietly(projectId: string) {
    await this.link(projectId).catch((e: unknown) =>
      this.log.warn(`Results of ${projectId} not linked: ${String(e)}`),
    );
  }
}
