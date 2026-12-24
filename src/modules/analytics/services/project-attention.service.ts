import { Injectable } from '@nestjs/common';
import { ProjectAttentionRepository } from '../repositories/project-attention.repository';

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
const WINDOW_DAYS = 30;
const LIST = 5;

/** What needs attention in one project now: open bugs, my work, failing tests, requirement coverage. */
@Injectable()
export class ProjectAttentionService {
  constructor(private readonly repo: ProjectAttentionRepository) {}

  async attention(projectId: string, userId: string) {
    const [bugs, myTests, myBugs, failing, coverage] = await Promise.all([
      this.repo.openBugs(projectId, LIST),
      this.repo.myTests(projectId, userId, LIST),
      this.repo.myBugs(projectId, userId),
      this.repo.topFailing(projectId, WINDOW_DAYS, LIST),
      this.repo.coverage(projectId),
    ]);

    const bySeverity = Object.fromEntries(
      SEVERITIES.map((s) => [
        s,
        bugs.counts.find((c) => c.severity === s)?.n ?? 0,
      ]),
    ) as Record<(typeof SEVERITIES)[number], number>;

    return {
      days: WINDOW_DAYS,
      bugs: {
        open: SEVERITIES.reduce((a, s) => a + bySeverity[s], 0),
        bySeverity,
        latest: bugs.latest,
      },
      myWork: {
        tests: myTests,
        bugsToFix: myBugs.toFix,
        bugsToVerify: myBugs.toVerify,
      },
      topFailing: failing.map((f) => ({
        ...f,
        failRate: Math.round((f.failures / f.executed) * 1000) / 10,
      })),
      coverage: {
        ...coverage,
        percent: coverage.criteria
          ? Math.round((coverage.covered / coverage.criteria) * 1000) / 10
          : null,
      },
    };
  }
}
