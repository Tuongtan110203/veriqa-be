/**
 * How a request becomes a line of the activity log. Pure: no Nest, no database.
 *
 *   POST   /workspaces/:workspaceId/projects            → projects.create
 *   PATCH  /projects/:projectId/test-cases/:caseId      → test-cases.update   (entity: caseId)
 *   DELETE /projects/:projectId/bugs/:bugId             → bugs.delete
 *   POST   /projects/:projectId/pull-requests/:id/run   → pull-requests.run   (entity: id)
 *   PUT    /workspaces/:workspaceId/members/:userId     → members.update
 */

/** Last segments that name what is done to the thing before them, not a new collection. */
const VERBS = new Set([
  'bulk-delete',
  'bulk-restore',
  'approve-new',
  'delete-unsuited',
  'dismiss',
  'apply',
  'push-issue',
  'reindex',
  'review',
  'preview',
  'setup-workflow',
  'trial',
  'checkout',
  'check',
  'chat',
  'pull-request',

  'accept',
  'accept-all',
  'analyze',
  'analyze-failures',
  'approve',
  'archive',
  'assign',
  'cancel',
  'comment',
  'complete',
  'confirm',
  'connect',
  'disconnect',
  'duplicate',
  'enable',
  'disable',
  'end',
  'export',
  'finish',
  'generate',
  'import',
  'import-notion',
  'invite',
  'join',
  'leave',
  'link',
  'lock',
  'logout',
  'login',
  'move',
  'open',
  'permanent',
  'promote',
  'quarantine',
  'read',
  'recompute',
  'refine',
  'register',
  'reject',
  'reopen',
  'rerun',
  'resend',
  'reset',
  'reset-password',
  'resolve',
  'restore',
  'revoke',
  'rotate',
  'run',
  'scan',
  'send',
  'share',
  'start',
  'status',
  'stop',
  'star',
  'sync',
  'sync-notion',
  'test',
  'transfer',
  'trigger',
  'unlink',
  'unlock',
  'upload',
  'verify',
  'verify-email',
  'forgot-password',
  'change-password',
  'bulk',
  'reorder',
  'mark',
]);
const METHOD_VERB: Record<string, string> = {
  POST: 'create',
  PUT: 'update',
  PATCH: 'update',
  DELETE: 'delete',
};

export type Described = {
  action: string;
  /** the kind of thing acted on: "test-cases", "projects", "auth"… */
  entityType: string;
  /** the route parameter naming it, when the route has one */
  entityParam: string | null;
};

export function describe(method: string, route: string): Described {
  const parts = route.split('/').filter(Boolean);
  const isParam = (s: string | undefined) => !!s && s.startsWith(':');
  const last = parts[parts.length - 1];
  const verb = METHOD_VERB[method] ?? method.toLowerCase();

  // …/things/:id → things.update / things.delete
  if (isParam(last)) {
    const noun = [...parts].reverse().find((p) => !isParam(p)) ?? 'unknown';
    return {
      action: `${noun}.${verb}`,
      entityType: noun,
      entityParam: last.slice(1),
    };
  }
  // …/things/:id/complete → things.complete ; /auth/login → auth.login
  if (VERBS.has(last) && parts.length >= 2) {
    const before = parts[parts.length - 2];
    if (isParam(before)) {
      const noun =
        [...parts.slice(0, -2)].reverse().find((p) => !isParam(p)) ?? 'unknown';
      return {
        action: `${noun}.${last}`,
        entityType: noun,
        entityParam: before.slice(1),
      };
    }
    return {
      action: `${before}.${last}`,
      entityType: before,
      entityParam: null,
    };
  }
  // …/things → things.create ; …/things/:id/members (a sub-collection) → members.create
  const prev = parts[parts.length - 2];
  return {
    action: `${last}.${verb}`,
    entityType: last ?? 'unknown',
    entityParam: isParam(prev) ? prev.slice(1) : null,
  };
}

const SECRET =
  /pass|token|secret|apikey|api_key|otp|credential|private|webhookurl|authorization|cookie|^code$/i;
const MAX_STRING = 300;
const MAX_ITEMS = 20;
const MAX_DEPTH = 3;

/** What was sent, safe to keep: secrets replaced, long text cut, big lists shortened. */
export function sanitize(value: unknown, depth = 0, key = ''): unknown {
  if (key && SECRET.test(key))
    return value === undefined || value === null || value === ''
      ? value
      : '•••';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string')
    return value.length > MAX_STRING
      ? `${value.slice(0, MAX_STRING)}… (${value.length} chars)`
      : value;
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH)
    return Array.isArray(value) ? `[${value.length} items]` : '{…}';
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((v) => sanitize(v, depth + 1));
    return value.length > MAX_ITEMS
      ? [...items, `… ${value.length - MAX_ITEMS} more`]
      : items;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>))
    out[k] = sanitize(v, depth + 1, k);
  return out;
}

/** A readable name for the thing, from what the route returned (created/updated objects carry one). */
export function labelOf(result: unknown, body: unknown): string | null {
  const pick = (o: unknown) => {
    if (!o || typeof o !== 'object') return null;
    const r = o as Record<string, unknown>;
    const name = r.title ?? r.name ?? r.email ?? r.code ?? r.key ?? r.slug;
    const code =
      typeof r.code === 'string' && r.code !== name ? `${r.code} ` : '';
    return typeof name === 'string' && name
      ? `${code}${name}`.slice(0, 200)
      : null;
  };
  return pick(result) ?? pick(body);
}
