import type { CreateTestCaseDto, StepDto } from './dto/test-cases.dto';
import type { TestomatTestItem } from './testomat-client';

type Priority = NonNullable<CreateTestCaseDto['priority']>;

export function mapTestomatPriority(raw: string | null | undefined): Priority {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'critical':
      return 'critical';
    case 'high':
    case 'important':
      return 'high';
    case 'low':
      return 'low';
    default:
      return 'medium';
  }
}

/** The title the test gets in Veriqa. */
export function cleanTitle(test: TestomatTestItem): string {
  const base = (test.cleanTitle ?? test.title ?? '')
    .replace(/\s+@[a-zA-Z0-9_-]+(?=\s|$)/g, '')
    .trim();
  if (base.length >= 3) return base.slice(0, 300);
  if (base.length > 0) return `${base} (imported)`.slice(0, 300);
  return 'Imported Testomat case';
}

function cleanTags(test: TestomatTestItem): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...test.tags, ...test.labels]) {
    const tag = raw
      .trim()
      .replace(/^[#@]+/, '')
      .slice(0, 40);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(tag);
      if (out.length >= 20) break;
    }
  }
  return out;
}

function parseListItems(block: string): string[] {
  const lines = block.split(/\r?\n/);
  const items: string[] = [];
  let current = '';

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const match = line.match(/^(?:\d+[.)]|[-*])\s+(.*)$/);
    if (match) {
      if (current) items.push(current.trim());
      current = match[1].trim();
    } else if (current) {
      current = `${current} ${line}`;
    } else {
      items.push(line);
    }
  }
  if (current) items.push(current.trim());
  return items.filter(Boolean);
}

export function parseTestomatDescription(
  description: string | null | undefined,
): {
  format: 'steps' | 'markdown';
  preconditions: string;
  body: string | null;
  steps: StepDto[];
} {
  const text = (description ?? '').trim();
  if (!text) {
    return { format: 'steps', preconditions: '', body: null, steps: [] };
  }

  const sections = new Map<string, string[]>();
  let currentHeading = '_preamble';
  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(/^#{1,4}\s+(.+?)\s*$/);
    if (heading) {
      currentHeading = heading[1].trim().toLowerCase();
      if (!sections.has(currentHeading)) sections.set(currentHeading, []);
      continue;
    }
    const bucket = sections.get(currentHeading) ?? [];
    bucket.push(line);
    sections.set(currentHeading, bucket);
  }

  const pick = (...names: string[]) =>
    names
      .map((n) => (sections.get(n) ?? []).join('\n').trim())
      .filter(Boolean)
      .join('\n\n');

  const preconditions = pick(
    'preconditions',
    'precondition',
    'objective',
  ).slice(0, 5000);
  const stepsBlock = pick('steps', 'test steps');
  const expectedBlock = pick('expected results', 'expected result', 'expected');

  const rawSteps = stepsBlock ? parseListItems(stepsBlock).slice(0, 100) : [];
  if (rawSteps.length > 0) {
    const expectedItems = expectedBlock ? parseListItems(expectedBlock) : [];
    const steps: StepDto[] = rawSteps.map((action, idx) => {
      let expected = '';
      if (expectedItems.length === rawSteps.length) {
        expected = expectedItems[idx];
      } else if (idx === rawSteps.length - 1 && expectedBlock) {
        expected = expectedBlock;
      }
      return {
        action: action.slice(0, 2000),
        expected: expected.slice(0, 2000),
      };
    });
    return { format: 'steps', preconditions, body: null, steps };
  }

  const fallbackBody = text.slice(0, 50_000);
  return {
    format: 'markdown',
    preconditions,
    body: fallbackBody || null,
    steps: [],
  };
}

export function toVeriqaTestCaseDto(
  test: TestomatTestItem,
  suiteId: string | null,
  status: 'draft' | 'active',
): CreateTestCaseDto {
  const parsed = parseTestomatDescription(test.description);
  return {
    title: cleanTitle(test),
    suiteId,
    priority: mapTestomatPriority(test.priority),
    type: 'functional',
    status,
    format: parsed.format,
    preconditions: parsed.preconditions,
    body: parsed.body,
    steps: parsed.steps,
    tags: cleanTags(test),
    automated: test.state === 'automated',
  };
}
