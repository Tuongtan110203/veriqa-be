/**
 * Creates the platform admin account, or resets it: email verified, password set, unlocked, admin flag on.
 * Never prints the password. Run once on the server (or again to reset the password):
 *
 *   ADMIN_EMAIL=admin@veriqa.xyz ADMIN_PASSWORD='…' ADMIN_NAME='Veriqa Admin' npm run admin:create
 *   docker compose run --rm -e ADMIN_EMAIL=… -e ADMIN_PASSWORD=… migrate npm run admin:create
 *
 * The account signs in to the admin site (and, like any account, to the product). Its first admin sign-in
 * sets up the authenticator app; ADMIN_RESET_2FA=1 removes it again (lost phone).
 */
import { Client } from 'pg';
import { passwordProblem } from '../src/modules/security/password-policy';
import { ScryptPasswordHasher } from '../src/modules/security/password-hasher';

async function main() {
  if (!process.env.DATABASE_URL) {
    try {
      process.loadEnvFile();
    } catch {
      // no .env: DATABASE_URL must come from the environment
    }
  }
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? '';
  const name = (process.env.ADMIN_NAME ?? 'Veriqa Admin').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new Error('Set ADMIN_EMAIL to a valid email address.');
  const problem = passwordProblem(password);
  if (problem) throw new Error(`ADMIN_PASSWORD: ${problem}`);
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set.');

  const hash = await new ScryptPasswordHasher().hash(password);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const res = await db.query<{ id: string; created: boolean }>(
      `insert into users (email, name, password_hash, email_verified_at, is_platform_admin)
       values ($1, $2, $3, now(), true)
       on conflict (email) do update set
         password_hash = excluded.password_hash,
         email_verified_at = coalesce(users.email_verified_at, now()),
         is_platform_admin = true,
         locked_at = null,
         locked_reason = null,
         updated_at = now()
       returning id, (xmax = 0) as created`,
      [email, name, hash],
    );
    // ADMIN_RESET_2FA=1: the phone is lost — the next admin sign-in sets up a new authenticator
    if (process.env.ADMIN_RESET_2FA === '1')
      await db.query(
        `update users set mfa_secret_encrypted = null, mfa_enabled_at = null, mfa_last_step = null, mfa_recovery_hashes = '{}' where id = $1`,
        [res.rows[0].id],
      );
    // a new password ends every session the account had
    await db.query('delete from sessions where user_id = $1', [res.rows[0].id]);
    console.log(
      `${res.rows[0].created ? 'Created' : 'Updated'} platform admin ${email} (${res.rows[0].id}).`,
    );
  } finally {
    await db.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
