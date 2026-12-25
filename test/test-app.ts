import { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { DB, type Database } from '../src/db/database.module';
import {
  LlmClient,
  LlmError,
  type LlmRequest,
  type LlmResult,
} from '../src/modules/ai/llm-client';
import { Mailer, type MailMessage } from '../src/modules/mail/mailer';

/** Test double for the Mailer port: keeps messages so tests can read codes and links. */
export class CapturingMailer extends Mailer {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  last(to: string): MailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === to);
  }

  lastCode(to: string): string {
    const code = /\b(\d{6})\b/.exec(this.last(to)?.text ?? '')?.[1];
    if (!code) throw new Error(`no verification code sent to ${to}`);
    return code;
  }

  /** Token from the last emailed link (reset or invitation). */
  lastLinkToken(to: string): string {
    const token = /token=([^\s&]+)/.exec(this.last(to)?.text ?? '')?.[1];
    if (!token) throw new Error(`no link sent to ${to}`);
    return decodeURIComponent(token);
  }
}

/**
 * Test double for the LlmClient port: no network, no cost. Replies come from `queue` (results, errors or
 * functions of the request), else from `fallback`. Every request is kept in `calls`.
 */
export class ScriptedLlm extends LlmClient {
  readonly calls: LlmRequest[] = [];
  readonly queue: (LlmResult | Error | ((req: LlmRequest) => LlmResult))[] = [];
  fallback: ((req: LlmRequest) => LlmResult) | null = null;

  generate(req: LlmRequest): Promise<LlmResult> {
    this.calls.push(req);
    const next = this.queue.shift() ?? this.fallback;
    if (!next) return Promise.reject(new LlmError('No scripted reply.'));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(typeof next === 'function' ? next(req) : next);
  }
}

export type ErrorBody = {
  success: false;
  error: { code: string; message: string; details?: Record<string, unknown> };
};

/** "veriqa_session=…" from a response, ready to send back as a Cookie header. */
export function sessionCookie(res: request.Response): string {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const cookie = raw.find((c) => c.startsWith('veriqa_session='));
  if (!cookie) throw new Error('no session cookie set');
  return cookie.split(';')[0];
}

export const TEST_PASSWORD = 'Sup3r-secret';

/** Empties the test database, so every test starts from nothing. */
export async function emptyTables(db: Database) {
  // background work of the previous test (an AI job, the activity log) may still be writing
  for (let attempt = 1; ; attempt++) {
    try {
      await db.execute(
        sql`TRUNCATE users, workspaces, verification_tokens, project_counters, tags, oauth_clients, system_events, admin_alerts, platform_settings, coupons, announcements RESTART IDENTITY CASCADE`,
      );
      return;
    } catch (e) {
      const code = (e as { cause?: { code?: string } }).cause?.code;
      if (code !== '40P01' || attempt === 3) throw e;
    }
  }
}

export async function createTestApp(
  override: (b: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
) {
  const mailer = new CapturingMailer();
  const llm = new ScriptedLlm();
  const moduleRef = await override(
    Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Mailer)
      .useValue(mailer)
      .overrideProvider(LlmClient)
      .useValue(llm),
  ).compile();

  const app: INestApplication<App> = moduleRef.createNestApplication({
    rawBody: true,
  });
  setupApp(app);
  await app.init();

  const db = app.get<Database>(DB);
  if (!/veriqa_test/.test(process.env.DATABASE_URL ?? '')) {
    throw new Error(
      'e2e tests must run against the veriqa_test database (see .env.test)',
    );
  }
  const http = () => request(app.getHttpServer());

  /** Empties every phase-0 table (test DB only). */
  const reset = async () => {
    mailer.sent.length = 0;
    llm.calls.length = 0;
    llm.queue.length = 0;
    llm.fallback = null;
    await emptyTables(db);
  };

  /** Register + verify through the API. Returns the session cookie, user id and their first workspace id. */
  const signUp = async (
    name: string,
    email: string,
    workspace = `${name}'s workspace`,
  ) => {
    await http()
      .post('/auth/register')
      .send({ name, email, workspace, password: TEST_PASSWORD })
      .expect(201);
    const verified = await http()
      .post('/auth/verify-email')
      .send({ email, code: mailer.lastCode(email) })
      .expect(200);
    const cookie = sessionCookie(verified);
    const me = await http().get('/me').set('Cookie', cookie).expect(200);
    const body = me.body.data as {
      user: { id: string };
      workspaces: { id: string }[];
    };
    return { cookie, userId: body.user.id, workspaceId: body.workspaces[0].id };
  };

  return { app, mailer, llm, db, http, reset, signUp };
}
