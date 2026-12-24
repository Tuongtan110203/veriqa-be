import { sql } from 'drizzle-orm';
import {
  type JiraAuth,
  JiraClient,
  JiraError,
  type JiraIssue,
} from '../src/modules/bugs/jira-client';
import {
  adfToText,
  priorityOf,
  splitSections,
  statusOf,
  titleOf,
} from '../src/modules/bugs/jira-mapping';
import { IssueTokensAtRestService } from '../src/modules/projects/services/issue-tokens-at-rest.service';
import { createTestApp, type ErrorBody } from './test-app';

jest.setTimeout(90_000);

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000',
  'hex',
);

/** Jira as a few issues in memory; records what it was asked. */
class FakeJiraClient extends JiraClient {
  issues = new Map<string, JiraIssue>();
  queries: string[] = [];
  auths: JiraAuth[] = [];
  downloads: string[] = [];
  failKeys = new Set<string>();

  search(auth: JiraAuth, jql: string) {
    this.auths.push(auth);
    this.queries.push(jql);
    return Promise.resolve({
      issues: [...this.issues.values()].map((i) => ({
        key: i.key,
        url: i.url,
        title: i.title,
        type: i.type,
        status: i.status,
        statusCategory: i.statusCategory,
        priority: i.priority,
        assignee: i.assignee,
        updatedAt: i.updatedAt,
      })),
      nextPageToken: null,
    });
  }

  issue(_auth: JiraAuth, key: string) {
    if (this.failKeys.has(key))
      return Promise.reject(
        new JiraError('Jira could not find that project or issue.'),
      );
    const i = this.issues.get(key);
    if (!i)
      return Promise.reject(
        new JiraError('Jira could not find that project or issue.'),
      );
    return Promise.resolve(structuredClone(i));
  }

  attachment(_auth: JiraAuth, id: string) {
    this.downloads.push(id);
    return Promise.resolve(PNG);
  }
}

function issue(key: string, over: Partial<JiraIssue> = {}): JiraIssue {
  return {
    key,
    url: `https://acme.atlassian.net/browse/${key}`,
    title: `Issue ${key}`,
    type: 'Bug',
    status: 'To Do',
    statusCategory: 'new',
    priority: 'Medium',
    assignee: null,
    updatedAt: '2026-12-20T10:00:00.000Z',
    description: '',
    environment: '',
    resolution: null,
    resolvedAt: null,
    assigneeEmail: null,
    foundIn: [],
    fixedIn: [],
    comments: [],
    attachments: [],
    ...over,
  };
}

describe('Jira → Veriqa bug import (pure mapping)', () => {
  it('reads ADF as text, splits the usual headings and maps status and priority', () => {
    expect(
      adfToText({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Open' },
              { type: 'hardBreak' },
              { type: 'text', text: 'the cart' },
            ],
          },
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [
                  {
                    type: 'paragraph',
                    content: [{ type: 'text', text: 'one' }],
                  },
                ],
              },
              {
                type: 'listItem',
                content: [
                  {
                    type: 'paragraph',
                    content: [{ type: 'text', text: 'two' }],
                  },
                ],
              },
            ],
          },
        ],
      }),
    ).toBe('Open\nthe cart\n- one\n- two');
    expect(adfToText(null)).toBe('');
    expect(adfToText('plain')).toBe('plain');

    expect(
      splitSections(
        'Seen on checkout.\n\nSteps to reproduce:\n1. Add item\n2. Pay\n\nExpected:\nPaid\n\nActual:\n500 error',
      ),
    ).toEqual({
      description: 'Seen on checkout.',
      stepsToReproduce: '1. Add item\n2. Pay',
      expectedResult: 'Paid',
      actualResult: '500 error',
    });

    expect(statusOf('new', null)).toEqual({ status: 'open', resolution: null });
    expect(statusOf('indeterminate', null).status).toBe('in_progress');
    expect(statusOf('done', 'Done')).toEqual({
      status: 'closed',
      resolution: 'fixed',
    });
    expect(statusOf('done', "Won't Do")).toEqual({
      status: 'rejected',
      resolution: 'wont_fix',
    });
    expect(statusOf('done', 'Duplicate').resolution).toBe('duplicate');
    expect(statusOf('done', 'Cannot Reproduce').resolution).toBe(
      'cannot_reproduce',
    );

    expect(priorityOf('Highest')).toBe('critical');
    expect(priorityOf('High')).toBe('high');
    expect(priorityOf('Lowest')).toBe('low');
    expect(priorityOf('P2 whatever')).toBe('medium');
    expect(priorityOf(null)).toBe('medium');

    expect(titleOf('[BUG-12] Login fails')).toBe('Login fails');
  });
});

type Bug = {
  title: string;
  resolvedAt: string | null;
  comments: unknown[];
  attachments: { id: string }[];
};

