import type { Report, ReportTest } from './services/test-report.service';

/** The words of the report in the language of whoever reads it. Pure: a report in, texts out. */

export type ReportItem = { text: string; detail?: string; url?: string };
export type ReportSection = {
  title: string;
  tone: 'bad' | 'good' | 'plain';
  items: ReportItem[];
  /** "and 4 more" */
  more: string | null;
};
export type ReportText = {
  subject: string;
  headline: string;
  period: string;
  stats: { label: string; value: string; flag?: boolean }[];
  sections: ReportSection[];
  button: string;
  buttonHint: string;
  reason: string;
  eyebrow: string;
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const EN = {
  eyebrow: 'Test report',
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
  counts: (r: { passed: number; failed: number; total: number }) =>
    `${r.failed} failed · ${r.passed} passed · ${r.total} total`,
  problem: {
    not_started: (reason: string) => `Could not start: ${reason}`,
    no_results:
      'Started, but no results arrived. Check the run on GitHub Actions and that the workflow sends its results to Veriqa.',
    waiting: 'Started, still waiting for the first results.',
    running: 'Still running.',
  },
  button: 'Open test executions',
  buttonHint: 'Button not working? Paste this link into your browser:',
  reason: (project: string) =>
    `You get this because someone on your team added you to the test report of ${project}. Change it in Test Executions → Schedules & report.`,
};

const VI: typeof EN = {
  eyebrow: 'Báo cáo test',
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
  counts: (r) => `${r.failed} lỗi · ${r.passed} pass · ${r.total} tổng`,
  problem: {
    not_started: (reason) => `Không chạy được: ${reason}`,
    no_results:
      'Đã chạy nhưng không có kết quả gửi về. Hãy xem lần chạy trên GitHub Actions và kiểm tra workflow có gửi kết quả về Veriqa không.',
    waiting: 'Đã chạy, đang chờ kết quả đầu tiên.',
    running: 'Vẫn đang chạy.',
  },
  button: 'Mở trang Lần chạy test',
  buttonHint: 'Không bấm được nút? Dán địa chỉ này vào trình duyệt:',
  reason: (project) =>
    `Bạn nhận email này vì có người trong nhóm thêm bạn vào báo cáo test của ${project}. Thay đổi trong Lần chạy test → Hẹn giờ & báo cáo.`,
};

const firstLine = (s: string | null) =>
  (s ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean)
    ?.slice(0, 180);

export function reportText(
  report: Report,
  locale: string,
  appUrl: string,
): ReportText {
  const vi = locale === 'vi';
  const w = vi ? VI : EN;
  const { project, totals, newFailures, stillFailing, fixed } = report;
  const at = (iso: string) =>
    new Date(iso).toLocaleString(vi ? 'vi-VN' : 'en-GB', {
      timeZone: report.timezone,
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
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
  const test = (t: ReportTest): ReportItem => ({
    text: [t.code, t.title].filter(Boolean).join(' · '),
    detail:
      [t.filePath ?? t.suiteName, t.browsers.join(', '), firstLine(t.error)]
        .filter(Boolean)
        .join(' · ') || undefined,
    url: run(t.runId),
  });
  const section = (
    title: string,
    tone: ReportSection['tone'],
    list: { count: number; items: ReportItem[] },
  ): ReportSection[] =>
    list.items.length
      ? [
          {
            title: `${title} (${list.count})`,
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
    eyebrow: `${w.eyebrow} · ${project.name}`,
    subject: `[${project.key}] ${headline}`,
    headline,
    period: `${at(report.from)} → ${at(report.to)} · ${report.branch ? w.branch(report.branch) : w.allBranches}`,
    stats: totals.tests
      ? [
          { label: w.tests, value: String(totals.tests) },
          { label: w.passRate, value: `${totals.passRate}%` },
          {
            label: w.failing,
            value: String(totals.failed),
            flag: totals.failed > 0,
          },
          { label: w.flaky, value: String(totals.flaky) },
        ]
      : [],
    sections: [
      ...section(w.look, 'bad', {
        count: report.problems.length,
        items: report.problems.map((p) => ({
          text: `${p.name} · ${at(p.at)}`,
          detail:
            p.kind === 'not_started'
              ? w.problem.not_started(p.reason ?? '')
              : w.problem[p.kind],
        })),
      }),
      ...section(w.newOnes, 'bad', tests(newFailures)),
      ...section(w.stillOnes, 'bad', tests(stillFailing)),
      ...section(w.fixed, 'good', tests(fixed)),
      ...section(w.runs, 'plain', {
        count: report.runs.count,
        items: report.runs.items.map((r) => ({
          text: `#${r.number} ${r.name}`,
          detail: `${w.counts(r)} · ${at(r.finishedAt)}`,
          url: run(r.id),
        })),
      }),
    ],
    button: w.button,
    buttonHint: w.buttonHint,
    reason: w.reason(project.name),
  };
}

/** The same report for a Slack channel, shorter. `escape` makes names harmless in Slack's markup. */
export function slackText(
  text: ReportText,
  url: string,
  escape: (s: string) => string,
): string {
  const bad = text.sections.some((s) => s.tone === 'bad');
  const lines = [
    `${bad ? ':red_circle:' : ':large_green_circle:'} *${escape(text.subject)}*`,
    escape(text.period),
    text.stats.map((s) => `${s.label}: *${escape(s.value)}*`).join(' · '),
  ];
  for (const s of text.sections.filter((x) => x.tone !== 'plain')) {
    lines.push('', `*${escape(s.title)}*`);
    for (const i of s.items.slice(0, 5))
      lines.push(
        `• ${i.url ? `<${i.url}|${escape(i.text)}>` : escape(i.text)}`,
      );
  }
  lines.push('', `<${url}|${escape(text.button)}>`);
  return lines.filter((l, i) => l || i > 2).join('\n');
}
