import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  prChangeSets,
  prImpactAnalyses,
  pullRequests,
} from '../../../db/schema';

const p = pullRequests;
const c = prChangeSets;

/** Data access for `pr_change_sets` and the change set of each pull request. */
@Injectable()
export class ChangeSetsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Open pull requests, and every pull request already in a change set (merged ones keep their place). */
  forGrouping(projectId: string, db: Executor = this.db) {
    return db
      .select({
        id: p.id,
        repo: p.repo,
        branch: p.branch,
        title: p.title,
        state: p.state,
        changeSetId: p.changeSetId,
        manual: p.changeSetManual,
      })
      .from(p)
      .where(
        and(
          eq(p.projectId, projectId),
          or(eq(p.state, 'open'), isNotNull(p.changeSetId)),
        ),
      );
  }

  /** The change set with this key, made if there is none. */
  async ensure(projectId: string, key: string, db: Executor = this.db) {
    const [row] = await db
      .insert(c)
      .values({ projectId, key })
      .onConflictDoUpdate({
        target: [c.projectId, c.key],
        set: { key: sql`excluded.key` },
      })
      .returning({ id: c.id });
    return row.id;
  }

  async assign(
    ids: string[],
    changeSetId: string | null,
    manual?: boolean,
    db: Executor = this.db,
  ) {
    if (!ids.length) return;
    await db
      .update(p)
      .set({
        changeSetId,
        ...(manual !== undefined && { changeSetManual: manual }),
      })
      .where(inArray(p.id, ids));
  }

  /**
   * A pull request closed without merging leaves its change set (unless a person put it there), and a change set
   * of fewer than two pull requests is no set: its last member is let go.
   */
  async tidy(projectId: string, db: Executor = this.db) {
    await db
      .update(p)
      .set({ changeSetId: null })
      .where(
        and(
          eq(p.projectId, projectId),
          eq(p.state, 'closed'),
          eq(p.changeSetManual, false),
          isNotNull(p.changeSetId),
        ),
      );
    await db
      .delete(c)
      .where(
        and(
          eq(c.projectId, projectId),
          sql`(select count(*) from pull_requests m where m.change_set_id = "pr_change_sets"."id") < 2`,
        ),
      );
  }

  /** The pull requests of a change set, with the risk of their newest analysis. */
  async members(changeSetId: string, db: Executor = this.db) {
    const rows = await db
      .select({
        id: p.id,
        repo: p.repo,
        number: p.number,
        title: p.title,
        branch: p.branch,
        state: p.state,
        url: p.url,
        headSha: p.headSha,
      })
      .from(p)
      .where(eq(p.changeSetId, changeSetId))
      .orderBy(p.repo, p.number);
    if (!rows.length) return [];
    const latest = await db
      .selectDistinctOn([prImpactAnalyses.pullRequestId], {
        pullRequestId: prImpactAnalyses.pullRequestId,
        riskScore: prImpactAnalyses.riskScore,
        riskLevel: prImpactAnalyses.riskLevel,
        headSha: prImpactAnalyses.headSha,
      })
      .from(prImpactAnalyses)
      .where(
        inArray(
          prImpactAnalyses.pullRequestId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(
        prImpactAnalyses.pullRequestId,
        desc(prImpactAnalyses.createdAt),
      );
    return rows.map((r) => {
      const a = latest.find((l) => l.pullRequestId === r.id);
      return {
        ...r,
        analysis: a
          ? {
              riskScore: a.riskScore,
              riskLevel: a.riskLevel,
              outdated: a.headSha !== r.headSha,
            }
          : null,
      };
    });
  }

  async find(changeSetId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(c)
      .where(eq(c.id, changeSetId))
      .limit(1);
    return row;
  }

  /** How many pull requests each change set of the project has. */
  async sizes(projectId: string, db: Executor = this.db) {
    const rows = await db
      .select({ id: p.changeSetId, n: sql<number>`count(*)::int` })
      .from(p)
      .where(and(eq(p.projectId, projectId), isNotNull(p.changeSetId)))
      .groupBy(p.changeSetId);
    return new Map(rows.map((r) => [r.id!, r.n]));
  }
}
