/** Pure helpers for Playwright locator failures: read the error, check a candidate, edit the source. No I/O. */

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
const MAX_LOCATOR = 300;

export const stripAnsi = (s: string) => s.replace(ANSI, '');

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
  const timedOut = /Timeout \d+ms exceeded/.test(text);
  const strict = /strict mode violation/.test(text);
  if (!timedOut && !strict) return null;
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

/**
 * Replaces the broken locator with the new one in the occurrence nearest to `line` (1-based).
 * Null when the broken text is not in the file.
 */
export function swapLocator(
  source: string,
  broken: string,
  replacement: string,
  line: number | null,
): { content: string; line: number } | null {
  const at: number[] = [];
  for (
    let i = source.indexOf(broken);
    i !== -1;
    i = source.indexOf(broken, i + 1)
  )
    at.push(i);
  if (!at.length) return null;
  const lineOf = (index: number) => source.slice(0, index).split('\n').length;
  const target = line ?? lineOf(at[0]);
  const best = at.reduce((a, b) =>
    Math.abs(lineOf(b) - target) < Math.abs(lineOf(a) - target) ? b : a,
  );
  return {
    content:
      source.slice(0, best) + replacement + source.slice(best + broken.length),
    line: lineOf(best),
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
