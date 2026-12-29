import { escapeSlack } from '../integrations/services/slack.service';

/** What Slack is told when a schedule starts its tests, or cannot. Pure: facts in, texts out. */

type Project = { id: string; key: string; name: string };
const NAMES_SHOWN = 3;
const MAX_REASON = 300;

/** The tests a schedule runs, in words. `tests` is only known for suites: the code decides about the rest. */
export function scheduledTests(what: {
  suites: string[];
  /** a tag without its @ */
  tag?: string;
  pattern: string | null;
  tests?: number;
}) {
  const { suites, tag, pattern, tests } = what;
  if (suites.length) {
    const more = suites.length - NAMES_SHOWN;
    const names = suites.slice(0, NAMES_SHOWN).join(', ');
    const count = tests ? ` · ${tests} ${tests === 1 ? 'test' : 'tests'}` : '';
    return `${names}${more > 0 ? ` +${more}` : ''}${count}`;
  }
  if (tag) return `tests tagged @${tag}`;
  if (pattern) return `tests matching "${pattern}"`;
  return "the workflow's default tests";
}

const heading = (icon: string, title: string, project: Project) =>
  `${icon} *${title}* — ${escapeSlack(project.name)} (${project.key})`;
const line = (parts: (string | null | undefined)[]) =>
  escapeSlack(parts.filter(Boolean).join(' · '));

export function startedText(
  project: Project,
  run: {
    id: string;
    number: number;
    name: string;
    environment: string;
    branch: string | null;
  },
  running: string,
  appUrl: string,
) {
  return [
    heading(':large_blue_circle:', 'Scheduled run started', project),
    line([`#${run.number} ${run.name}`, run.environment, run.branch]),
    `Running: ${escapeSlack(running)}`,
    `<${appUrl}/executions/${run.id}?project=${project.id}|Open in Veriqa>`,
  ].join('\n');
}

export function notStartedText(
  project: Project,
  schedule: { name: string; branch: string | null },
  reason: string,
  appUrl: string,
) {
  const why = reason.replace(/\s+/g, ' ').trim();
  return [
    heading(':red_circle:', 'Scheduled run could not start', project),
    line([schedule.name, schedule.branch]),
    `Reason: ${escapeSlack(why.length > MAX_REASON ? `${why.slice(0, MAX_REASON)}…` : why)}`,
    `<${appUrl}/executions?project=${project.id}&schedules=1|Open schedules>`,
  ].join('\n');
}
