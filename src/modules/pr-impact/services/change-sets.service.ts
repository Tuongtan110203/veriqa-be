import { Injectable } from '@nestjs/common';
import { planGroups } from '../change-sets';
import { PrErrors } from '../pr-impact.errors';
import { ChangeSetsRepository } from '../repositories/change-sets.repository';
import { PrImpactRepository } from '../repositories/pr-impact.repository';
import type { ServiceImpact } from '../service-graph';
import { ProjectServicesService } from './project-services.service';

export type ChangeSetVerdict = {
  verdict: 'consistent' | 'mismatch' | 'unrelated' | 'none';
  note: string;
};

/**
 * Pull requests of several repositories that make one change together. Grouped by branch name or ticket key
 * when they are synced; a person can add or remove one by hand, and that choice sticks.
 */
@Injectable()
export class ChangeSetsService {
  constructor(
    private readonly sets: ChangeSetsRepository,
    private readonly prs: PrImpactRepository,
    private readonly services: ProjectServicesService,
  ) {}

  /** Places new open pull requests in change sets, and lets go of what no longer belongs. */
  async regroup(projectId: string) {
    await this.sets.tidy(projectId);
    const plan = planGroups(await this.sets.forGrouping(projectId));
    const made = new Map<string, string>();
    const bySet = new Map<string, string[]>();
    for (const [prId, target] of plan.join) {
      let setId = target;
      if (target.startsWith('new:')) {
        const key = target.slice(4);
        setId = made.get(key) ?? (await this.sets.ensure(projectId, key));
        made.set(key, setId);
      }
      bySet.set(setId, [...(bySet.get(setId) ?? []), prId]);
    }
    for (const [setId, ids] of bySet) await this.sets.assign(ids, setId);
    await this.sets.tidy(projectId);
  }

  /** Puts a pull request with another one: in its change set, or in a new one for the two. */
  async join(projectId: string, prId: string, otherId: string) {
    if (prId === otherId) throw PrErrors.changeSetSelf();
    const [pr, other] = await Promise.all([
      this.prs.find(projectId, prId),
      this.prs.find(projectId, otherId),
    ]);
    if (!pr || !other) throw PrErrors.notFound();
    const setId =
      other.changeSetId ??
      (await this.sets.ensure(projectId, `manual:${other.id}`));
    await this.sets.assign([pr.id, other.id], setId, true);
    await this.sets.tidy(projectId);
  }

  /** Takes a pull request out of its change set; automatic grouping will not put it back. */
  async leave(projectId: string, prId: string) {
    const pr = await this.prs.find(projectId, prId);
    if (!pr) throw PrErrors.notFound();
    await this.sets.assign([pr.id], null, true);
    await this.sets.tidy(projectId);
  }

  /** Repositories (owner/name, lower case) of the other pull requests of the change set. */
  async alongside(pr: { id: string; changeSetId: string | null }) {
    if (!pr.changeSetId) return new Set<string>();
    const members = await this.sets.members(pr.changeSetId);
    return new Set(
      members.filter((m) => m.id !== pr.id).map((m) => m.repo.toLowerCase()),
    );
  }

  async members(changeSetId: string) {
    return this.sets.members(changeSetId);
  }

  sizes(projectId: string) {
    return this.sets.sizes(projectId);
  }

  /**
   * The change set of a pull request as the screen shows it, and what to watch: repositories that rely on a
   * changed contract without a pull request of their own, a side merged before the other, what the AI saw.
   */
  async view(
    projectId: string,
    pr: { id: string; repo: string; changeSetId: string | null },
    analysis: { services: unknown; changeSet: unknown } | undefined,
  ) {
    const members = pr.changeSetId
      ? await this.sets.members(pr.changeSetId)
      : [];
    const set = pr.changeSetId ? await this.sets.find(pr.changeSetId) : null;
    const others = members.filter((m) => m.id !== pr.id);
    const repos = new Set(others.map((m) => m.repo.toLowerCase()));
    const warnings: { kind: string; message: string }[] = [];

    // a dependent that reads a contract this pull request changes, with no pull request alongside
    const impacts = (analysis?.services ?? []) as ServiceImpact[];
    const contract = impacts.flatMap((i) => i.contract ?? []);
    if (contract.length) {
      const nodes = (await this.services.nodes(projectId)).services;
      for (const d of impacts.filter(
        (i) => i.role === 'dependent' && i.depth === 1,
      )) {
        const repo = nodes.find((n) => n.id === d.id)?.repo;
        if (!repo || repo === pr.repo.toLowerCase() || repos.has(repo))
          continue;
        warnings.push({
          kind: 'missing_pull_request',
          message: `${d.name} relies on ${contract
            .slice(0, 2)
            .map((p) => p.split('/').pop())
            .join(
              ', ',
            )}, which this pull request changes, and has no pull request alongside it. It may break once this is merged.`,
        });
      }
    }
    // one side merged, the other not yet
    const merged = members.filter((m) => m.state === 'merged');
    const open = members.filter((m) => m.state === 'open');
    if (merged.length && open.length)
      warnings.push({
        kind: 'half_merged',
        message: `${merged.map((m) => `${m.repo.split('/')[1]} #${m.number}`).join(', ')} ${merged.length === 1 ? 'is' : 'are'} merged but ${open.map((m) => `${m.repo.split('/')[1]} #${m.number}`).join(', ')} ${open.length === 1 ? 'is' : 'are'} still open: the two sides disagree until ${open.length === 1 ? 'it is' : 'they are'} merged.`,
      });
    const ai = analysis?.changeSet as ChangeSetVerdict | null | undefined;
    if (others.length && ai?.verdict === 'mismatch')
      warnings.push({ kind: 'mismatch', message: ai.note });
    if (others.length && ai?.verdict === 'unrelated')
      warnings.push({
        kind: 'unrelated',
        message: `${ai.note || 'These pull requests do not seem to touch each other.'} Remove one from the change set if they are separate changes.`,
      });

    return {
      changeSet: set
        ? {
            id: set.id,
            /** how the pull requests were tied: branch, ticket or by hand */
            by: set.key.startsWith('manual:')
              ? ('hand' as const)
              : set.key.startsWith('ticket:')
                ? ('ticket' as const)
                : ('branch' as const),
            key: set.key.replace(/^(branch|ticket|manual):/, ''),
            members: others,
            ai: ai && ai.verdict !== 'none' ? ai : null,
          }
        : null,
      warnings,
    };
  }
}
