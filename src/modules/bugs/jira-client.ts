import { Inject, Injectable } from '@nestjs/common';
import { type VisualConfig, visualConfig } from '../../config/visual.config';
import { assertAllowedUrl, UrlNotAllowed } from '../visual/url-guard';
import { adfToText } from './jira-mapping';

export type JiraAuth = { baseUrl: string; email: string; token: string };

export type JiraIssueSummary = {
  key: string;
  url: string;
  title: string;
  type: string;
  status: string;
  /** Jira's status category: new | indeterminate | done */
  statusCategory: string;
  priority: string | null;
  assignee: string | null;
  updatedAt: string;
};

export type JiraComment = {
  id: string;
  author: string;
  body: string;
  createdAt: string;
};

export type JiraAttachment = {
  id: string;
  name: string;
  size: number;
};

export type JiraIssue = JiraIssueSummary & {
  description: string;
  environment: string;
  resolution: string | null;
  resolvedAt: string | null;
  assigneeEmail: string | null;
  foundIn: string[];
  fixedIn: string[];
  comments: JiraComment[];
  attachments: JiraAttachment[];
};

/** What Jira answered, worded for a person (wrong token, missing project, …). */
export class JiraError extends Error {}

/** Reads issues from Jira Cloud (REST API v3) with an Atlassian email + API token. Tests use a fake. */
export abstract class JiraClient {
  abstract search(
    auth: JiraAuth,
    jql: string,
    page: { max: number; pageToken?: string },
  ): Promise<{ issues: JiraIssueSummary[]; nextPageToken: string | null }>;

  abstract issue(auth: JiraAuth, key: string): Promise<JiraIssue>;

  /** The file's bytes; refuses files larger than `maxBytes`. */
  abstract attachment(
    auth: JiraAuth,
    id: string,
    maxBytes: number,
  ): Promise<Buffer>;
}

type RawUser = { displayName?: string; emailAddress?: string } | null;
type RawIssue = {
  key: string;
  fields: {
    summary?: string;
    issuetype?: { name?: string };
    status?: { name?: string; statusCategory?: { key?: string } };
    priority?: { name?: string } | null;
    assignee?: RawUser;
    updated?: string;
    description?: unknown;
    environment?: unknown;
    resolution?: { name?: string } | null;
    resolutiondate?: string | null;
    versions?: { name?: string }[];
    fixVersions?: { name?: string }[];
    attachment?: { id: string; filename?: string; size?: number }[];
  };
};

const LIST_FIELDS = 'summary,issuetype,status,priority,assignee,updated';
const ISSUE_FIELDS = `${LIST_FIELDS},description,environment,resolution,resolutiondate,versions,fixVersions,attachment`;
const TIMEOUT_MS = 30_000;

@Injectable()
export class FetchJiraClient extends JiraClient {
  constructor(@Inject(visualConfig.KEY) private readonly cfg: VisualConfig) {
    super();
  }

  async search(
    auth: JiraAuth,
    jql: string,
    page: { max: number; pageToken?: string },
  ) {
    const q = new URLSearchParams({
      jql,
      fields: LIST_FIELDS,
      maxResults: String(page.max),
    });
    if (page.pageToken) q.set('nextPageToken', page.pageToken);
    const data = (await this.json(auth, `/rest/api/3/search/jql?${q}`)) as {
      issues?: RawIssue[];
      nextPageToken?: string;
      isLast?: boolean;
    };
    return {
      issues: (data.issues ?? []).map((i) => this.summary(auth, i)),
      nextPageToken:
        data.isLast === false ? (data.nextPageToken ?? null) : null,
    };
  }

  async issue(auth: JiraAuth, key: string): Promise<JiraIssue> {
    const k = encodeURIComponent(key);
    const raw = (await this.json(
      auth,
      `/rest/api/3/issue/${k}?fields=${ISSUE_FIELDS}`,
    )) as RawIssue;
    const comments = (await this.json(
      auth,
      `/rest/api/3/issue/${k}/comment?maxResults=100&orderBy=created`,
    )) as {
      comments?: {
        id: string;
        author?: RawUser;
        body?: unknown;
        created?: string;
      }[];
    };
    const f = raw.fields;
    return {
      ...this.summary(auth, raw),
      description: adfToText(f.description),
      environment: adfToText(f.environment),
      resolution: f.resolution?.name ?? null,
      resolvedAt: f.resolutiondate ?? null,
      assigneeEmail: f.assignee?.emailAddress?.toLowerCase() ?? null,
      foundIn: (f.versions ?? []).map((v) => v.name ?? '').filter(Boolean),
      fixedIn: (f.fixVersions ?? []).map((v) => v.name ?? '').filter(Boolean),
      comments: (comments.comments ?? []).map((c) => ({
        id: String(c.id),
        author: c.author?.displayName ?? 'Jira user',
        body: adfToText(c.body),
        createdAt: c.created ?? new Date().toISOString(),
      })),
      attachments: (f.attachment ?? []).map((a) => ({
        id: String(a.id),
        name: a.filename ?? 'file',
        size: a.size ?? 0,
      })),
    };
  }

  async attachment(auth: JiraAuth, id: string, maxBytes: number) {
    const res = await this.call(
      auth,
      `/rest/api/3/attachment/content/${encodeURIComponent(id)}`,
    );
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes)
      throw new JiraError('The file is too large.');
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > maxBytes) throw new JiraError('The file is too large.');
    return body;
  }

  private summary(auth: JiraAuth, i: RawIssue): JiraIssueSummary {
    const f = i.fields;
    return {
      key: i.key,
      url: `${this.base(auth)}/browse/${i.key}`,
      title: f.summary ?? '',
      type: f.issuetype?.name ?? '',
      status: f.status?.name ?? '',
      statusCategory: f.status?.statusCategory?.key ?? 'new',
      priority: f.priority?.name ?? null,
      assignee: f.assignee?.displayName ?? null,
      updatedAt: f.updated ?? '',
    };
  }

  private base = (auth: JiraAuth) => auth.baseUrl.replace(/\/+$/, '');

  private async json(auth: JiraAuth, path: string) {
    return (await this.call(auth, path)).json() as Promise<unknown>;
  }

  private async call(auth: JiraAuth, path: string) {
    const base = this.base(auth);
    try {
      // the address is typed by a workspace admin: never let it reach the server's own network
      await assertAllowedUrl(base, this.cfg.allowPrivateHosts);
    } catch (e) {
      throw new JiraError(
        e instanceof UrlNotAllowed
          ? e.message
          : 'The Jira address is not valid.',
      );
    }
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        headers: {
          Authorization: `Basic ${Buffer.from(`${auth.email}:${auth.token}`).toString('base64')}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new JiraError(`Jira at ${base} could not be reached.`);
    }
    if (res.ok) return res;
    if (res.status === 401 || res.status === 403)
      throw new JiraError(
        'Jira refused the email or API token. Check them in Settings → Jira & Linear.',
      );
    if (res.status === 404)
      throw new JiraError('Jira could not find that project or issue.');
    const text = await res.text().catch(() => '');
    let message = '';
    try {
      const body = JSON.parse(text) as { errorMessages?: string[] };
      message = body.errorMessages?.join(' ') ?? '';
    } catch {
      // not JSON
    }
    throw new JiraError(
      `Jira answered ${res.status}${message ? `: ${message.slice(0, 240)}` : '.'}`,
    );
  }
}
