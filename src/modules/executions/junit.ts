import { SaxesParser } from 'saxes';
import { repoPath } from '../healing/locator';

/**
 * Reads JUnit XML, the format most test tools can write (Cypress, Selenium/TestNG, JUnit, Jest, pytest, PHPUnit,
 * Newman, Go, .NET…). There is no standard behind it, so this takes what the tools really send. No I/O.
 */

export type JunitTest = {
  title: string;
  status: 'passed' | 'failed' | 'skipped' | 'flaky';
  suiteName?: string;
  filePath?: string;
  line?: number;
  browser?: string;
  caseCode?: string;
  durationMs: number;
  retries: number;
  errorMessage?: string;
  stackTrace?: string;
  stdout?: string;
};

export type JunitReport = {
  /** the name the tool gave the whole report, if it says anything */
  name: string | null;
  durationMs: number;
  tests: JunitTest[];
};

/** Not JUnit XML, or broken XML; the message says where. */
export class JunitError extends Error {}

type Attributes = Record<string, string>;
type Suite = { name: string; file: string; browser: string; seconds: number };
/** `<failure>` and its relatives. The rerun and flaky ones are written by Maven Surefire. */
type Problem = { tag: string; message: string; type: string; text: string };
type OpenTest = {
  at: Attributes;
  problems: Problem[];
  output: string;
  properties: Map<string, string>;
};

const LIMITS = {
  title: 500,
  suite: 200,
  path: 500,
  message: 10_000,
  stack: 50_000,
  output: 20_000,
};
const FAILURES = new Set(['failure', 'error']);
const RERUNS = new Set(['rerunFailure', 'rerunError']);
const FLAKES = new Set(['flakyFailure', 'flakyError']);
/** Names tools put on a suite that say nothing about the test. */
const EMPTY_NAMES =
  /^(?:pytest|root suite|mocha tests|jest tests|junit|tests?|undefined|default)?$/i;
const BROWSER =
  /^(?:chromium|chrome|firefox|webkit|safari|edge|msedge|mobile .+|desktop .+)$/i;
