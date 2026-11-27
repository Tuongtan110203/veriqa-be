/**
 * npm run db:seed — wipes the phase-0 tables and loads the sample data in db/seed/phase0.ts.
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
import {
  projects,
  projectStars,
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
        for (const userKey of p.starredBy) {
          await tx
            .insert(projectStars)
            .values({ projectId: row.id, userId: userIds.get(userKey)! });
        }
      }
    });

    console.log(
      `✓ Seeded ${seedUsers.length} users, ${seedWorkspaces.length} workspaces, ${seedProjects.length} projects.\n` +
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
