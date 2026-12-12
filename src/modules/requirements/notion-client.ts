import { Injectable } from '@nestjs/common';
import { RequirementErrors } from './requirements.errors';
import { MAX_TEXT_CHARS } from './services/document-text.service';

export type NotionBotInfo = {
  botId: string;
  workspaceId: string;
  workspaceName: string;
  workspaceIcon: string | null;
};

export type NotionOAuthExchange = NotionBotInfo & {
  accessToken: string;
};

export type NotionSearchPage = {
  id: string;
  title: string;
  path: string;
  kind: 'page' | 'row';
  status: string | null;
  url: string;
  lastEditedTime: string;
};

export type NotionPageContent = {
  id: string;
  title: string;
  path: string;
  url: string;
  lastEditedTime: string;
  markdown: string;
};

export abstract class NotionClient {
  abstract getSelf(token: string): Promise<NotionBotInfo>;

  abstract exchangeOAuthCode(
    code: string,
    clientId: string,
    clientSecret: string,
    redirectUri: string,
  ): Promise<NotionOAuthExchange>;

  abstract searchPages(
    token: string,
    query?: string,
  ): Promise<NotionSearchPage[]>;

  abstract getPageWithMarkdown(
    token: string,
    pageIdOrUrl: string,
  ): Promise<NotionPageContent>;
}

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

