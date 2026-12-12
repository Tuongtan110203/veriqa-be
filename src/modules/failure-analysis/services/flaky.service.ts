import { Injectable } from '@nestjs/common';
import type { Membership } from '../../workspaces/roles';
import type { ListFlakyTestsQuery } from '../dto/failure-analysis.dto';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { FlakyRepository } from '../repositories/flaky.repository';

@Injectable()
export class FlakyService {
  constructor(private readonly flaky: FlakyRepository) {}

  async list(projectId: string, query: ListFlakyTestsQuery) {
    return this.flaky.listFlaky(
      projectId,
      { minScore: query.minScore, quarantinedOnly: query.quarantinedOnly },
      { page: query.page, pageSize: query.pageSize },
    );
  }

  async recompute(projectId: string) {
    return this.flaky.recomputeForProject(projectId);
  }

  async quarantine(
    m: Membership,
    projectId: string,
    caseId: string,
    quarantined: boolean,
  ) {
    const exists = await this.flaky.caseExists(projectId, caseId);
    if (!exists) throw FailureAnalysisErrors.caseNotFound();
    return this.flaky.setQuarantine(
      projectId,
      caseId,
      quarantined ? m.userId : null,
    );
  }
}
