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

const r = (name: string, description: string): Command => ({
  name,
  access: 'read',
  description,
});
const x = (name: string, description: string): Command => ({
  name,
  access: 'run',
  description,
});
const w = (name: string, description: string): Command => ({
  name,
  access: 'write',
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
      w('create', 'Create a project (workspace admins only).'),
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
      w('create', 'Create a test case (a draft unless `status` is given).'),
      w('update', 'Change a test case. Given `steps` or `tags` replace all.'),
      w('delete', 'Move a test case to the bin (it can be restored).'),
      w('restore', 'Bring a deleted test case back.'),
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
    name: 'runs',
    description:
      'Test runs of a project, manual and CI. Mark the tests inside a run with the `results` tool.',
    commands: [
      r('list', 'Find runs (filters, pagination, or counts).'),
      r(
        'get',
        'One run: its counts and its failed or blocked tests with errors.',
      ),
      w(
        'create',
        'Start a manual run from test case codes, suites, or all active test cases.',
      ),
      w('update', 'Change the name, description, environment or build.'),
      w('complete', 'Finish a manual run (it becomes read-only).'),
      w('reopen', 'Reopen a completed manual run.'),
      w(
        'rerun',
        'New manual run with the failed, blocked and retest tests of this one.',
      ),
      w('delete', 'Delete a run (its creator or an admin).'),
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
      w(
        'attachments_upload',
        'Attach evidence files (screenshots, videos, logs) to a test of a manual run: returns a one-time upload link per file, to send the file to.',
      ),
    ],
  },
  {
    name: 'requirements',
    description:
      'Requirement documents of a project, their acceptance criteria and the test cases covering them.',
    commands: [
      r('list', 'Requirement documents with how much of them is covered.'),
      r('get', 'Summary, acceptance criteria and linked test cases.'),
      w('create', 'Add a requirement from text (Markdown).'),
      w('update', 'Rename a requirement or set its module.'),
      w(
        'link',
        'Link a test case to a requirement, optionally to some of its criteria.',
      ),
      w('unlink', 'Remove a test case from a requirement.'),
      x(
        'analyze',
        'Let the AI read the requirement and list its acceptance criteria (spends AI budget).',
      ),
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
      w('create', 'Report a bug.'),
      w(
        'update',
        'Change status, resolution, severity, priority, assignees, versions or text.',
      ),
      w('delete', 'Delete a bug.'),
      w('comment', 'Comment on a bug.'),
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
    ],
  },
  {
    name: 'healing',
    description: 'Self-healing of broken locators found in CI failures.',
    commands: [
      r('list', 'Heal events and how many are in each status.'),
      r('get', 'One heal event: candidate locators and the page snapshot.'),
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
    ],
  },
  {
    name: 'explorations',
    description: 'AI Explorer runs that walked through the application.',
    commands: [
      r('list', 'Explorer runs.'),
      r('get', 'One run: steps walked, findings, drafted test cases.'),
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