/** Extracts a hyphenated Notion UUID from either a raw ID or a notion.so URL. */
export function normalizeNotionId(input: string): string | null {
  const clean = input.trim();
  const hyphenated =
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(
      clean,
    );
  if (hyphenated) return hyphenated[1].toLowerCase();
  const hex32 = /([0-9a-f]{32})/i.exec(clean);
  if (!hex32) return null;
  const h = hex32[1].toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

type RichTextItem = { plain_text?: string };
type NotionParent =
  | { type: 'workspace' }
  | { type: 'page_id'; page_id: string }
  | { type: 'database_id'; database_id: string }
  | { type: 'block_id'; block_id: string };

type RawNotionPage = {
  id: string;
  url?: string;
  last_edited_time?: string;
  parent?: NotionParent;
  properties?: Record<
    string,
    {
      type?: string;
      title?: RichTextItem[];
      status?: { name?: string } | null;
      select?: { name?: string } | null;
    }
  >;
};

type RawNotionBlock = {
  id: string;
  type: string;
  has_children?: boolean;
  [key: string]: unknown;
};

const joinRichText = (items?: RichTextItem[]) =>
  (items ?? []).map((t) => t.plain_text ?? '').join('');

function extractPageTitle(page: RawNotionPage): string {
  for (const prop of Object.values(page.properties ?? {})) {
    if (prop?.type === 'title') {
      const txt = joinRichText(prop.title).trim();
      if (txt) return txt.slice(0, 200);
    }
  }
  return 'Untitled Notion page';
}

function extractPageStatus(page: RawNotionPage): string | null {
  for (const [key, prop] of Object.entries(page.properties ?? {})) {
    if (prop?.type === 'status' && prop.status?.name) return prop.status.name;
    if (
      key.toLowerCase() === 'status' &&
      prop?.type === 'select' &&
      prop.select?.name
    )
      return prop.select.name;
  }
  return null;
}

@Injectable()
export class FetchNotionClient extends NotionClient {
  async getSelf(token: string): Promise<NotionBotInfo> {
    const res = await this.request<{
      id?: string;
      name?: string;
      bot?: {
        owner?: { type?: string };
        workspace_name?: string;
      };
    }>('/users/me', token);
    const botId = res.id ?? 'notion-bot';
    const workspaceName =
      res.bot?.workspace_name?.trim() || res.name?.trim() || 'Notion Workspace';
    return {
      botId,
      workspaceId: botId,
      workspaceName,
      workspaceIcon: null,
    };
  }

  async exchangeOAuthCode(
    code: string,
    clientId: string,
    clientSecret: string,
    redirectUri: string,
  ): Promise<NotionOAuthExchange> {
    const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString(
      'base64',
    );
    const r = await fetch(`${NOTION_API}/oauth/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/json',
        'Notion-Version': NOTION_VERSION,
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }),
    });
    const body = (await r.json().catch(() => ({}))) as {
      access_token?: string;
      workspace_id?: string;
      workspace_name?: string;
      workspace_icon?: string | null;
      bot_id?: string;
      error?: string;
      error_description?: string;
    };
    if (!r.ok || !body.access_token) {
      throw RequirementErrors.notionApiError(
        body.error_description ?? body.error ?? 'Notion OAuth exchange failed.',
      );
    }
    return {
      accessToken: body.access_token,
      botId: body.bot_id ?? body.workspace_id ?? 'notion-bot',
      workspaceId: body.workspace_id ?? body.bot_id ?? 'notion-ws',
      workspaceName: body.workspace_name ?? 'Notion Workspace',
      workspaceIcon: body.workspace_icon ?? null,
    };
  }

  async searchPages(
    token: string,
    query?: string,
  ): Promise<NotionSearchPage[]> {
    const data = await this.request<{ results?: RawNotionPage[] }>(
      '/search',
      token,
      {
        method: 'POST',
        body: JSON.stringify({
          ...(query?.trim() ? { query: query.trim() } : {}),
          filter: { property: 'object', value: 'page' },
          sort: { direction: 'descending', timestamp: 'last_edited_time' },
          page_size: 40,
        }),
      },
    );
    const results = data.results ?? [];
    const dbNames = await this.resolveDatabaseNames(token, results);

    return results.map((p) => {
      const isRow = p.parent?.type === 'database_id';
      const path =
        p.parent?.type === 'database_id'
          ? (dbNames.get(p.parent.database_id) ?? 'Notion Database')
          : p.parent?.type === 'page_id'
            ? 'Workspace / Subpage'
            : 'Workspace';
      return {
        id: p.id,
        title: extractPageTitle(p),
        path,
        kind: isRow ? 'row' : 'page',
        status: extractPageStatus(p),
        url: p.url ?? `https://www.notion.so/${p.id.replace(/-/g, '')}`,
        lastEditedTime: p.last_edited_time ?? new Date().toISOString(),
      };
    });
  }

  async getPageWithMarkdown(
    token: string,
    pageIdOrUrl: string,
  ): Promise<NotionPageContent> {
    const id = normalizeNotionId(pageIdOrUrl);
    if (!id) throw RequirementErrors.notionPageNotFound();

    const page = await this.request<RawNotionPage>(`/pages/${id}`, token);
    const title = extractPageTitle(page);
    let path = 'Workspace';
    if (page.parent?.type === 'database_id') {
      const dbNames = await this.resolveDatabaseNames(token, [page]);
      path = dbNames.get(page.parent.database_id) ?? 'Notion Database';
    } else if (page.parent?.type === 'page_id') {
      path = 'Workspace / Subpage';
    }

    const lines: string[] = [`# ${title}`];
    await this.collectBlocksMarkdown(token, id, 0, lines);

    const markdown = lines
      .join('\n')
      .replace(/\r\n?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, MAX_TEXT_CHARS);

    return {
      id: page.id,
      title,
      path,
      url: page.url ?? `https://www.notion.so/${page.id.replace(/-/g, '')}`,
      lastEditedTime: page.last_edited_time ?? new Date().toISOString(),
      markdown,
    };
  }

  private async resolveDatabaseNames(
    token: string,
    pages: RawNotionPage[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const dbIds = Array.from(
      new Set(
        pages
          .map((p) =>
            p.parent?.type === 'database_id' ? p.parent.database_id : null,
          )
          .filter((x): x is string => Boolean(x)),
      ),
    ).slice(0, 10);

    await Promise.all(
      dbIds.map(async (dbId) => {
        try {
          const db = await this.request<{ title?: RichTextItem[] }>(
            `/databases/${dbId}`,
            token,
          );
          const name = joinRichText(db.title).trim();
          if (name) map.set(dbId, name);
        } catch {
          // Non-fatal: parent database might not be explicitly shared
        }
      }),
    );
    return map;
  }

  private async collectBlocksMarkdown(
    token: string,
    blockId: string,
    depth: number,
    out: string[],
  ): Promise<void> {
    if (depth > 3 || out.join('\n').length >= MAX_TEXT_CHARS) return;

    let cursor: string | undefined;
    let guard = 0;
    do {
      const qs = cursor
        ? `?page_size=100&start_cursor=${encodeURIComponent(cursor)}`
        : '?page_size=100';
      const res = await this.request<{
        results?: RawNotionBlock[];
        has_more?: boolean;
        next_cursor?: string | null;
      }>(`/blocks/${blockId}/children${qs}`, token);

      for (const b of res.results ?? []) {
        const line = this.blockToMarkdown(b, depth);
        if (line) out.push(line);
        if (b.has_children && depth < 3) {
          await this.collectBlocksMarkdown(token, b.id, depth + 1, out);
        }
        if (out.join('\n').length >= MAX_TEXT_CHARS) return;
      }

      cursor = res.has_more && res.next_cursor ? res.next_cursor : undefined;
      guard++;
    } while (cursor && guard < 10);
  }

  private blockToMarkdown(block: RawNotionBlock, depth: number): string {
    const indent = '  '.repeat(depth);
    const data = (block[block.type] ?? {}) as {
      rich_text?: RichTextItem[];
      checked?: boolean;
      language?: string;
      cells?: RichTextItem[][];
    };
    const text = joinRichText(data.rich_text).trim();

    switch (block.type) {
      case 'heading_1':
        return text ? `\n# ${text}` : '';
      case 'heading_2':
        return text ? `\n## ${text}` : '';
      case 'heading_3':
        return text ? `\n### ${text}` : '';
      case 'paragraph':
        return text ? `${indent}${text}` : '';
      case 'bulleted_list_item':
        return text ? `${indent}- ${text}` : '';
      case 'numbered_list_item':
        return text ? `${indent}1. ${text}` : '';
      case 'to_do':
        return text ? `${indent}- [${data.checked ? 'x' : ' '}] ${text}` : '';
      case 'toggle':
        return text ? `${indent}- ${text}` : '';
      case 'quote':
      case 'callout':
        return text ? `${indent}> ${text}` : '';
      case 'code':
        return text ? `\n\`\`\`${data.language ?? ''}\n${text}\n\`\`\`\n` : '';
      case 'divider':
        return '\n---\n';
      case 'table_row': {
        const cells = (data.cells ?? []).map((c) =>
          joinRichText(c).replace(/\|/g, '\\|').trim(),
        );
        return cells.length ? `| ${cells.join(' | ')} |` : '';
      }
      default:
        return text ? `${indent}${text}` : '';
    }
  }

  private async request<T>(
    path: string,
    token: string,
    init?: RequestInit,
  ): Promise<T> {
    let r: Response;
    try {
      r = await fetch(`${NOTION_API}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': NOTION_VERSION,
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
      });
    } catch {
      throw RequirementErrors.notionApiError('Could not reach Notion API.');
    }

    if (r.status === 404) {
      throw RequirementErrors.notionPageNotFound();
    }
    if (!r.ok) {
      const err = (await r.json().catch(() => ({}))) as { message?: string };
      throw RequirementErrors.notionApiError(
        err.message ?? `Notion API returned ${r.status}.`,
      );
    }
    return (await r.json()) as T;
  }
}
