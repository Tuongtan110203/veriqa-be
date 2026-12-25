/** Pure helpers for Playwright locator failures: read the error, check a candidate, edit the source. No I/O. */

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
const MAX_LOCATOR = 300;

export const stripAnsi = (s: string) => s.replace(ANSI, '');

/** Where GitHub's machines check a repository out (Linux, macOS, in a container, Windows). */
const CHECKOUT =
  /^(?:\/(?:home|Users)\/runner\/work|\/__w|[A-Za-z]:\/a)\/[^/]+\/[^/]+\//;

/** Playwright reports the whole path on the CI machine; the repository only knows the part after the checkout. */
export const repoPath = (reported: string) =>
  reported.replace(/\\/g, '/').replace(CHECKOUT, '');

/** The test ran out of time as a whole: the error does not say on what, the step it was in does. */
export const ranOutOfTime = (message: string | null) =>
  /^\s*Test timeout of \d+ms exceeded/.test(stripAnsi(message ?? ''));

/** Is this error "the element was not found / not unique" rather than a failed assertion on a found element? */
export function brokenLocator(message: string | null): string | null {
  if (!message) return null;
  const text = stripAnsi(message);
  // an assertion on a found element does not name a missing one
  const waiting = /waiting for\s+((?:getBy\w+|locator|frameLocator)\(.+)/.exec(
    text,
  );
  const named = /Locator:\s*((?:getBy\w+|locator|frameLocator)\(.+)/.exec(text);
  const found = (waiting ?? named)?.[1];
  if (!found) return null;
  const strict = /strict mode violation/.test(text);
  const missing =
    /timeout (?:of )?\d+ms exceeded|element\(s\) not found/i.test(text) &&
    // found, but disabled or covered: that is not the locator's fault and may be a real bug
    !/locator resolved to/.test(text);
  if (!missing && !strict) return null;
  const line = found
    .split('\n')[0]
    .trim()
    .replace(/^page\./, '');
  return line.length > 0 && line.length <= MAX_LOCATOR ? line : null;
}

/** The line of the failing statement inside the test file, from the first stack frame that names it. */
export function failingLine(
  stack: string | null,
  filePath: string,
): number | null {
  if (!stack) return null;
  const name = filePath.split('/').pop() ?? filePath;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`${escaped}:(\\d+):\\d+`).exec(stripAnsi(stack));
  return m ? Number(m[1]) : null;
}

/** A locator expression Veriqa may write into someone's repository: one call chain, no statements. */
export function safeLocator(raw: string): string | null {
  const text = raw
    .trim()
    .replace(/^(?:this\.)?page\./, '')
    .replace(/;$/, '');
  if (!/^(getBy\w+|locator)\(/.test(text)) return null;
  if (text.length > MAX_LOCATOR || /[\n\r`]|=>|\$\{|;/.test(text)) return null;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth < 0) return null;
  }
  return depth === 0 && !quote ? text : null;
}

export type SnapshotCheck = 'found' | 'missing' | 'unknown';

const strings = (args: string) =>
  [...args.matchAll(/(['"])((?:\\.|(?!\1).)*)\1/g)].map((m) =>
    m[2].replace(/\\(.)/g, '$1'),
  );

/** The text of Playwright's ARIA snapshot a candidate asks for, lower-cased; null when it cannot be told. */
function needleOf(locator: string): string | null {
  const role = /^getByRole\(\s*(['"])(\w+)\1(?:\s*,\s*\{([^}]*)\})?/.exec(
    locator,
  );
  if (role) {
    const name = /name:\s*(['"])((?:\\.|(?!\1).)*)\1/.exec(role[3] ?? '');
    return (name ? `${role[2]} "${name[2]}` : `- ${role[2]}`).toLowerCase();
  }
  const text = /^getBy(Text|Label|Placeholder|AltText|Title)\((.*)\)$/.exec(
    locator,
  );
  return text ? strings(text[2])[0]?.toLowerCase() || null : null;
}

/** Does the page snapshot (Playwright's ARIA text) contain what the candidate asks for? */
export function checkAgainst(
  locator: string,
  snapshot: string | null,
): SnapshotCheck {
  const needle = needleOf(locator);
  if (!snapshot || !needle) return 'unknown';
  return snapshot.toLowerCase().includes(needle) ? 'found' : 'missing';
}

/** Where in the snapshot the candidate's element is: 1-based line numbers. */
export function matchingLines(locator: string, snapshot: string): number[] {
  const needle = needleOf(locator);
  if (!needle) return [];
  return snapshot
    .split('\n')
    .flatMap((line, i) => (line.toLowerCase().includes(needle) ? [i + 1] : []));
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/**
 * Finds a locator the way people write it: Playwright prints it with single quotes and its own spacing, the
 * file may have double quotes, line breaks and a trailing comma. The first group is the first quote.
 */
function asWritten(locator: string): RegExp {
  let quotes = 0;
  const parts = [
    ...locator.matchAll(/(['"])((?:\\.|(?!\1).)*)\1|[\w$]+|[^\s\w$]/g),
  ].map(([part, quote, inner]) => {
    if (quote) {
      const text = [...inner.replace(/\\(['"`])/g, '$1')]
        // a quote may need a backslash in one style and not in the other
        .map((ch) => (/['"`]/.test(ch) ? `\\\\?${ch}` : literal(ch)))
        .join('');
      return `(['"\`])${text}\\${++quotes}`;
    }
    return /[)}\]]/.test(part) ? `,?\\s*${literal(part)}` : literal(part);
  });
  return new RegExp(`(?<![\\w$])${parts.join('\\s*')}`, 'g');
}

/**
 * Replaces the broken locator with the new one in the occurrence nearest to `line` (1-based), keeping the
 * file's quotes. Null when the broken locator is not in the file.
 */
export function swapLocator(
  source: string,
  broken: string,
  replacement: string,
  line: number | null,
): { content: string; line: number; from: string; to: string } | null {
  const lineOf = (index: number) => source.slice(0, index).split('\n').length;
  let all = [...source.matchAll(asWritten(broken))];
  if (!all.length)
    all = [
      ...source.matchAll(new RegExp(`(?<![\\w$])${literal(broken)}`, 'g')),
    ];
  if (!all.length) return null;
  const target = line ?? lineOf(all[0].index);
  const best = all.reduce((a, b) =>
    Math.abs(lineOf(b.index) - target) < Math.abs(lineOf(a.index) - target)
      ? b
      : a,
  );
  const from = best[0];
  const to =
    best[1] === '"'
      ? replacement.replace(/'((?:[^'"\\])*)'/g, '"$1"')
      : replacement;
  return {
    content:
      source.slice(0, best.index) + to + source.slice(best.index + from.length),
    line: lineOf(best.index),
    from,
    to,
  };
}

/** A few lines around the failing statement, numbered, for the AI and the reviewer. */
export function excerpt(source: string, line: number | null, radius = 20) {
  const lines = source.split('\n');
  const centre = line ?? 1;
  const from = Math.max(0, centre - 1 - radius);
  const to = Math.min(lines.length, centre + radius);
  return lines
    .slice(from, to)
    .map((l, i) => `${from + i + 1}: ${l}`)
    .join('\n');
}
