/**
 * npm run db:seed — wipes users/workspaces (and everything under them) and loads db/seed/phase0.ts + phase1.ts.
 * Dev only: refuses to run when NODE_ENV=production.
 */
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import {
  SEED_PASSWORD,
  seedProjects,
  seedUsers,
  seedWorkspaces,
} from '../db/seed/phase0';
import { seedCases } from '../db/seed/phase1';
import {
  projectCounters,
  projects,
  projectStars,
  suites,
  tags,
  testCaseRevisions,
  testCases,
  testCaseTags,
  testSteps,
  users,
  workspaceMembers,
  workspaces,
} from '../src/db/schema';
import { ScryptPasswordHasher } from '../src/modules/security/password-hasher';

try {
  process.loadEnvFile();
} catch {
  // no .env: rely on the real environment
}

async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Refusing to seed a production database.');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (see .env.example)');

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool);
  const passwordHash = await new ScryptPasswordHasher().hash(SEED_PASSWORD);

  try {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`TRUNCATE users, workspaces, verification_tokens, project_counters RESTART IDENTITY CASCADE`,
      );

      const userIds = new Map<string, string>();
      for (const u of seedUsers) {
        const [row] = await tx
          .insert(users)
          .values({
            email: u.email,
            name: u.name,
            color: u.color,
            passwordHash,
            emailVerifiedAt: sql`now()`,
          })
          .returning({ id: users.id });
        userIds.set(u.key, row.id);
      }
      const titleOf = new Map<string, string>(
        seedUsers.map((u) => [u.key, u.title]),
      );

      const workspaceIds = new Map<string, string>();
      for (const w of seedWorkspaces) {
        const owner = w.members.find(([, role]) => role === 'owner')![0];
        const [row] = await tx
          .insert(workspaces)
          .values({
            slug: w.slug,
            name: w.name,
            plan: w.plan,
            color: w.color,
            createdBy: userIds.get(owner),
          })
          .returning({ id: workspaces.id });
        workspaceIds.set(w.key, row.id);
        for (const [userKey, role] of w.members) {
          await tx.insert(workspaceMembers).values({
            workspaceId: row.id,
            userId: userIds.get(userKey)!,
            role,
            title: titleOf.get(userKey),
          });
        }
      }

      const projectIds = new Map<string, string>();
      for (const p of seedProjects) {
        const [row] = await tx
          .insert(projects)
          .values({
            workspaceId: workspaceIds.get(p.workspace)!,
            key: p.key,
            name: p.name,
            description: p.description,
            defaultEnvironment: p.defaultEnvironment,
            stack: p.stack,
            color: p.color,
            ownerId: userIds.get(p.owner),
          })
          .returning({ id: projects.id });
        projectIds.set(p.key, row.id);
        for (const userKey of p.starredBy) {
          await tx
            .insert(projectStars)
            .values({ projectId: row.id, userId: userIds.get(userKey)! });
        }
      }

      // Phase 1 — one suite per module, cases with steps/tags, and history v1.
      const suiteIds = new Map<string, string>();
      const tagIds = new Map<string, string>();
      const maxNumber = new Map<string, number>();
      for (const c of seedCases) {
        const projectId = projectIds.get(c.project)!;
        const suiteKey = `${c.project}/${c.module}`;
        if (!suiteIds.has(suiteKey)) {
          const position = [...suiteIds.keys()].filter((k) =>
            k.startsWith(`${c.project}/`),
          ).length;
          const [s] = await tx
            .insert(suites)
            .values({ projectId, name: c.module, position })
            .returning({ id: suites.id });
          suiteIds.set(suiteKey, s.id);
        }
        const ownerId = userIds.get(c.owner)!;
        const [row] = await tx
          .insert(testCases)
          .values({
            projectId,
            suiteId: suiteIds.get(suiteKey),
            number: c.number,
            title: c.title,
            module: c.module,
            priority: c.priority,
            type: c.type,
            status: c.status,
            preconditions: c.preconditions,
            automated: c.automated,
            ownerId,
            createdBy: ownerId,
            lastResult: c.lastResult,
            lastRunAt: c.lastResult === 'not_run' ? null : sql`now()`,
          })
          .returning({ id: testCases.id });
        await tx.insert(testSteps).values(
          c.steps.map((s, i) => ({
            testCaseId: row.id,
            position: i + 1,
            action: s.action,
            data: s.data ?? null,
            expected: s.expected,
          })),
        );
        for (const name of c.tags) {
          const tagKey = `${c.project}/${name}`;
          if (!tagIds.has(tagKey)) {
            const [t] = await tx
              .insert(tags)
              .values({ projectId, name })
              .returning({ id: tags.id });
            tagIds.set(tagKey, t.id);
          }
          await tx
            .insert(testCaseTags)
            .values({ testCaseId: row.id, tagId: tagIds.get(tagKey)! });
        }
        await tx.insert(testCaseRevisions).values({
          testCaseId: row.id,
          version: 1,
          snapshot: {
            title: c.title,
            suiteId: suiteIds.get(suiteKey),
            module: c.module,
            priority: c.priority,
            type: c.type,
            status: c.status,
            format: 'steps',
            preconditions: c.preconditions,
            body: null,
            automated: c.automated,
            ownerId,
            steps: c.steps.map((s) => ({ ...s, data: s.data ?? null })),
            tags: [...c.tags].sort(),
          },
          changedFields: ['created'],
          changedBy: ownerId,
        });
        maxNumber.set(
          c.project,
          Math.max(maxNumber.get(c.project) ?? 0, c.number),
        );
      }
      // New cases continue after the seeded numbers.
      for (const [key, last] of maxNumber)
        await tx.insert(projectCounters).values({
          projectId: projectIds.get(key)!,
          entity: 'test_case',
          lastValue: last,
        });
    });

    console.log(
      `✓ Seeded ${seedUsers.length} users, ${seedWorkspaces.length} workspaces, ${seedProjects.length} projects, ${seedCases.length} test cases.\n` +
        `  Sign in as any of them, e.g. ${seedUsers[0].email}, with the password from SEED_PASSWORD (default in db/seed/phase0.ts).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
