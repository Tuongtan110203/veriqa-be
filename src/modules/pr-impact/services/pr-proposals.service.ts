import { Injectable } from '@nestjs/common';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import type { Membership } from '../../workspaces/roles';
import { PrErrors } from '../pr-impact.errors';
import { PrImpactRepository } from '../repositories/pr-impact.repository';
import { PrImpactService } from './pr-impact.service';

/** Tag every test case that came from a pull request carries, so a person can find and review them. */
export const NEW_TAG = 'new';

/** The test cases the AI wrote for what a pull request changes: a person accepts them into the project, or not. */
@Injectable()
export class PrProposalsService {
  constructor(
    private readonly repo: PrImpactRepository,
    private readonly prs: PrImpactService,
    private readonly cases: TestCasesService,
  ) {}

  /** Becomes a real test case (draft, tagged `new` and with the pull request number). */
  async accept(
    m: Membership,
    projectId: string,
    prId: string,
    proposedId: string,
  ) {
    const pr = await this.prs.require(projectId, prId);
    const p = await this.repo.findProposed(prId, proposedId);
    if (!p) throw PrErrors.proposalNotFound();
    if (p.status !== 'accepted') {
      const created = await this.cases.create(m, projectId, {
        title: p.title,
        priority: p.priority,
        type: p.type,
        status: 'draft',
        format: 'steps',
        preconditions: p.preconditions,
        steps: (p.steps as { action: string; expected: string }[]).map((s) => ({
          action: s.action,
          data: null,
          expected: s.expected,
        })),
        tags: [NEW_TAG, `pr-${pr.number}`],
        automated: false,
      });
      await this.repo.updateProposed(proposedId, {
        status: 'accepted',
        testCaseId: created.id,
      });
      // the analysis on screen follows at once: the test checks its change and joins the tests to run
      await this.prs.applyAccepted(projectId, prId, p, created);
    }
    return this.prs.get(projectId, prId);
  }

  async acceptAll(m: Membership, projectId: string, prId: string) {
    const analysis = await this.repo.latestAnalysis(prId);
    if (!analysis) throw PrErrors.notAnalyzed();
    for (const p of await this.repo.proposed(analysis.id))
      if (p.status === 'proposed') await this.accept(m, projectId, prId, p.id);
    return this.prs.get(projectId, prId);
  }

  async reject(projectId: string, prId: string, proposedId: string) {
    await this.prs.require(projectId, prId);
    const p = await this.repo.findProposed(prId, proposedId);
    if (!p) throw PrErrors.proposalNotFound();
    // a proposal already turned into a test case is deleted from the test cases, not here
    if (p.status === 'proposed')
      await this.repo.updateProposed(proposedId, { status: 'rejected' });
    return this.prs.get(projectId, prId);
  }
}
