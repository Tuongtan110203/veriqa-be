/**
 * npm run db:seed — wipes users/workspaces (and everything under them) and loads db/seed/phase0.ts + phase1.ts + phase2.ts.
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
import { seedRequirements } from '../db/seed/phase2';
import {
  acceptanceCriteria,
  aiJobs,
  criterionTestCases,
  generatedCases,
  generatedScenarios,
  projectCounters,
  projects,
  projectStars,
  requirements,
  requirementTestCases,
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
      const caseIds = new Map<string, string>();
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
        caseIds.set(`${c.project}/${c.number}`, row.id);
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

      // Phase 2 — requirements (analysis results, criteria, traceability) and one AI generation.
      const workspaceOf = new Map(
        seedProjects.map((p) => [p.key, workspaceIds.get(p.workspace)!]),
      );
      const reqNumber = new Map<string, number>();
      for (const r of seedRequirements) {
        const projectId = projectIds.get(r.project)!;
        const number = (reqNumber.get(r.project) ?? 0) + 1;
        reqNumber.set(r.project, number);
        const uploadedBy = userIds.get(r.uploadedBy)!;
        const [req] = await tx
          .insert(requirements)
          .values({
            projectId,
            number,
            title: r.title,
            module: r.module,
            format: r.format,
            fileName: r.fileName,
            fileSizeBytes: r.sizeBytes,
            contentText: r.text,
            status: r.status,
            progress: r.status === 'analyzed' ? 100 : null,
            summary: r.summary,
            risks: r.risks,
            error: r.error ?? null,
            uploadedBy,
          })
          .returning({ id: requirements.id });
        const criteria = r.criteria.length
          ? await tx
              .insert(acceptanceCriteria)
              .values(
                r.criteria.map((text, i) => ({
                  requirementId: req.id,
                  code: `AC${i + 1}`,
                  position: i + 1,
                  text,
                })),
              )
              .returning({
                id: acceptanceCriteria.id,
                code: acceptanceCriteria.code,
              })
          : [];
        for (const [num, codes] of Object.entries(r.links)) {
          const testCaseId = caseIds.get(`${r.project}/${num}`)!;
          await tx
            .insert(requirementTestCases)
            .values({ requirementId: req.id, testCaseId });
          for (const code of codes)
            await tx.insert(criterionTestCases).values({
              criterionId: criteria.find((c) => c.code === code)!.id,
              testCaseId,
            });
        }
        const job = (
          kind: 'requirement_analysis' | 'test_generation',
          cost: number,
          input: Record<string, unknown>,
        ) =>
          tx
            .insert(aiJobs)
            .values({
              workspaceId: workspaceOf.get(r.project)!,
              projectId,
              kind,
              status: 'succeeded',
              model: 'claude-opus-5-5',
              input,
              inputTokens: Math.round((cost / 2) * 250_000),
              outputTokens: Math.round((cost / 2) * 50_000),
              costUsd: cost.toFixed(4),
              requestedBy: uploadedBy,
              startedAt: sql`now()`,
              finishedAt: sql`now()`,
            })
            .returning({ id: aiJobs.id });
        if (r.analysisCost)
          await job('requirement_analysis', r.analysisCost, {
            requirementId: req.id,
          });
        if (r.generation) {
          const [gen] = await job('test_generation', r.generation.cost, {
            requirementId: req.id,
            kinds: ['positive', 'negative', 'boundary', 'security'],
            maxCases: 12,
            instructions: null,
          });
          for (const [i, sc] of r.generation.scenarios.entries()) {
            const [scenario] = await tx
              .insert(generatedScenarios)
              .values({
                aiJobId: gen.id,
                requirementId: req.id,
                code: `SC-${i + 1}`,
                title: sc.title,
                description: sc.description,
                kind: sc.kind,
                criteriaCodes: sc.criteria,
              })
              .returning({ id: generatedScenarios.id });
            await tx.insert(generatedCases).values(
              sc.cases.map((c) => ({
                scenarioId: scenario.id,
                title: c.title,
                priority: c.priority,
                type: c.type,
                confidence: c.confidence,
                criteriaCodes: c.criteria,
                preconditions: c.preconditions,
                steps: c.steps,
                testData: c.testData,
              })),
            );
          }
        }
      }
    });

    console.log(
      `✓ Seeded ${seedUsers.length} users, ${seedWorkspaces.length} workspaces, ${seedProjects.length} projects, ${seedCases.length} test cases, ${seedRequirements.length} requirements.\n` +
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
