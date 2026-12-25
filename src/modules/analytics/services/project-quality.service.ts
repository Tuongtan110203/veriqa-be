import { Injectable } from '@nestjs/common';
import { ProjectQualityRepository } from '../repositories/project-quality.repository';

const DEFAULT_DAYS = 30;
const LIST = 5;

type Counts = {
  passed: number;
  failed: number;
  flaky: number;
  blocked: number;
};

const NO_RESULTS: Counts = { passed: 0, failed: 0, flaky: 0, blocked: 0 };

const pct = (part: number, total: number): number | null =>
  total > 0 ? Math.round((part / total) * 1000) / 10 : null;

/** One project's quality in a window: which suites are weak, and which tests fail most. */
@Injectable()
export class ProjectQualityService {
  constructor(private readonly repo: ProjectQualityRepository) {}

  async quality(projectId: string, days = DEFAULT_DAYS) {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const [suites, cases, results, failing] = await Promise.all([
      this.repo.suites(projectId),
      this.repo.casesBySuite(projectId),
      this.repo.resultsBySuite(projectId, since),
      this.repo.topFailing(projectId, since, LIST),
    ]);

    const byId = new Map(suites.map((s) => [s.id, s]));
    /** Names of the suites above this one, outermost first. */
    const parents = (id: string): string[] => {
      const names: string[] = [];
      const seen = new Set([id]);
      let up = byId.get(id)?.parentId ?? null;
      while (up && !seen.has(up)) {
        seen.add(up);
        const suite = byId.get(up);
        if (!suite) break;
        names.unshift(suite.name);
        up = suite.parentId;
      }
      return names;
    };

    const row = (
      suiteId: string | null,
      kind: 'suite' | 'no_suite' | 'no_test_case',
      own: { testCases: number; automated: number },
      counts: Counts,
    ) => {
      const { passed, failed, flaky, blocked } = counts;
      const executed = passed + failed + flaky + blocked;
      return {
        kind,
        suiteId,
        name: suiteId ? (byId.get(suiteId)?.name ?? '') : '',
        parents: suiteId ? parents(suiteId) : [],
        testCases: own.testCases,
        automated: own.automated,
        automationRate: pct(own.automated, own.testCases),
        executed,
        passed,
        failed,
        flaky,
        blocked,
        passRate: pct(passed, executed),
      };
    };

    const rows = cases.map((c) =>
      row(
        c.suiteId,
        c.suiteId ? 'suite' : 'no_suite',
        c,
        results.find((r) => r.linked && r.suiteId === c.suiteId) ?? NO_RESULTS,
      ),
    );
    // CI tests that name no test case: listed too, so the rows add up to the results of the page
    const loose = results.find((r) => !r.linked);
    if (loose) {
      rows.push(
        row(null, 'no_test_case', { testCases: 0, automated: 0 }, loose),
      );
    }

    return {
      days,
      suites: rows,
      topFailing: failing.map((f) => ({
        ...f,
        failRate: pct(f.failures, f.executed) ?? 0,
      })),
    };
  }
}
