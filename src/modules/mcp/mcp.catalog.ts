import { mcpPermission } from '../../db/schema';

export type McpPermission = (typeof mcpPermission.enumValues)[number];

/** read < run < write; a higher level includes the lower ones. */
const RANK: Record<McpPermission, number> = { read: 0, run: 1, write: 2 };

export const permits = (granted: McpPermission, needed: McpPermission) =>
  RANK[granted] >= RANK[needed];

export const lowestPermission = (...levels: McpPermission[]) =>
  levels.reduce((a, b) => (RANK[a] <= RANK[b] ? a : b));

type Command = {
  name: string;
  access: McpPermission;
  description: string;
};
type Tool = {
  name: string;
  description: string;
  /** A tool with one command takes no `command` argument. */
  commands: readonly Command[];
};

const r = <N extends string>(name: N, description: string) => ({
  name,
  access: 'read' as const,
  description,
});
const x = <N extends string>(name: N, description: string) => ({
  name,
  access: 'run' as const,
  description,
});
const w = <N extends string>(name: N, description: string) => ({
  name,
  access: 'write' as const,
  description,
});

/**
 * The MCP tools: one per kind of data, each with CLI-style commands (`command: "list"` …). Every
 * command has its own access level, so a read-only connection sees the same tools with fewer commands.
 * Admins can switch off a whole tool (`tests`) or one command (`tests.delete`).
 */
