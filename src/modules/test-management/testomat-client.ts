import { Injectable } from '@nestjs/common';
import { TestManagementErrors } from './test-management.errors';

export type TestomatAuth = {
  apiToken: string;
  projectId: string;
  baseUrl?: string;
  branch?: string;
};

export type TestomatProjectInfo = {
  id: string;
  title: string;
  framework: string | null;
  language: string | null;
};

export type TestomatSuiteNode = {
  id: string;
  title: string;
  fileType: 'folder' | 'file';
  parentId: string | null;
  testCount: number;
  file: string | null;
  children: TestomatSuiteNode[];
};

export type TestomatTestItem = {
  id: string;
  title: string;
  cleanTitle: string | null;
  description: string | null;
  state: string | null;
  priority: string | null;
  suiteId: string | null;
  tags: string[];
  labels: string[];
  code: string | null;
};

export abstract class TestomatClient {
  abstract getProjectInfo(auth: TestomatAuth): Promise<TestomatProjectInfo>;
  abstract listSuites(auth: TestomatAuth): Promise<TestomatSuiteNode[]>;
  abstract listTestsForSuite(
    auth: TestomatAuth,
    suiteId: string,
  ): Promise<TestomatTestItem[]>;
}

const DEFAULT_BASE_URL = 'https://app.testomat.io';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_TEST_PAGES = 50;
const TESTS_PER_PAGE = 100;

export function normalizeTestomatBaseUrl(raw?: string): string {
  const value = (raw ?? '').trim() || DEFAULT_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw TestManagementErrors.testomatInvalidBaseUrl();
  }
  const isLocal =
    parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  const allowHttp = process.env.NODE_ENV !== 'production' && isLocal;
  if (
    parsed.protocol !== 'https:' &&
    !(allowHttp && parsed.protocol === 'http:')
  ) {
    throw TestManagementErrors.testomatInvalidBaseUrl();
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

type RawRecord = Record<string, unknown>;

function unwrap(raw: unknown): RawRecord {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as RawRecord;
  const attrs = obj.attributes;
  if (attrs && typeof attrs === 'object') {
    return { id: obj.id, ...(attrs as RawRecord) };
  }
  return obj;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function mapSuiteNode(raw: unknown): TestomatSuiteNode {
  const r = unwrap(raw);
  const rawChildren = Array.isArray(r.children) ? r.children : [];
  return {
    id: str(r.id) ?? '',
    title: str(r.title) ?? 'Untitled Suite',
    fileType: r.file_type === 'folder' ? 'folder' : 'file',
    parentId: str(r.parent_id),
    testCount: num(r.test_count),
    file: str(r.file),
    children: rawChildren.map(mapSuiteNode).filter((c) => c.id !== ''),
  };
}

function mapTestItem(raw: unknown): TestomatTestItem {
  const r = unwrap(raw);
  const selfTags = Array.isArray(r.self_tags)
    ? r.self_tags.filter((t): t is string => typeof t === 'string')
    : Array.isArray(r.tags)
      ? r.tags.filter((t): t is string => typeof t === 'string')
      : [];
  const rawLabels = Array.isArray(r.labels) ? r.labels : [];
  const labels = rawLabels
    .map((l) => {
      if (typeof l === 'string') return l;
      if (l && typeof l === 'object') {
        return str((l as RawRecord).title) ?? str((l as RawRecord).slug);
      }
      return null;
    })
    .filter((l): l is string => Boolean(l));

  return {
    id: str(r.id) ?? '',
    title: str(r.title) ?? 'Untitled test case',
    cleanTitle: str(r.clean_title),
    description: typeof r.description === 'string' ? r.description : null,
    state: str(r.state),
    priority: str(r.priority),
    suiteId: str(r.suite_id),
    tags: selfTags,
    labels,
    code: typeof r.code === 'string' ? r.code : null,
  };
}

@Injectable()
export class FetchTestomatClient extends TestomatClient {
  async getProjectInfo(auth: TestomatAuth): Promise<TestomatProjectInfo> {
    const body = await this.get(
      auth,
      `/api/v2/${encodeURIComponent(auth.projectId)}/info`,
    );
    const data = unwrap((body as RawRecord).data ?? body);
    return {
      id: str(data.project_id) ?? str(data.id) ?? auth.projectId,
      title: str(data.title) ?? auth.projectId,
      framework: str(data.framework),
      language: str(data.language),
    };
  }

  async listSuites(auth: TestomatAuth): Promise<TestomatSuiteNode[]> {
    const body = await this.get(
      auth,
      `/api/v2/${encodeURIComponent(auth.projectId)}/suites`,
    );
    const data = (body as RawRecord).data;
    if (!Array.isArray(data)) return [];
    return data.map(mapSuiteNode).filter((s) => s.id !== '');
  }

  async listTestsForSuite(
    auth: TestomatAuth,
    suiteId: string,
  ): Promise<TestomatTestItem[]> {
    const out: TestomatTestItem[] = [];
    const safeSuiteId = suiteId.replace(/'/g, "\\'");
    const tql = `suite == '${safeSuiteId}'`;

    for (let page = 1; page <= MAX_TEST_PAGES; page++) {
      const body = await this.get(
        auth,
        `/api/v2/${encodeURIComponent(auth.projectId)}/tests`,
        {
          tql,
          per_page: String(TESTS_PER_PAGE),
          page: String(page),
        },
      );
      const record = body as RawRecord;
      const data = Array.isArray(record.data) ? record.data : [];
      for (const item of data) {
        const mapped = mapTestItem(item);
        if (mapped.id) out.push(mapped);
      }
      const meta = (
        record.meta && typeof record.meta === 'object' ? record.meta : {}
      ) as RawRecord;
      const hasMore =
        meta.has_more === true ||
        (typeof meta.total_pages === 'number' && page < meta.total_pages);
      if (!hasMore || data.length === 0) break;
    }

    return out;
  }

  private async get(
    auth: TestomatAuth,
    path: string,
    query: Record<string, string> = {},
  ): Promise<unknown> {
    const base = normalizeTestomatBaseUrl(auth.baseUrl);
    const url = new URL(`${base}${path}`);
    if (auth.branch) url.searchParams.set('branch', auth.branch);
    for (const [k, v] of Object.entries(query)) {
      url.searchParams.set(k, v);
    }

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${auth.apiToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Network request failed';
      throw TestManagementErrors.testomatApiError(message);
    }

    if (res.status === 401 || res.status === 403) {
      throw TestManagementErrors.testomatAuthFailed();
    }
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const json = (await res.json()) as RawRecord;
        detail =
          str(json.message) ?? str(json.error) ?? str(json.detail) ?? detail;
      } catch {
        // ignore non-JSON error body
      }
      throw TestManagementErrors.testomatApiError(detail);
    }

    try {
      return await res.json();
    } catch {
      throw TestManagementErrors.testomatApiError('Invalid JSON response');
    }
  }
}
