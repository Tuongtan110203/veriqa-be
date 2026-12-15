/** Which return addresses a client may register, and when a later one counts as the same. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
// these run script or read files instead of handing the code to an application
const DANGEROUS = new Set([
  'javascript:',
  'data:',
  'file:',
  'vbscript:',
  'blob:',
  'about:',
]);

const parse = (uri: string) => {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
};

export function allowedRedirect(uri: string): boolean {
  const u = parse(uri);
  if (!u || uri.length > 500 || u.hash || u.username || u.password)
    return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return LOOPBACK.has(u.hostname);
  // an application's own scheme (cursor://, vscode://)
  return !DANGEROUS.has(u.protocol);
}

/** Exact match; a loopback address may come back on another port (RFC 8252 §7.3). */
export function sameRedirect(registered: string, given: string): boolean {
  if (registered === given) return true;
  const a = parse(registered);
  const b = parse(given);
  if (!a || !b || a.protocol !== 'http:' || !LOOPBACK.has(a.hostname))
    return false;
  a.port = '';
  b.port = '';
  return a.href === b.href;
}
