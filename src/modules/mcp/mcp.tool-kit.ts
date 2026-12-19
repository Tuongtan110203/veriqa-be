import { z } from 'zod';
import { AppException } from '../../common/app.exception';
import type { AuthenticatedApiToken } from '../api-tokens/services/api-tokens.service';
import type { Membership } from '../workspaces/roles';
import type { McpCommandOf, McpPermission, McpToolName } from './mcp.catalog';

/** Who is calling and what they may do — resolved once per HTTP request. */
export type McpContext = {
  token: AuthenticatedApiToken;
  membership: Membership;
  permission: McpPermission;
  disabledTools: string[];
  client: string;
};

/** What a command returns: the JSON for the assistant, and one line for the activity log. */
export type Outcome = { data: unknown; detail: string };

type AnyHandler = (args: any) => Promise<Outcome>;

/** A tool's arguments (besides `command`) and one handler per command. */
export type ToolDef = {
  name: McpToolName;
  shape: z.ZodRawShape;
  handlers: Record<string, AnyHandler>;
};

/** Typed tool definition: every command of the catalogue entry must have a handler. */
export const defineTool = <N extends McpToolName, S extends z.ZodRawShape>(
  name: N,
  shape: S,
  handlers: Record<
    McpCommandOf<N>,
    (args: z.infer<z.ZodObject<S>>) => Promise<Outcome>
  >,
): ToolDef => ({ name, shape, handlers });

/** Argument descriptions say which commands use them, as `(get|update) …`. */
export const d = (commands: string, text = '') =>
  `(${commands})${text ? ` ${text}` : ''}`;

export const projectArg = z
  .string()
  .min(1)
  .max(64)
  .describe('Project key (e.g. "PAY") or id, from `projects` list');

export const pageArgs = {
  page: z.number().int().min(1).max(100_000).optional().describe(d('list')),
  per_page: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe(d('list', 'Rows per page (default 20, max 100)')),
};

export const countArgs = <G extends readonly [string, ...string[]]>(
  groups: G,
) => ({
  count: z
    .boolean()
    .optional()
    .describe(
      d('list', 'Return only totals instead of rows; pair with group_by.'),
    ),
  group_by: z
    .enum(groups)
    .optional()
    .describe(d('list', 'With count=true: totals per value of this field.')),
});

/** `{ total, groups: { value: n } }` from grouped rows (null → "none"). */
export const groupCounts = (
  by: string,
  res: { total: number; rows: { key: string | null; n: number }[] },
) => ({
  total: res.total,
  group_by: by,
  groups: Object.fromEntries(
    [...res.rows].sort((a, b) => b.n - a.n).map((r) => [r.key ?? 'none', r.n]),
  ),
});

export const pageOut = <T>(
  items: T[],
  meta: Record<string, unknown> | undefined,
) => ({
  total: typeof meta?.total === 'number' ? meta.total : items.length,
  page: typeof meta?.page === 'number' ? meta.page : 1,
  per_page: typeof meta?.pageSize === 'number' ? meta.pageSize : items.length,
  items,
});

export const invalid = (message: string) =>
  new AppException(400, 'VALIDATION_FAILED', message);

/** A value the command cannot do without. */
export function need<T>(
  value: T | undefined | null,
  arg: string,
  command: string,
): T {
  if (value === undefined || value === null || value === '')
    throw invalid(`\`${arg}\` is required for command "${command}".`);
  return value;
}

/** "PAY-12", "#12", "RUN-12", "FA-12" or "12" → 12. */
export const codeNumber = (code: string) => {
  const n = Number(/(\d{1,9})$/.exec(code.trim())?.[1]);
  if (!n) throw invalid(`"${code}" does not end with a number.`);
  return n;
};

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Drops keys whose value is undefined, so DTO validation sees only what was given. */
export const defined = <T extends object>(o: T) =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;

export const clip = (s: string | null | undefined, n: number) =>
  s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null;