export const MCP_TOOLS = [
  {
    name: 'help',
    description:
      'How to use the Veriqa tools: how things are identified, the filters, statuses and common workflows. Call it first when unsure.',
    commands: [r('read', 'Show the guide.')],
  },
  {
    name: 'projects',
    description:
      'Projects of the workspace. Every other tool takes `project` = a key from here (e.g. "PAY").',
    commands: [
      r('list', 'List the projects this connection can see.'),
      r(
        'info',
        'One project: environments, tags, suites, members, CI connection and test counts.',
      ),
      r(
        'statuses',
        'The names this project uses for passed, failed and skipped results.',
      ),
      w('create', 'Create a project (workspace admins only).'),
      w('update', 'Change name, description, address, stack… (admins only).'),
      w('archive', 'Archive a project (admins only).'),
      w('restore', 'Bring an archived project back (admins only).'),
      w('star', 'Star a project for yourself, or take the star off.'),
      w('update_statuses', 'Replace the names of result statuses.'),
    ],
  },
  {
    name: 'suites',
    description: 'Test suites and folders of a project.',
    commands: [
      r('list', 'The suite tree as a flat list with parents and case counts.'),
      r('get', 'One suite and the test cases in it.'),
      w('create', 'Create a suite or folder.'),
      w('update', 'Rename, describe or move a suite.'),
      w(
        'delete',
        'Delete a suite and its sub-suites. Their test cases move to the bin (they can be restored).',
      ),
      w(
        'testomat_list',
        'Suites of the connected Testomat.io project and how much of each is imported.',
      ),
      w('testomat_import', 'Import suites and their tests from Testomat.io.'),
    ],
  },
  {
    name: 'tests',
    description:
      'Test cases of a project. Filter by text, suite, status, priority, type, last result, tags, owner; `count: true` + `group_by` returns totals instead of rows.',
    commands: [
      r('list', 'Find test cases (filters, pagination, or counts).'),
      r(
        'get',
        'One test case: preconditions, steps, tags, linked requirements and scripts.',
      ),
      r('history', 'Versions of a test case: who changed what, and when.'),
      r('results', 'Results of a test case in its latest runs.'),
      r('deleted', 'Test cases in the bin.'),
      w('create', 'Create a test case (a draft unless `status` is given).'),
      w('update', 'Change a test case. Given `steps` or `tags` replace all.'),
      w('delete', 'Move a test case to the bin (it can be restored).'),
      w('restore', 'Bring a deleted test case back.'),
      w('restore_version', 'Go back to an earlier version of a test case.'),
      w('bulk_delete', 'Move many test cases to the bin.'),
      w('bulk_restore', 'Bring many deleted test cases back.'),
      w(
        'bulk_update',
        'Change status, priority, type, suite, owner or tags of up to 200 test cases at once.',
      ),
      w(
        'bulk_create',
        'Create up to 100 test cases in one call; nothing is created if one is invalid.',
      ),
    ],
  },
  {
    name: 'tags',
    description: 'Tags of a project.',
    commands: [
      r('list', 'Tags with how many test cases use each.'),
      w('create', 'Create a tag.'),
      w('update', 'Rename, recolour, enable or disable a tag.'),
      w('delete', 'Delete a tag (it is removed from its test cases).'),
    ],
  },
  {
    name: 'shared_steps',
    description:
      'Blocks of steps kept for reuse; using one copies its steps into a test case.',
    commands: [
      r('list', 'Blocks with their steps.'),
      w('create', 'Create a block.'),
      w('update', 'Change a block. Given `steps` replace all.'),
      w('delete', 'Delete a block (test cases keep their copies).'),
    ],
  },
  {
    name: 'environments',
    description:
      'Environment presets of a project: browser, OS, address and variables.',
    commands: [
      r('list', 'The presets.'),
      w('create', 'Create a preset.'),
      w('update', 'Change a preset.'),
      w('delete', 'Delete a preset.'),
    ],
  },
  {
    name: 'test_plans',
    description: 'Test plans (milestones): their runs and release readiness.',
    commands: [
      r('list', 'Plans with readiness, runs and blocker bugs.'),
      w('create', 'Create a plan.'),
      w('update', 'Change a plan, or complete or archive it.'),
      w('delete', 'Delete a plan (its runs stay).'),
      w('add_runs', 'Add runs to a plan.'),
      w('remove_run', 'Take a run out of a plan.'),
    ],
  },
  {
    name: 'run_groups',
    description:
      'Groups and subgroups that runs are sorted into on the Test Executions page. Put a run into one with `runs` update.',
    commands: [
      r('list', 'Groups with their path and how many runs are in each.'),
      w('create', 'Create a group, or a subgroup with `parent`.'),
      w('update', 'Rename a group or move it under another one.'),
      w(
        'delete',
        'Delete a group and its subgroups (their runs stay, in no group).',
      ),
      w(
        'create_from_suites',
        'Create groups and subgroups after the test suites and folders. CI runs then go into the right one by themselves. What is there already stays, so it can be repeated.',
      ),
    ],
  },
  {
    name: 'runs',
    description:
      'Test runs of a project, manual and CI. Mark the tests inside a run with the `results` tool.',
    commands: [
      r('list', 'Find runs (filters, pagination, or counts).'),
      r(
        'get',
        'One run: its counts and its failed or blocked tests with errors.',
      ),
      r('activity', 'Who changed what on a run.'),
      r(
        'ci_options',
        'Branches, tags and latest workflow runs of the connected repository, to choose from for trigger_ci.',
      ),
      w(
        'create',
        'Start a manual run from test case codes, suites, or all active test cases.',
      ),
      w(
        'update',
        'Change the name, description, environment or build, or move the run to a group.',
      ),
      w('complete', 'Finish a manual run (it becomes read-only).'),
      w('reopen', 'Reopen a completed manual run.'),
      w(
        'rerun',
        'New manual run with the failed, blocked and retest tests of this one.',
      ),
      w('delete', 'Delete a run (its creator or an admin).'),
      w(
        'share',
        'Create a public link to the results of a run. Anyone with it can read them: ask the user to confirm first.',
      ),
      w(
        'import_junit',
        'Save JUnit XML reports as one finished automated run.',
      ),
      x(
        'trigger_ci',
        "Start the project's GitHub Actions workflow, for chosen `suites`, `tags` or `tests`, or its default tests. Ask the user to confirm first.",
      ),
    ],
  },
  {
    name: 'results',
    description:
      'The tests inside one run: read them, and record manual results, step by step if needed.',
    commands: [
      r('list', 'Tests of a run, filtered by status, assignee or text.'),
      r(
        'get',
        'One test of a run: its steps and their results, error, evidence and comments.',
      ),
      w(
        'update',
        'Set the status, actual result, assignee or duration of a test.',
      ),
      w('bulk_update', 'Set the status or assignee of many tests of a run.'),
      w(
        'update_step',
        'Mark one step (numbered from 1). The test follows: a failed step fails it.',
      ),
      w('comment', 'Comment on a test of a run.'),
      w('update_comment', 'Change your own comment.'),
      w('delete_comment', 'Delete a comment (its author or an admin).'),
      w(
        'attachments_upload',
        'Attach evidence files (screenshots, videos, logs) to a test of a manual run: returns a one-time upload link per file, to send the file to.',
      ),
      w('delete_attachment', 'Remove a file (its uploader or an admin).'),
    ],
  },
  {
    name: 'requirements',
    description:
      'Requirement documents of a project, their acceptance criteria and the test cases covering them.',
    commands: [
      r('list', 'Requirement documents with how much of them is covered.'),
      r('get', 'Summary, acceptance criteria and linked test cases.'),
      r(
        'generations',
        'AI test generations of a requirement, or one with its generated cases.',
      ),
      w('create', 'Add a requirement from text (Markdown).'),
      w('update', 'Rename a requirement or set its module.'),
      w('delete', 'Delete a requirement (its test cases stay).'),
      w('add_criteria', 'Add acceptance criteria.'),
      w(
        'link',
        'Link a test case to a requirement, optionally to some of its criteria.',
      ),
      w('unlink', 'Remove a test case from a requirement.'),
      x(
        'analyze',
        'Let the AI read the requirement and list its acceptance criteria (spends AI budget).',
      ),
      x(
        'generate',
        'Let the AI write test cases for the requirement, in the background (spends AI budget). Read them with generations.',
      ),
      w(
        'review_generated',
        'Accept generated cases (they become test cases), reject them or bring them back.',
      ),
      w('notion_pages', 'Pages of the connected Notion workspace.'),
      w('import_notion', 'Import Notion pages as requirements.'),
      w('sync_notion', 'Read the Notion page of a requirement again.'),
    ],
  },
  {
    name: 'bugs',
    description: 'Bug reports of a project.',
    commands: [
      r('list', 'Find bugs (filters, pagination, or counts).'),
      r(
        'get',
        'One bug: steps to reproduce, expected/actual result, comments.',
      ),
      w(
        'draft',
        'What a report of a failed test, failure cluster or screenshot would be filled with. Saves nothing.',
      ),
      w('create', 'Report a bug.'),
      w(
        'update',
        'Change status, resolution, severity, priority, assignees, versions or text.',
      ),
      w('delete', 'Delete a bug.'),
      w('comment', 'Comment on a bug.'),
      w('delete_comment', 'Delete a comment (its author or an admin).'),
      w(
        'attachments_upload',
        'Attach evidence files to a bug: returns a one-time upload link per file, to send the file to.',
      ),
      w('delete_attachment', 'Remove a file (its uploader or an admin).'),
      w('push_issue', 'Create the bug as an issue in Jira or Linear.'),
      w('jira_issues', 'Issues of the connected Jira project to import.'),
      w('jira_import', 'Import Jira issues as bugs.'),
      w('jira_sync', 'Read the Jira issue of a bug again.'),
    ],
  },
  {
    name: 'failures',
    description:
      'Failure clusters (the same error across tests), their AI root-cause analysis, and flaky tests.',
    commands: [
      r('list', 'Failure clusters, newest first.'),
      r(
        'get',
        'One cluster: error, evidence, hypotheses and fixes. Never calls the AI.',
      ),
      x(
        'analyze',
        'Run the AI root-cause analysis for one cluster (spends AI budget).',
      ),
      x(
        'analyze_run',
        "Group a run's failures into clusters and analyse the new ones (spends AI budget).",
      ),
      w('update', "Set a cluster's status, classification or assignee."),
      r(
        'flaky',
        'Flaky and quarantined test cases by flakiness score, or the history of one test.',
      ),
      x('flaky_analyze', 'Ask the AI why a test is flaky (spends AI budget).'),
      w('flaky_assign', 'Assign a flaky test to someone.'),
      w('flaky_recompute', 'Work out the flakiness scores again.'),
      r('settings', 'Automatic analysis of CI failures.'),
      w('update_settings', 'Change the automatic analysis (admins only).'),
      w(
        'quarantine',
        'Quarantine a flaky test case, or release it. A quarantined test still runs in CI, but its result does not count.',
      ),
    ],
  },
  {
    name: 'scripts',
    description: 'Playwright scripts generated by Veriqa for a project.',
    commands: [
      r('list', 'Generated scripts with their status and test cases.'),
      r('get', 'One script: code, support files and pull request.'),
      r('job', 'Progress of a generation.'),
      w('repository', 'What the AI can follow in the connected repository.'),
      x(
        'generate',
        'Let the AI write a Playwright spec for test cases, in the background (spends AI budget).',
      ),
      w('update', 'Change code or path; the script needs approval again.'),
      w(
        'approve',
        'Mark a script as reviewed by a person: ask the user to confirm first.',
      ),
      w(
        'open_pull_request',
        'Open or update the GitHub pull request of an approved script.',
      ),
      w('sync', 'Check on GitHub whether the pull request was merged.'),
      x('run', 'Run the script in CI. Ask the user to confirm first.'),
      w('delete', 'Delete a script in Veriqa.'),
    ],
  },
  {
    name: 'healing',
    description: 'Self-healing of broken locators found in CI failures.',
    commands: [
      r('list', 'Heal events and how many are in each status.'),
      r('get', 'One heal event: candidate locators and the page snapshot.'),
      r('policy', 'How the project handles broken locators.'),
      w('update_policy', 'Change the healing policy (admins only).'),
      x(
        'scan',
        'Look for broken locators in recent CI failures (spends AI budget).',
      ),
      x('analyze', 'Ask the AI again for one event (spends AI budget).'),
      w(
        'approve',
        'Accept a locator and open the pull request with it. Ask the user to confirm first.',
      ),
      w('reject', 'Dismiss a suggestion.'),
      x('verify', 'Run the fixed test in CI. Ask the user to confirm first.'),
    ],
  },
  {
    name: 'visual',
    description:
      'Visual regression checks (screenshots compared with baselines).',
    commands: [
      r('list', 'Snapshots, filtered by review state.'),
      r(
        'get',
        'One snapshot: changed regions (content that changed, or moved by how many pixels) and AI classification.',
      ),
      w(
        'approve',
        'Make the screenshot the new baseline. Ask the user to confirm first.',
      ),
      w('reject', 'Mark it as a defect; the baseline stays.'),
      x('analyze', 'Let the AI classify the changed areas (spends AI budget).'),
      w('ignore_area', 'Ignore an area of this page from now on.'),
      w('delete_ignored_area', 'Compare an ignored area again.'),
    ],
  },
  {
    name: 'visual_site',
    description:
      'The monitored website: pages Veriqa opens itself and compares with their approved screenshots.',
    commands: [
      r('get', 'Watched pages, timer and limits.'),
      r('checks', 'The latest checks, or the progress of one.'),
      w('add_page', 'Watch another page.'),
      w('update_page', 'Change a watched page.'),
      w('delete_page', 'Stop watching a page.'),
      w('schedule', 'Check the website on a timer, or stop doing so.'),
      x('check', 'Capture and compare every page now, in the background.'),
      w('approve_new', 'Approve the pages of a check that have no baseline.'),
    ],
  },
  {
    name: 'pull_requests',
    description: 'GitHub pull requests and their impact analysis.',
    commands: [
      r('list', 'Pull requests with risk and test counts.'),
      r(
        'get',
        'One pull request: what changed, impacted tests, proposed tests, risk factors.',
      ),
      r('settings', 'Whether "veriqa/impact" may block a merge.'),
      w('update_settings', 'Change that (admins only).'),
      w('sync', 'Fetch the open pull requests from GitHub.'),
      x(
        'analyze',
        'Work out risk and affected tests, in the background (spends AI budget). Read them with get.',
      ),
      w('accept_tests', 'Add proposed tests to the project as drafts.'),
      w('reject_tests', 'Dismiss proposed tests.'),
      x(
        'run_tests',
        'Run the affected tests in CI. Ask the user to confirm first.',
      ),
      w('comment', 'Write the analysis on the pull request on GitHub.'),
      w('set_status', 'Write the commit status on GitHub.'),
      w('group', 'Treat it as one change with a pull request elsewhere.'),
      w('ungroup', 'Take it out of its group.'),
    ],
  },
  {
    name: 'repositories',
    description:
      'Repositories of the application that PR Impact reads, and which depends on which.',
    commands: [
      r('list', 'Repositories and their dependencies.'),
      w('suggestions', 'Dependencies found in package.json (admins only).'),
      w('create', 'Add a repository or monorepo folder (admins only).'),
      w('update', 'Change one (admins only).'),
      w('delete', 'Remove one with its dependencies (admins only).'),
      w('add_dependency', 'Declare that one depends on another (admins only).'),
      w('delete_dependency', 'Remove a dependency (admins only).'),
    ],
  },
  {
    name: 'schedules',
    description: 'When the automated tests of a project start on their own.',
    commands: [
      r('list', 'Schedules with their next and last run.'),
      w('create', 'Start the CI workflow at set times.'),
      w('update', 'Change a schedule or switch it off.'),
      w('delete', 'Delete a schedule.'),
      x('run', 'Start a schedule now. Ask the user to confirm first.'),
    ],
  },
  {
    name: 'test_report',
    description: 'The test report a project sends by email and Slack.',
    commands: [
      r('get', 'When and to whom it is sent.'),
      r('preview', 'What a report sent now would say.'),
      w('update', 'Set it up: all of its settings at once.'),
      w('send_test', 'Email it to the connection owner now.'),
    ],
  },
  {
    name: 'analytics',
    description: 'Numbers of the dashboard and of Reports & Analytics.',
    commands: [
      r('overview', 'Totals, trends and recent runs of a project or all.'),
      r('quality', 'Pass rate per suite and the most failing tests.'),
      r('loose_tests', 'Results that belong to no test case.'),
      r(
        'attention',
        'What needs attention: open bugs, my tests and bugs, failing tests, coverage.',
      ),
    ],
  },
  {
    name: 'notifications',
    description: 'Notifications of the connection owner.',
    commands: [
      r('list', 'Notifications and the counts of the sidebar.'),
      r('preferences', 'What the owner is told about, and where.'),
      w('read', 'Mark them as read.'),
      w('update_preferences', 'Change what the owner is told about.'),
    ],
  },
  {
    name: 'explorations',
    description: 'AI Explorer runs that walked through the application.',
    commands: [
      r('list', 'Explorer runs.'),
      r('get', 'One run: steps walked, findings, drafted test cases.'),
      x(
        'start',
        'Let the AI explore a website, in the background (spends AI budget). Ask the user to confirm first. Signing in to the site is only possible in Veriqa itself.',
      ),
      w('stop', 'Stop a running exploration.'),
      w('delete', 'Delete an exploration and its screenshots.'),
      w('report_bug', 'Report a finding as a bug.'),
      w('dismiss', 'Mark a finding as not a problem.'),
      w('restore', 'Bring a dismissed finding back.'),
      w('accept_test', 'Add a drafted test case to the project.'),
    ],
  },
] as const satisfies readonly Tool[];

export type McpToolName = (typeof MCP_TOOLS)[number]['name'];
export type McpCommandOf<T extends McpToolName> = Extract<
  (typeof MCP_TOOLS)[number],
  { name: T }
>['commands'][number]['name'];

export const findTool = (name: string) =>
  (MCP_TOOLS as readonly Tool[]).find((t) => t.name === name);

/** What an admin can switch off: a tool (`tests`) or one of its commands (`tests.delete`). */
export const MCP_SWITCHES: readonly string[] = (
  MCP_TOOLS as readonly Tool[]
).flatMap((t) => [
  t.name,
  ...(t.commands.length > 1
    ? t.commands.map((c) => `${t.name}.${c.name}`)
    : []),
]);

/**
 * The commands of a tool this caller may use: within the permission level, and neither the tool nor
 * the command switched off.
 */
export const allowedCommands = (
  tool: string,
  permission: McpPermission,
  disabled: readonly string[],
): Command[] => {
  const t = findTool(tool);
  if (!t || disabled.includes(t.name)) return [];
  return t.commands.filter(
    (c) =>
      permits(permission, c.access) &&
      !disabled.includes(`${t.name}.${c.name}`),
  );
};