describe('Jira → Veriqa bug import (e2e)', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  const jira = new FakeJiraClient();

  beforeAll(async () => {
    t = await createTestApp((b) =>
      b.overrideProvider(JiraClient).useValue(jira),
    );
  });
  afterAll(async () => {
    await t.app.close();
  });
  beforeEach(async () => {
    await t.reset();
    jira.issues.clear();
    jira.queries.length = 0;
    jira.auths.length = 0;
    jira.downloads.length = 0;
    jira.failKeys.clear();
  });

  async function setup() {
    const owner = await t.signUp('Owner', 'owner@veriqa.test');
    const p = await t
      .http()
      .post(`/workspaces/${owner.workspaceId}/projects`)
      .set('Cookie', owner.cookie)
      .send({ key: 'PAY', name: 'Pay' })
      .expect(201);
    const projectId = p.body.data.id as string;
    const join = async (name: string, role: string) => {
      const u = await t.signUp(name, `${name.toLowerCase()}@veriqa.test`);
      await t.db.execute(
        sql`insert into workspace_members (workspace_id, user_id, role) values (${owner.workspaceId}, ${u.userId}, ${role})`,
      );
      return u;
    };
    const dev = await join('Dev', 'member');
    const viewer = await join('Vera', 'viewer');
    const outsider = await t.signUp('Out', 'out@veriqa.test');
    return { owner, dev, viewer, outsider, projectId };
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  const connect = (c: Ctx) =>
    t
      .http()
      .put(`/projects/${c.projectId}/issue-integrations`)
      .set('Cookie', c.owner.cookie)
      .send({
        provider: 'jira',
        baseUrl: 'https://acme.atlassian.net',
        projectKey: 'KAN',
        email: 'qa@acme.test',
        apiToken: 'secret-token',
      })
      .expect(200);

  const importKeys = (c: Ctx, keys: string[], cookie = c.dev.cookie) =>
    t
      .http()
      .post(`/projects/${c.projectId}/jira/import`)
      .set('Cookie', cookie)
      .send({ keys });

  const bug = async (c: Ctx, id: string) =>
    (
      await t
        .http()
        .get(`/projects/${c.projectId}/bugs/${id}`)
        .set('Cookie', c.owner.cookie)
        .expect(200)
    ).body.data as Bug;

  it('stores the Jira token encrypted, and encrypts one saved before in clear text', async () => {
    const c = await setup();
    await connect(c);
    const stored = async () =>
      (
        (
          await t.db.execute(
            sql`select api_token from issue_integrations where project_id = ${c.projectId}`,
          )
        ).rows[0] as { api_token: string }
      ).api_token;
    expect(await stored()).toMatch(/^enc:/);
    expect(await stored()).not.toContain('secret-token');
    // the API never shows it
    const list = await t
      .http()
      .get(`/projects/${c.projectId}/issue-integrations`)
      .set('Cookie', c.owner.cookie)
      .expect(200);
    expect(JSON.stringify(list.body)).not.toContain('enc:');

    // a token saved by the old code, in clear text: still works, and is encrypted by the boot task
    await t.db.execute(
      sql`update issue_integrations set api_token = 'old-plain-token' where project_id = ${c.projectId}`,
    );
    await t
      .http()
      .get(`/projects/${c.projectId}/jira/issues`)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(jira.auths.at(-1)?.token).toBe('old-plain-token');
    const sealer = t.app.get(IssueTokensAtRestService);
    expect(await sealer.sealPlain()).toBe(1);
    expect(await sealer.sealPlain()).toBe(0);
    expect(await stored()).toMatch(/^enc:/);
    await t
      .http()
      .get(`/projects/${c.projectId}/jira/issues`)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(jira.auths.at(-1)?.token).toBe('old-plain-token');

    // saving without a token keeps the encrypted one
    await t
      .http()
      .put(`/projects/${c.projectId}/issue-integrations`)
      .set('Cookie', c.owner.cookie)
      .send({
        provider: 'jira',
        baseUrl: 'https://acme.atlassian.net',
        projectKey: 'KAN',
        email: 'qa@acme.test',
      })
      .expect(200);
    await t
      .http()
      .get(`/projects/${c.projectId}/jira/issues`)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(jira.auths.at(-1)?.token).toBe('old-plain-token');
  });

  it('asks for a Jira connection first', async () => {
    const c = await setup();
    const res = await t
      .http()
      .get(`/projects/${c.projectId}/jira/issues`)
      .set('Cookie', c.dev.cookie)
      .expect(400);
    expect((res.body as ErrorBody).error.code).toBe('JIRA_NOT_CONNECTED');
    await importKeys(c, ['KAN-1']).expect(400);
  });

  it('lists the Bug issues not done, imports them with comments and files, and never twice', async () => {
    const c = await setup();
    await connect(c);
    jira.issues.set(
      'KAN-1',
      issue('KAN-1', {
        title: '[BUG-3] Checkout fails on Safari',
        priority: 'Highest',
        status: 'In Progress',
        statusCategory: 'indeterminate',
        assignee: 'Dev',
        assigneeEmail: 'dev@veriqa.test',
        description:
          'Only on Safari 18.\n\nSteps to reproduce:\n1. Add item\n2. Pay\n\nExpected:\nPaid\n\nActual:\nSpinner forever',
        environment: 'staging',
        foundIn: ['1.4.0'],
        comments: [
          {
            id: '100',
            author: 'Mai Tran',
            body: 'Seen again today',
            createdAt: '2026-12-20T09:00:00.000Z',
          },
        ],
        attachments: [
          { id: 'a1', name: 'screen.png', size: 1200 },
          { id: 'a2', name: 'setup.exe', size: 1200 },
          { id: 'a3', name: 'huge.mp4', size: 90 * 1024 * 1024 },
        ],
      }),
    );
    jira.issues.set(
      'KAN-2',
      issue('KAN-2', {
        title: 'Old typo',
        status: 'Done',
        statusCategory: 'done',
        resolution: "Won't Do",
        resolvedAt: '2026-12-01T00:00:00.000Z',
        assigneeEmail: 'stranger@elsewhere.test',
      }),
    );

    const list = await t
      .http()
      .get(`/projects/${c.projectId}/jira/issues`)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(jira.queries[0]).toBe(
      'project = "KAN" AND issuetype = Bug AND statusCategory != Done ORDER BY updated DESC',
    );
    expect(jira.auths[0]).toEqual({
      baseUrl: 'https://acme.atlassian.net',
      email: 'qa@acme.test',
      token: 'secret-token',
    });
    expect(list.body.data.projectKey).toBe('KAN');
    expect(list.body.data.items[0]).toMatchObject({ key: 'KAN-1', bug: null });

    // filters and search
    await t
      .http()
      .get(
        `/projects/${c.projectId}/jira/issues?status=all&type=all&q=say "hi"`,
      )
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(jira.queries[1]).toBe(
      'project = "KAN" AND text ~ "say \\"hi\\"" ORDER BY updated DESC',
    );
    await t
      .http()
      .get(`/projects/${c.projectId}/jira/issues?status=done&q=kan-7`)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(jira.queries[2]).toBe(
      'project = "KAN" AND issuetype = Bug AND statusCategory = Done AND key = "KAN-7" ORDER BY updated DESC',
    );

    const res = await importKeys(c, ['kan-1', 'KAN-2']).expect(200);
    expect(res.body.data).toMatchObject({ created: 2, updated: 0, failed: [] });
    const [one, two] = res.body.data.imported as {
      bugId: string;
      code: string;
      comments: number;
      files: number;
      filesSkipped: number;
    }[];
    expect(one).toMatchObject({ comments: 1, files: 1, filesSkipped: 2 });
    expect(jira.downloads).toEqual(['a1']);

    const b1 = await bug(c, one.bugId);
    expect(b1).toMatchObject({
      code: one.code,
      title: 'Checkout fails on Safari',
      description: 'Only on Safari 18.',
      stepsToReproduce: '1. Add item\n2. Pay',
      expectedResult: 'Paid',
      actualResult: 'Spinner forever',
      environment: 'staging',
      foundInVersion: '1.4.0',
      status: 'in_progress',
      priority: 'critical',
      severity: 'critical',
      assignee: { id: c.dev.userId },
      reporter: { id: c.dev.userId },
      externalProvider: 'jira',
      externalIssueKey: 'KAN-1',
      externalIssueUrl: 'https://acme.atlassian.net/browse/KAN-1',
      externalStatus: 'In Progress',
    });
    expect(b1.comments).toMatchObject([
      {
        body: 'Seen again today',
        externalAuthor: 'Mai Tran',
        author: null,
      },
    ]);
    expect(b1.attachments).toMatchObject([
      { name: 'screen.png', kind: 'screenshot' },
    ]);
    // the copied file can be opened like any other
    await t
      .http()
      .get(
        `/projects/${c.projectId}/bugs/${one.bugId}/attachments/${b1.attachments[0].id}`,
      )
      .set('Cookie', c.owner.cookie)
      .expect(200);

    const b2 = await bug(c, two.bugId);
    expect(b2).toMatchObject({
      status: 'rejected',
      resolution: 'wont_fix',
      assignee: null,
    });
    expect(b2.resolvedAt).toBeTruthy();

    // the list now points at the bugs
    const again = await t
      .http()
      .get(`/projects/${c.projectId}/jira/issues`)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(again.body.data.items[0].bug).toEqual({
      id: one.bugId,
      code: one.code,
    });

    // importing again updates, adds only what is new
    const i1 = jira.issues.get('KAN-1')!;
    i1.title = 'Checkout fails on Safari and Firefox';
    i1.comments.push({
      id: '101',
      author: 'Dev',
      body: 'Fixed in 1.4.1',
      createdAt: '2026-12-21T09:00:00.000Z',
    });
    const second = await importKeys(c, ['KAN-1']).expect(200);
    expect(second.body.data).toMatchObject({ created: 0, updated: 1 });
    expect(second.body.data.imported[0]).toMatchObject({
      comments: 1,
      files: 0,
    });
    expect(jira.downloads).toEqual(['a1']);
    const b1b = await bug(c, one.bugId);
    expect(b1b.title).toBe('Checkout fails on Safari and Firefox');
    expect(b1b.comments).toHaveLength(2);
    expect(b1b.attachments).toHaveLength(1);
    const count = await t.db.execute(
      sql`select count(*)::int as n from bugs where project_id = ${c.projectId}`,
    );
    expect((count.rows[0] as { n: number }).n).toBe(2);
  });

  it('syncs a linked bug from Jira and refuses one that is not linked', async () => {
    // (pushing a linked bug again is refused: it would make a second issue)
    const c = await setup();
    await connect(c);
    jira.issues.set('KAN-5', issue('KAN-5', { title: 'Coupon ignored' }));
    const res = await importKeys(c, ['KAN-5']).expect(200);
    const bugId = res.body.data.imported[0].bugId as string;

    const i = jira.issues.get('KAN-5')!;
    i.status = 'Done';
    i.statusCategory = 'done';
    i.resolution = 'Done';
    i.fixedIn = ['2.0'];
    const synced = await t
      .http()
      .post(`/projects/${c.projectId}/bugs/${bugId}/jira-sync`)
      .set('Cookie', c.dev.cookie)
      .expect(200);
    expect(synced.body.data.bug).toMatchObject({
      status: 'closed',
      resolution: 'fixed',
      fixedInVersion: '2.0',
      externalStatus: 'Done',
    });

    const own = await t
      .http()
      .post(`/projects/${c.projectId}/bugs`)
      .set('Cookie', c.dev.cookie)
      .send({ title: 'Made in Veriqa' })
      .expect(201);
    const refused = await t
      .http()
      .post(`/projects/${c.projectId}/bugs/${own.body.data.id}/jira-sync`)
      .set('Cookie', c.dev.cookie)
      .expect(409);
    expect((refused.body as ErrorBody).error.code).toBe('BUG_NOT_FROM_JIRA');

    const pushAgain = await t
      .http()
      .post(`/projects/${c.projectId}/bugs/${bugId}/push-issue`)
      .set('Cookie', c.dev.cookie)
      .send({ provider: 'linear' })
      .expect(409);
    expect((pushAgain.body as ErrorBody).error).toMatchObject({
      code: 'BUG_ALREADY_LINKED',
      details: { key: 'KAN-5' },
    });

    // Jira is gone or refuses: a readable 502
    jira.failKeys.add('KAN-5');
    const down = await t
      .http()
      .post(`/projects/${c.projectId}/bugs/${bugId}/jira-sync`)
      .set('Cookie', c.dev.cookie)
      .expect(502);
    expect((down.body as ErrorBody).error).toMatchObject({
      code: 'JIRA_FAILED',
      message: 'Jira could not find that project or issue.',
    });
  });

  it('imports what it can, refuses other Jira projects and checks who asks', async () => {
    const c = await setup();
    await connect(c);
    jira.issues.set('KAN-8', issue('KAN-8'));
    jira.failKeys.add('KAN-9');

    const res = await importKeys(c, ['KAN-8', 'KAN-9']).expect(200);
    expect(res.body.data).toMatchObject({
      created: 1,
      failed: [
        { key: 'KAN-9', message: 'Jira could not find that project or issue.' },
      ],
    });

    const wrong = await importKeys(c, ['OPS-1']).expect(400);
    expect((wrong.body as ErrorBody).error.code).toBe('JIRA_WRONG_PROJECT');
    for (const keys of [
      [],
      ['not a key'],
      Array.from({ length: 26 }, (_, i) => `KAN-${i + 1}`),
    ])
      expect(
        ((await importKeys(c, keys).expect(400)).body as ErrorBody).error.code,
      ).toBe('VALIDATION_FAILED');

    await importKeys(c, ['KAN-8'], c.viewer.cookie).expect(403);
    await t
      .http()
      .get(`/projects/${c.projectId}/jira/issues`)
      .set('Cookie', c.viewer.cookie)
      .expect(403);
    await importKeys(c, ['KAN-8'], c.outsider.cookie).expect(404);
  });
});