/** Playwright and PHPUnit name a suite after its file. */
const FILE_NAME =
  /^[^\s:*?"<>|]+\.(?:[cm]?[jt]sx?|py|java|kt|rb|php|cs|go|feature|robot)$/i;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
/** Not allowed in XML 1.0; some tools write them anyway (colours, terminal output). */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

const clean = (s: string) => s.replace(ANSI, '').replace(CONTROL, '').trim();

/** "1,234.5" (Surefire in some locales) → 1234.5 */
const seconds = (raw: string | undefined) => {
  const n = Number((raw ?? '').replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** The text of the file, in the encoding it says it has. */
function decode(file: Buffer): string {
  const bom =
    file[0] === 0xff && file[1] === 0xfe
      ? 'utf-16le'
      : file[0] === 0xfe && file[1] === 0xff
        ? 'utf-16be'
        : null;
  const declared =
    /^\s*(?:\u00ef\u00bb\u00bf)?<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(
      file.subarray(0, 200).toString('latin1'),
    )?.[1];
  // a declared UTF-16 without its byte order mark would not have been readable up to here
  const encoding =
    bom ?? (declared && !/^utf-?16/i.test(declared) ? declared : 'utf-8');
  try {
    return new TextDecoder(encoding).decode(file);
  } catch {
    return new TextDecoder().decode(file);
  }
}

/** `PAY-12`, `@PAY-12`, `[PAY12]`, `test_PAY_12_login`: the key in capitals, as Veriqa shows it. */
export function caseCodeIn(text: string, projectKey: string): string | null {
  const key = projectKey.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!key) return null;
  const m = new RegExp(
    `(?<![A-Za-z0-9])${key}[-_]?(\\d{1,9})(?![A-Za-z0-9])`,
  ).exec(text);
  return m ? `${key}${Number(m[1])}` : null;
}

export function parseJunit(file: Buffer, projectKey: string): JunitReport {
  // control characters go first: one coloured log line must not cost the whole report
  const xml = decode(file).replace(ANSI, '').replace(CONTROL, '');
  const parser = new SaxesParser();
  const suites: Suite[] = [];
  const tests: JunitTest[] = [];
  let root: { name: string; seconds: number } | undefined;
  let topSeconds = 0;
  let test: OpenTest | undefined;
  /** the child of the test case being read, and how deep inside it we are */
  let child: Problem | undefined;
  let depth = 0;
  let property: string | null = null;
  let broken: string | undefined;

  parser.on('error', (e) => {
    // an entity nobody declared (&nbsp;) is only text; anything else means the rest cannot be trusted
    if (!/undefined entity/.test(e.message)) broken ??= e.message;
  });
  parser.on('opentag', (tag) => {
    const at = tag.attributes;
    if (child) {
      depth++;
      return;
    }
    if (test) {
      if (tag.name === 'property') {
        property = at.name ?? '';
        if (at.value !== undefined) test.properties.set(property, at.value);
      } else if (tag.name !== 'properties')
        child = {
          tag: tag.name,
          message: at.message ?? '',
          type: at.type ?? '',
          text: '',
        };
      return;
    }
    if (tag.name === 'testsuites')
      root ??= { name: at.name ?? '', seconds: seconds(at.time) };
    else if (tag.name === 'testsuite') {
      const parent = suites.at(-1);
      if (!parent) topSeconds += seconds(at.time);
      suites.push({
        name: at.name ?? '',
        file: at.file || at.filepath || parent?.file || '',
        browser: BROWSER.test(at.hostname ?? '')
          ? at.hostname
          : (parent?.browser ?? ''),
        seconds: seconds(at.time),
      });
      root ??= { name: '', seconds: 0 };
    } else if (tag.name === 'testcase')
      test = { at, problems: [], output: '', properties: new Map() };
  });
  const text = (s: string) => {
    if (child) {
      if (child.text.length < LIMITS.stack) child.text += s;
    } else if (test && property !== null && s.trim())
      test.properties.set(property, (test.properties.get(property) ?? '') + s);
  };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('closetag', (tag) => {
    if (child) {
      if (depth > 0) {
        depth--;
        return;
      }
      if (/^system-(?:out|err)$/.test(child.tag))
        test!.output += `${child.text.trim()}\n`;
      else test!.problems.push(child);
      child = undefined;
    } else if (tag.name === 'property') property = null;
    else if (tag.name === 'testcase' && test) {
      tests.push(toTest(test, suites.at(-1), projectKey));
      test = undefined;
    } else if (tag.name === 'testsuite') suites.pop();
  });

  try {
    parser.write(xml).close();
  } catch (e) {
    broken ??= (e as Error).message;
  }
  if (broken) throw new JunitError(`not valid XML (line:column ${broken})`);
  if (!root)
    throw new JunitError('no <testsuites> or <testsuite> element in it');

  const sum = tests.reduce((ms, t) => ms + t.durationMs, 0);
  return {
    name: EMPTY_NAMES.test(root.name.trim())
      ? null
      : clean(root.name).slice(0, LIMITS.suite) || null,
    durationMs: Math.round((root.seconds || topSeconds) * 1000) || sum,
    tests,
  };
}

function toTest(
  t: OpenTest,
  suite: Suite | undefined,
  projectKey: string,
): JunitTest {
  const className = clean(t.at.classname ?? t.at.class ?? '');
  const title = clean(t.at.name ?? '') || className || 'Unnamed test';
  const suiteName = clean(suite?.name ?? '');
  // mocha and jest repeat the test's own name as its class
  const ownClass = className && !title.endsWith(className) ? className : '';
  const where = EMPTY_NAMES.test(suiteName) ? ownClass : suiteName;

  const failed = t.problems.filter((p) => FAILURES.has(p.tag));
  const flaked = t.problems.filter((p) => FLAKES.has(p.tag));
  const reruns = t.problems.filter((p) => RERUNS.has(p.tag));
  const skipped =
    t.problems.some((p) => p.tag === 'skipped') ||
    /^(?:skipped|disabled|notrun|ignored|pending)$/i.test(t.at.status ?? '');
  const status = failed.length
    ? 'failed'
    : flaked.length
      ? 'flaky'
      : skipped
        ? 'skipped'
        : 'passed';
  const why = failed.length ? failed : flaked;

  const path = (
    t.at.file ||
    suite?.file ||
    [suiteName, className].find((n) => FILE_NAME.test(n)) ||
    ''
  ).trim();
  const line = Number(t.at.line);
  const code =
    ['veriqa', 'test_key', 'test_id']
      .map((k) => caseCodeIn(t.properties.get(k) ?? '', projectKey))
      .find(Boolean) ?? caseCodeIn(title, projectKey);
  // Playwright lists its attachments in the output; those files are not part of the report
  const output = clean(
    t.output.replace(/^\s*\[\[ATTACHMENT\|.*\]\]\s*$/gm, ''),
  );

  return {
    title: title.slice(0, LIMITS.title),
    status,
    ...(where && { suiteName: where.slice(0, LIMITS.suite) }),
    ...(path && { filePath: repoPath(path).slice(0, LIMITS.path) }),
    ...(Number.isInteger(line) && line > 0 && { line }),
    ...(suite?.browser && { browser: suite.browser }),
    ...(code && { caseCode: code }),
    durationMs: Math.round(seconds(t.at.time) * 1000),
    retries: Math.min(20, flaked.length + reruns.length),
    ...(why.length && {
      errorMessage:
        why.map(messageOf).join('\n\n').slice(0, LIMITS.message) ||
        'The test failed without a message.',
      stackTrace: why
        .map((p) => clean(p.text))
        .join('\n\n')
        .slice(0, LIMITS.stack),
      // the end of the output is the part next to the failure
      ...(output && { stdout: output.slice(-LIMITS.output) }),
    }),
  };
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * What the failure says. Attributes lose their line breaks and some tools leave the message empty: the text next to
 * the stack trace has it too, so it is taken from there when it starts the same way.
 */
function messageOf(p: Problem): string {
  const type = clean(p.type);
  const short = clean(p.message);
  // up to the stack trace or Playwright's listing of the code
  const [text] = clean(p.text).split(/\n\s*(?:at |>?\s*\d+ \|)/);
  const at = short ? text.indexOf(short.slice(0, 20)) : 0;
  const full = at >= 0 ? text.slice(at).trim() : '';
  const message =
    (oneLine(full).startsWith(oneLine(short)) && full) || short || type;
  // java.lang.AssertionError says what went wrong; "expect.toBe" or "testCodeFailure" does not
  return /(?:Error|Exception)$/.test(type) && !message.includes(type)
    ? `${type}: ${message}`
    : message;
}
