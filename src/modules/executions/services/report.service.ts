import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { ResultsRepository } from '../repositories/results.repository';
import { RunsRepository } from '../repositories/runs.repository';
import { RunsService } from './runs.service';

const STATUS_LABEL: Record<string, string> = {
  passed: 'Passed',
  failed: 'Failed',
  blocked: 'Blocked',
  skipped: 'Skipped',
  retest: 'Retest',
  flaky: 'Flaky',
  not_run: 'Untested',
  quarantined: 'Quarantined (not counted)',
};
/** Cell fills (ARGB) per status — soft tints that print well. */
const STATUS_FILL: Record<string, string> = {
  passed: 'FFDCFCE7',
  failed: 'FFFEE2E2',
  blocked: 'FFFEF3C7',
  retest: 'FFDBEAFE',
  skipped: 'FFF1F5F9',
  flaky: 'FFFEF3C7',
  not_run: 'FFFFFFFF',
  quarantined: 'FFF1F5F9',
};
const ENV_LABEL: Record<string, string> = {
  production: 'Production',
  staging: 'Staging',
  uat: 'UAT',
  development: 'Development',
};

/** "2026-11-28 22:31" in the viewer's time zone (IANA name; invalid → UTC). */
export function formatInZone(iso: string | null, tz: string) {
  if (!iso) return '';
  const d = new Date(iso);
  let zone = 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    zone = tz;
  } catch {
    /* unknown zone → UTC */
  }
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

const duration = (ms: number | null) => {
  if (!ms) return '';
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};

/** Run reports: one JSON document (FE print / PDF view) and an .xlsx built from the same data. */
@Injectable()
export class ReportService {
  constructor(
    private readonly runService: RunsService,
    private readonly runs: RunsRepository,
    private readonly results: ResultsRepository,
  ) {}

  async data(projectId: string, runId: string) {
    const run = await this.runService.get(projectId, runId);
    const [project, rows] = await Promise.all([
      this.runs.projectLabel(projectId),
      this.results.forReport(runId),
    ]);
    const group = <T extends { resultId: string }>(xs: T[]) => {
      const m = new Map<string, Omit<T, 'resultId'>[]>();
      for (const { resultId, ...rest } of xs)
        m.set(resultId, [...(m.get(resultId) ?? []), rest]);
      return m;
    };
    const steps = group(rows.steps);
    const comments = group(rows.comments);
    const files = group(rows.files);
    // pass rate as everywhere: passed over executed (passed, failed, flaky, blocked)
    const executed = run.passed + run.failed + run.flaky + run.blocked;
    return {
      project,
      run,
      summary: {
        executed,
        passRate: executed
          ? Math.round((1000 * run.passed) / executed) / 10
          : null,
      },
      results: rows.results.map((r) => ({
        ...r,
        steps: steps.get(r.id) ?? [],
        comments: comments.get(r.id) ?? [],
        attachments: files.get(r.id) ?? [],
      })),
    };
  }

  /** Workbook with Summary, Results and Steps sheets; times shown in `tz`. */
  async xlsx(projectId: string, runId: string, tz: string) {
    const d = await this.data(projectId, runId);
    const { run } = d;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Veriqa';
    wb.created = new Date();
    const bold = { bold: true };

    // ---- Summary ----
    const s = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
    s.columns = [{ width: 22 }, { width: 60 }];
    s.addRow([`Test run #${run.number} — ${run.name}`]).font = {
      bold: true,
      size: 14,
    };
    s.addRow([]);
    const info: [string, string | number][] = [
      ['Project', d.project ? `${d.project.name} (${d.project.key})` : ''],
      [
        'Status',
        run.status === 'running'
          ? 'In progress'
          : (STATUS_LABEL[run.status] ?? run.status),
      ],
      ['Environment', ENV_LABEL[run.environment] ?? run.environment],
      ['Build', run.build ?? ''],
      ['Started by', run.createdBy?.name ?? ''],
      ['Started', formatInZone(run.startedAt ?? run.createdAt, tz)],
      ['Finished', formatInZone(run.finishedAt, tz)],
      ['Duration', duration(run.durationMs)],
      ['Notes', run.description],
    ];
    for (const [k, v] of info) s.addRow([k, v]).getCell(1).font = bold;
    s.addRow([]);
    s.addRow(['Result', 'Tests']).font = bold;
    const counts: [string, number][] = [
      ['passed', run.passed],
      ['failed', run.failed],
      ['blocked', run.blocked],
      ['retest', run.retest],
      ['skipped', run.skipped],
      ['not_run', run.untested],
    ];
    if (run.quarantined) counts.push(['quarantined', run.quarantined]);
    for (const [k, n] of counts) {
      const row = s.addRow([STATUS_LABEL[k], n]);
      row.getCell(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: STATUS_FILL[k] },
      };
    }
    s.addRow(['Total', run.total]).font = bold;
    s.addRow(['Progress', `${run.progress ?? 0}% tested`]);
    s.addRow([
      'Pass rate',
      d.summary.passRate === null
        ? '—'
        : `${d.summary.passRate}% of executed tests`,
    ]);
    s.getColumn(2).alignment = {
      wrapText: true,
      vertical: 'top',
      horizontal: 'left',
    };

