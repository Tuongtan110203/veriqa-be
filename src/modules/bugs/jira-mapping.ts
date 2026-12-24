/**
 * Jira issue → Veriqa bug, pure functions (no I/O).
 * Jira Cloud writes rich text as ADF (Atlassian Document Format); a bug keeps plain text.
 */
import type { BugResolution, BugSeverity, BugStatus } from './dto/bugs.dto';

type AdfNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
};

const BLOCKS = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'panel',
  'rule',
  'mediaSingle',
  'mediaGroup',
  'table',
  'tableRow',
]);

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** ADF (or a plain string from Jira Server) → readable text with line breaks and "- " list items. */
export function adfToText(doc: unknown): string {
  if (doc == null) return '';
  if (typeof doc === 'string') return doc.trim();
  const out: string[] = [];
  const walk = (n: AdfNode, listDepth: number, ordered: number | null) => {
    switch (n.type) {
      case 'text':
        out.push(n.text ?? '');
        return;
      case 'hardBreak':
        out.push('\n');
        return;
      case 'mention':
      case 'emoji':
        out.push(str(n.attrs?.text) || str(n.attrs?.shortName));
        return;
      case 'inlineCard':
        out.push(str(n.attrs?.url));
        return;
      case 'bulletList':
      case 'orderedList': {
        let i = 1;
        for (const item of n.content ?? []) {
          out.push(
            `${'  '.repeat(listDepth)}${n.type === 'orderedList' ? `${i++}. ` : '- '}`,
          );
          walk(item, listDepth + 1, n.type === 'orderedList' ? i : null);
        }
        return;
      }
      case 'listItem':
        for (const c of n.content ?? []) walk(c, listDepth, ordered);
        return;
      case 'tableCell':
      case 'tableHeader':
        for (const c of n.content ?? []) walk(c, listDepth, ordered);
        out.push(' | ');
        return;
    }
    for (const c of n.content ?? []) walk(c, listDepth, ordered);
    if (n.type && BLOCKS.has(n.type)) out.push('\n');
  };
  walk(doc, 0, null);
  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SECTION =
  /^\s*(?:#+\s*)?\**\s*(steps to reproduce|steps|repro(?:duction)? steps|expected(?: result)?|actual(?: result)?|notes)\s*\**\s*:?\s*\**\s*$/i;

/**
 * Splits a description written with "Steps to reproduce / Expected / Actual" headings (what Veriqa writes when it
 * pushes a bug, and what many teams use) into the bug's own fields. Anything else stays the description.
 */
export function splitSections(text: string) {
  const parts = {
    description: [] as string[],
    steps: [] as string[],
    expected: [] as string[],
    actual: [] as string[],
  };
  let into: keyof typeof parts = 'description';
  for (const line of text.split('\n')) {
    const m = SECTION.exec(line);
    if (m) {
      const h = m[1].toLowerCase();
      into = h.startsWith('expected')
        ? 'expected'
        : h.startsWith('actual')
          ? 'actual'
          : h === 'notes'
            ? 'description'
            : 'steps';
      continue;
    }
    parts[into].push(line);
  }
  const clean = (l: string[]) =>
    l
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  return {
    description: clean(parts.description),
    stepsToReproduce: clean(parts.steps),
    expectedResult: clean(parts.expected),
    actualResult: clean(parts.actual),
  };
}

/** Jira's default priorities; a custom name falls back to medium. */
export function priorityOf(name: string | null | undefined): BugSeverity {
  const p = (name ?? '').toLowerCase();
  if (/highest|blocker|critical|urgent|p0/.test(p)) return 'critical';
  if (/high|major|p1/.test(p)) return 'high';
  if (/low|minor|trivial|p3|p4/.test(p)) return 'low';
  return 'medium';
}

/**
 * Jira status category (new / indeterminate / done) and resolution → Veriqa status + resolution.
 * Done in Jira means fixed and closed; "Won't do", "Duplicate", "Cannot reproduce" mean rejected.
 */
export function statusOf(
  category: string | null | undefined,
  resolution: string | null | undefined,
): { status: BugStatus; resolution: BugResolution | null } {
  if (category === 'indeterminate')
    return { status: 'in_progress', resolution: null };
  if (category !== 'done') return { status: 'open', resolution: null };
  const r = (resolution ?? '').toLowerCase();
  if (/duplicate/.test(r))
    return { status: 'rejected', resolution: 'duplicate' };
  if (/cannot reproduce|can't reproduce|not reproducible/.test(r))
    return { status: 'rejected', resolution: 'cannot_reproduce' };
  if (/won'?t|not do|declined|rejected|invalid/.test(r))
    return { status: 'rejected', resolution: 'wont_fix' };
  if (/not a bug|works as (designed|intended)/.test(r))
    return { status: 'rejected', resolution: 'not_a_bug' };
  return { status: 'closed', resolution: 'fixed' };
}

/** "[BUG-12] Title" is how Veriqa names the issues it pushes; the prefix is not part of the title. */
export const titleOf = (summary: string) =>
  summary
    .replace(/^\s*\[BUG-\d+\]\s*/i, '')
    .trim()
    .slice(0, 300) || 'Untitled';
