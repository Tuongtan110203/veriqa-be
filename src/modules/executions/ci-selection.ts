/** Picks tests of the connected repository for one CI run, as a pattern for Playwright's `--grep`. */
export interface SelectedTest {
  code: string;
  /** Testomat.io test id, when the case came from there. */
  testomatId: string | null;
  /** The title it had in Testomat.io; null for a case that did not come from there. */
  testomatTitle: string | null;
}

/** GitHub refuses a dispatch whose inputs are longer than 65,535 characters together. */
export const MAX_GREP = 60_000;

const TESTOMAT_ID = /^T?([0-9a-z]{8})$/i;
const TESTOMAT_TAG = /@T([0-9a-f]{8})\b/i;

const escapeRegex = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const anyOf = (parts: string[]) => `(?:${[...new Set(parts)].join('|')})`;

/** Titles as one alternation; those that begin with the same "Area - Page - " share it, which keeps it short. */
function titlesPattern(titles: string[]) {
  const byStart = new Map<string, string[]>();
  for (const title of new Set(titles)) {
    const dash = title.lastIndexOf(' - ');
    const cut = dash < 0 ? 0 : dash + 3;
    const start = title.slice(0, cut);
    byStart.set(start, [...(byStart.get(start) ?? []), title.slice(cut)]);
  }
  return anyOf(
    [...byStart].flatMap(([start, ends]) =>
      start
        ? [escapeRegex(start) + anyOf(ends.map(escapeRegex))]
        : ends.map(escapeRegex),
    ),
  );
}

/**
 * Playwright matches the pattern against "project file describe title @tags". A test is found by the tag results are
 * linked by (`@PAY12`), by its Testomat.io tag (`@Tb25fe401`), or, for tests Testomat.io knows by name only, by
 * its whole title: the title must be followed by a tag or the end, so "Log in" does not pick "Log in twice".
 */
export function grepFor(tests: SelectedTest[]): string {
  let grep = pattern(tests);
  for (const kept of KEPT) {
    if (grep.length <= MAX_GREP) break;
    grep = pattern(tests, kept);
  }
  return grep;
}

/** A thousand tests do not fit in a dispatch with their whole names: how much of a title stays, as much as fits. */
const KEPT = [80, 70, 60, 50, 40, 30];

/** Both ends of a title (the start has its number, "TC11: …") with the length of what is between them. */
function shortened(title: string, kept: number) {
  const half = kept / 2;
  return `${escapeRegex(title.slice(0, half))}.{${title.length - kept}}${escapeRegex(title.slice(-half))}`;
}

function pattern(tests: SelectedTest[], kept = Infinity): string {
  const tags: string[] = [];
  const whole: string[] = [];
  const short: string[] = [];
  for (const test of tests) {
    if (kept === Infinity || !test.testomatId)
      tags.push(escapeRegex(test.code));
    if (test.testomatId) {
      const id = TESTOMAT_ID.exec(test.testomatId)?.[1] ?? test.testomatId;
      tags.push(`T${escapeRegex(id)}`);
    }
    const title = test.testomatTitle;
    // ".{12}" takes room too
    if (title && title.length > kept + 6) short.push(shortened(title, kept));
    else if (title) whole.push(title);
  }
  return [
    `@${anyOf(tags)}\\b`,
    ...(whole.length ? [` ${titlesPattern(whole)}(?= @|$)`] : []),
    ...(short.length ? [` ${anyOf(short)}(?= @|$)`] : []),
  ].join('|');
}

/** One tag, with or without the @. A tag of Veriqa may have spaces, one in the code never does. */
export const ONE_TAG =
  /^@?[\p{L}\p{N}_](?:[\p{L}\p{N}_.:/ -]{0,58}[\p{L}\p{N}_.:/-])?$/u;

/** Every test with this tag in the code: "visual" finds @visual, not @visual-draft nor a title with the word. */
export const grepForTag = (tag: string) =>
  // Playwright reads the pattern without the unicode flag, so accented letters are a range
  `@${escapeRegex(tag)}(?![\\w\\u00c0-\\u1eff-])`;

/** The Testomat.io test a result belongs to, by the tag in its title. */
export const testomatIdIn = (title: string) =>
  TESTOMAT_TAG.exec(title)?.[1].toLowerCase() ?? null;

/** A test's title without its tags, as Testomat.io shows it. */
export const withoutTags = (title: string) =>
  title.replace(/\s+@[a-zA-Z0-9_-]+(?=\s|$)/g, '').trim();