    // ---- Results ----
    const r = wb.addWorksheet('Results', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    r.columns = [
      { header: '#', key: 'pos', width: 5 },
      { header: 'Case', key: 'code', width: 11 },
      { header: 'Title', key: 'title', width: 46 },
      { header: 'Suite', key: 'suite', width: 18 },
      { header: 'Priority', key: 'priority', width: 9 },
      { header: 'Status', key: 'status', width: 10 },
      { header: 'Preconditions', key: 'preconditions', width: 28 },
      { header: 'Steps', key: 'steps', width: 40 },
      { header: 'Expected result', key: 'expected', width: 38 },
      { header: 'Actual result', key: 'actual', width: 40 },
      { header: 'Assignee', key: 'assignee', width: 16 },
      { header: 'Executed by', key: 'by', width: 16 },
      { header: 'Executed at', key: 'at', width: 17 },
      { header: 'Failed / blocked steps', key: 'bad', width: 40 },
      { header: 'Comments', key: 'comments', width: 40 },
      { header: 'Evidence', key: 'files', width: 26 },
    ];
    for (const x of d.results) {
      const stepsText = x.steps
        .map(
          (st) =>
            `${st.position}. ${st.data ? `${st.action} [${st.data}]` : st.action}`,
        )
        .join('\n');
      const expectedText = x.steps
        .map((st) => (st.expected ? `${st.position}. ${st.expected}` : ''))
        .filter(Boolean)
        .join('\n');
      const stepActuals = x.steps
        .map((st) => (st.actual ? `${st.position}. ${st.actual}` : ''))
        .filter(Boolean)
        .join('\n');
      const actualCombined = [x.actualResult?.trim(), stepActuals]
        .filter(Boolean)
        .join('\n');
      const bad = x.steps
        .filter((st) => st.status === 'failed' || st.status === 'blocked')
        .map(
          (st) =>
            `Step ${st.position} ${STATUS_LABEL[st.status]}${st.actual ? `: ${st.actual}` : ''}`,
        )
        .join('\n');
      const row = r.addRow({
        pos: x.position,
        code: x.caseCode ?? '',
        title: x.title,
        suite: x.suiteName ?? '',
        priority: x.priority
          ? x.priority[0].toUpperCase() + x.priority.slice(1)
          : '',
        status: `${STATUS_LABEL[x.status] ?? x.status}${x.quarantined ? ' (quarantined)' : ''}`,
        preconditions: x.preconditions ?? '',
        steps: stepsText,
        expected: expectedText,
        actual: actualCombined,
        assignee: x.assignee ?? '',
        by: x.executedBy ?? '',
        at: formatInZone(x.executedAt, tz),
        bad,
        comments: x.comments
          .map((c) => `${c.author ?? 'Deleted user'}: ${c.body}`)
          .join('\n'),
        files: x.attachments.map((a) => a.name).join('\n'),
      });
      row.alignment = { vertical: 'top', wrapText: true };
      row.getCell('status').fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: STATUS_FILL[x.status] ?? 'FFFFFFFF' },
      };
    }
    r.getRow(1).font = bold;
    r.autoFilter = { from: 'A1', to: 'P1' };

    // ---- Steps ----
    const st = wb.addWorksheet('Steps', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    st.columns = [
      { header: 'Case', key: 'code', width: 11 },
      { header: 'Title', key: 'title', width: 34 },
      { header: 'Step', key: 'pos', width: 6 },
      { header: 'Action', key: 'action', width: 40 },
      { header: 'Data', key: 'data', width: 22 },
      { header: 'Expected', key: 'expected', width: 36 },
      { header: 'Status', key: 'status', width: 10 },
      { header: 'Actual', key: 'actual', width: 36 },
    ];
    for (const x of d.results)
      for (const step of x.steps) {
        const row = st.addRow({
          code: x.caseCode ?? '',
          title: x.title,
          pos: step.position,
          action: step.action,
          data: step.data ?? '',
          expected: step.expected,
          status: STATUS_LABEL[step.status] ?? step.status,
          actual: step.actual,
        });
        row.alignment = { vertical: 'top', wrapText: true };
        row.getCell('status').fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: STATUS_FILL[step.status] ?? 'FFFFFFFF' },
        };
      }
    st.getRow(1).font = bold;
    st.autoFilter = { from: 'A1', to: 'H1' };

    const slug =
      run.name
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/đ/gi, 'd')
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 50) || 'run';
    return {
      buffer: Buffer.from(await wb.xlsx.writeBuffer()),
      fileName: `${d.project?.key ?? 'run'}-run-${run.number}-${slug}.xlsx`,
    };
  }
}
