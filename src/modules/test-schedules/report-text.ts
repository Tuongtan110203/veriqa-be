import { repoPath, stripAnsi } from '../healing/locator';
import type { Row, Tone } from '../mail/mail-layout';
import type { Report, ReportTest } from './services/test-report.service';

/** The words of the report in the language of whoever reads it. Pure: a report in, texts out. */

export type ReportSection = {
  title: string;
  count: number;
  tone: Tone;
  items: Row[];
  /** "and 4 more" */
  more: string | null;
};
export type ReportText = {
  subject: string;
  /** a word for the kind of email */
  label: string;
  tone: Tone;
  headline: string;
  project: string;
  period: string;
  numbers: { label: string; value: string; tone?: Tone }[];
  /** the results as shares of one bar */
  bar: { value: number; tone: Tone }[];
  sections: ReportSection[];
  button: string;
  reason: string;
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

type Counts = { passed: number; failed: number; total: number };

const EN = {
  label: 'Test report',
  allPassed: (n: number) =>
    n === 1 ? 'The only test passed' : `All ${n} tests passed`,
  newFailures: (n: number) => plural(n, 'new failure', 'new failures'),
  still: (n: number) => `${plural(n, 'test', 'tests')} still failing`,
  alsoStill: (n: number) => `${n} still failing`,
  noRuns: 'No test runs in this period',
  noResults: 'The scheduled run brought no results',
  allBranches: 'all branches',
  branch: (b: string) => `branch ${b}`,
  tests: 'Tests',
  passRate: 'Pass rate',
  failing: 'Failing',
  newOnes: 'New failures',
  stillOnes: 'Still failing',
  fixed: 'Fixed',
  flaky: 'Flaky',
  look: 'Needs a look',
  runs: 'Test runs',
  more: (n: number) => `and ${n} more`,
  passedOf: (r: Counts) => `${r.passed} of ${r.total} passed`,
  failed: (r: Counts) => `${r.failed} failed`,
  problem: {
    not_started: (reason: string) => `Could not start: ${reason}`,
    no_results:
      'Started, but no results arrived. Check the run on GitHub Actions and that the workflow sends its results to Veriqa.',
    waiting: 'Started, still waiting for the first results.',
    running: 'Still running.',
  },
  button: 'Open test executions',
  reason: (project: string) =>
    `You get this because someone on your team added you to the test report of ${project}. Change it in Test Executions → Schedules & report.`,
};

const VI: typeof EN = {
  label: 'Báo cáo test',
  allPassed: (n) => `Tất cả ${n} test đều pass`,
  newFailures: (n) => `${n} lỗi mới`,
  still: (n) => `${n} test vẫn đang lỗi`,
  alsoStill: (n) => `${n} vẫn đang lỗi`,
  noRuns: 'Không có lần chạy test nào trong khoảng này',
  noResults: 'Lần chạy theo lịch không gửi kết quả về',
  allBranches: 'mọi nhánh',
  branch: (b) => `nhánh ${b}`,
  tests: 'Số test',
  passRate: 'Tỉ lệ pass',
  failing: 'Đang lỗi',
  newOnes: 'Lỗi mới',
  stillOnes: 'Vẫn đang lỗi',
  fixed: 'Đã sửa xong',
  flaky: 'Chập chờn',
  look: 'Cần xem',
  runs: 'Các lần chạy',
  more: (n) => `và ${n} mục nữa`,
  passedOf: (r) => `${r.passed}/${r.total} pass`,
  failed: (r) => `${r.failed} lỗi`,
  problem: {
    not_started: (reason) => `Không chạy được: ${reason}`,
    no_results:
      'Đã chạy nhưng không có kết quả gửi về. Hãy xem lần chạy trên GitHub Actions và kiểm tra workflow có gửi kết quả về Veriqa không.',
    waiting: 'Đã chạy, đang chờ kết quả đầu tiên.',
    running: 'Vẫn đang chạy.',
  },
  button: 'Mở trang Lần chạy test',
  reason: (project) =>
    `Bạn nhận email này vì có người trong nhóm thêm bạn vào báo cáo test của ${project}. Thay đổi trong Lần chạy test → Hẹn giờ & báo cáo.`,
};

/** The file as the repository knows it, not where it sat on the machine that ran it. */
function shortPath(reported: string) {
  const path = repoPath(reported);
  return /^(\/|[A-Za-z]:)/.test(path)
    ? path.split('/').filter(Boolean).slice(-3).join('/')
    : path;
}

/** "Playwright Run #22" carries GitHub's number; the reader needs one number, the one in Veriqa. */
const runTitle = (name: string, number: number) =>
  `${name.replace(/\s*#\d+$/, '') || name} #${number}`;

/** What broke, and what was expected instead: the rest of a Playwright error is for the run's page. */
function errorLines(message: string | null) {
  const lines = stripAnsi(message ?? '')
    .split('\n')
    .map((l) => l.trim().replace(/\s+/g, ' ').slice(0, 180))
    .filter(Boolean);
  return [
    ...lines.slice(0, 1).map((l) => l.replace(/^Error: (?=.)/, '')),
    ...lines.slice(1).filter((l) => /^(Expected|Received)\b/.test(l)),
  ].slice(0, 3);
}

export function reportText(
  report: Report,
  locale: string,
  appUrl: string,
): ReportText {
  const vi = locale === 'vi';
  const w = vi ? VI : EN;
  const { project, totals, newFailures, stillFailing, fixed } = report;
  // day first in both languages: 24/12 07:00
  const at = (iso: string) =>
    new Date(iso)
      .toLocaleString('en-GB', {
        timeZone: report.timezone,
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
      .replace(', ', ' ');
  const headline = newFailures.count
    ? [
        w.newFailures(newFailures.count),
        stillFailing.count && w.alsoStill(stillFailing.count),
      ]
        .filter(Boolean)
        .join(', ')
    : stillFailing.count
      ? w.still(stillFailing.count)
      : totals.tests
        ? w.allPassed(totals.tests)
        : report.problems.length
          ? w.noResults
          : w.noRuns;
  const run = (id: string) =>
    `${appUrl}/executions/${id}?project=${project.id}`;
  const test = (t: ReportTest): Row => ({
    title: t.title,
    meta: [
      t.code,
      t.filePath ? shortPath(t.filePath) : t.suiteName,
      t.browsers.join(', '),
    ]
      .filter(Boolean)
      .join(' · '),
    error: errorLines(t.error),
    url: run(t.runId),
  });
  const section = (
    title: string,
    tone: Tone,
    list: { count: number; items: Row[] },
  ): ReportSection[] =>
    list.items.length
      ? [
          {
            title,
            count: list.count,
            tone,
            items: list.items,
            more:
              list.count > list.items.length
                ? w.more(list.count - list.items.length)
                : null,
          },
        ]
      : [];
  const tests = (l: { count: number; items: ReportTest[] }) => ({
    count: l.count,
    items: l.items.map(test),
  });

  return {
    label: w.label,
    tone: totals.failed
      ? 'bad'
      : report.problems.length
        ? 'warn'
        : totals.tests
          ? 'good'
          : 'plain',
    project: project.name,
    subject: `[${project.key}] ${headline}`,
    headline,
    period: `${at(report.from)} → ${at(report.to)} · ${report.branch ? w.branch(report.branch) : w.allBranches}`,
    bar: [
      { value: totals.passed, tone: 'good' },
      { value: totals.flaky, tone: 'warn' },
      { value: totals.failed, tone: 'bad' },
      {
        value: totals.tests - totals.passed - totals.flaky - totals.failed,
        tone: 'plain',
      },
    ],
    numbers: totals.tests
      ? [
          { label: w.tests, value: String(totals.tests) },
          { label: w.passRate, value: `${totals.passRate}%` },
          {
            label: w.failing,
            value: String(totals.failed),
            tone: totals.failed ? 'bad' : undefined,
          },
          { label: w.flaky, value: String(totals.flaky) },
        ]
      : [],
    sections: [
      ...section(w.look, 'warn', {
        count: report.problems.length,
        items: report.problems.map((p) => ({
          title: p.name,
          meta: `${at(p.at)} · ${
            p.kind === 'not_started'
              ? w.problem.not_started(p.reason ?? '')
              : w.problem[p.kind]
          }`,
        })),
      }),
      ...section(w.newOnes, 'bad', tests(newFailures)),
      ...section(w.stillOnes, 'bad', tests(stillFailing)),
      ...section(w.fixed, 'good', tests(fixed)),
      ...section(w.runs, 'plain', {
        count: report.runs.count,
        items: report.runs.items.map((r) => ({
          title: runTitle(r.name, r.number),
          meta: [at(r.finishedAt), r.failed ? w.passedOf(r) : '']
            .filter(Boolean)
            .join(' · '),
          side: r.failed
            ? { text: w.failed(r), tone: 'bad' as const }
            : { text: w.passedOf(r), tone: 'good' as const },
          url: run(r.id),
        })),
      }),
    ],
    button: w.button,
    reason: w.reason(project.name),
  };
}

const ICON: Record<Tone, string> = {
  bad: ':red_circle:',
  warn: ':large_yellow_circle:',
  good: ':large_green_circle:',
  plain: ':white_circle:',
};

/** The same report for a Slack channel, shorter. `escape` makes names harmless in Slack's markup. */
export function slackText(
  text: ReportText,
  url: string,
  escape: (s: string) => string,
): string {
  const lines = [
    `${ICON[text.tone]} *${escape(text.subject)}*`,
    escape(text.period),
    text.numbers.map((s) => `${s.label}: *${escape(s.value)}*`).join(' · '),
  ];
  for (const s of text.sections.filter((x) => x.tone !== 'plain')) {
    lines.push('', `*${escape(s.title)} (${s.count})*`);
    for (const i of s.items.slice(0, 5))
      lines.push(
        `• ${i.url ? `<${i.url}|${escape(i.title)}>` : escape(i.title)}`,
      );
  }
  lines.push('', `<${url}|${escape(text.button)}>`);
  return lines.filter((l, i) => l || i > 2).join('\n');
}
