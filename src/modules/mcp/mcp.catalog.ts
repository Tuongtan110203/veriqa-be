import { mcpPermission } from '../../db/schema';

export type McpPermission = (typeof mcpPermission.enumValues)[number];

/** read < run < write; a higher level includes the lower ones. */
const RANK: Record<McpPermission, number> = { read: 0, run: 1, write: 2 };

export const permits = (granted: McpPermission, needed: McpPermission) =>
  RANK[granted] >= RANK[needed];

export const lowestPermission = (...levels: McpPermission[]) =>
  levels.reduce((a, b) => (RANK[a] <= RANK[b] ? a : b));

export const MCP_TOOLS = [
  {
    name: 'list_projects',
    access: 'read',
    description: 'List the projects this connection can see.',
  },
  {
    name: 'search_test_cases',
    access: 'read',
    description:
      'Find test cases of a project by text, tag, priority or last result.',
  },
  {
    name: 'get_test_case',
    access: 'read',
    description: 'Preconditions, steps and expected results of one test case.',
  },
  {
    name: 'list_executions',
    access: 'read',
    description: 'Recent test runs of a project with their counts.',
  },
  {
    name: 'get_execution',
    access: 'read',
    description: 'One run and its failed tests, with error messages.',
  },
  {
    name: 'analyze_failure',
    access: 'read',
    description:
      'Failure clusters and their root-cause analysis (evidence vs. hypotheses). ' +
      'Runs the AI for a cluster that has no analysis yet, if the connection may run.',
  },
  {
    name: 'run_tests',
    access: 'run',
    description:
      "Start the project's GitHub Actions test workflow. Ask the user to confirm first.",
  },
  {
    name: 'create_test_case',
    access: 'write',
    description: 'Create a draft test case in a project.',
  },
  {
    name: 'update_test_case',
    access: 'write',
    description:
      'Update an existing test case (title, preconditions, priority, status, steps or tags).',
  },
  {
    name: 'create_project',
    access: 'write',
    description: 'Create a new project in the workspace (admin+ only).',
  },
  {
    name: 'list_requirements',
    access: 'read',
    description: 'List uploaded or Notion requirement documents in a project.',
  },
  {
    name: 'get_requirement',
    access: 'read',
    description:
      'Read a requirement document summary, acceptance criteria and linked test cases.',
  },
  {
    name: 'list_bugs',
    access: 'read',
    description:
      'List bugs in a project, optionally filtered by status, severity or search query.',
  },
  {
    name: 'get_bug',
    access: 'read',
    description:
      'Read a bug report with its reproduction steps, status and comments.',
  },
  {
    name: 'create_bug',
    access: 'write',
    description: 'Report a new bug in a project.',
  },
  {
    name: 'update_bug_status',
    access: 'write',
    description: 'Update the status and optional resolution of a bug.',
  },
  {
    name: 'list_scripts',
    access: 'read',
    description: 'List generated Playwright automation scripts of a project.',
  },
  {
    name: 'list_heal_events',
    access: 'read',
    description:
      'List self-healing locator events and status counts of a project.',
  },
  {
    name: 'get_heal_event',
    access: 'read',
    description:
      'Read a self-healing event with candidate locators and DOM snapshot excerpt.',
  },
  {
    name: 'list_suites',
    access: 'read',
    description: 'List test suites and folders in a project.',
  },
  {
    name: 'get_script',
    access: 'read',
    description:
      'Read a generated Playwright automation script and its support files.',
  },
  {
    name: 'list_visual_checks',
    access: 'read',
    description: 'List visual regression snapshots of a project.',
  },
  {
    name: 'get_visual_check',
    access: 'read',
    description:
      'Read a visual regression snapshot with diff regions and AI classifications.',
  },
  {
    name: 'list_pull_requests',
    access: 'read',
    description:
      'List GitHub pull requests and their risk/impact analysis in a project.',
  },
  {
    name: 'get_pull_request',
    access: 'read',
    description:
      'Read pull request impact analysis: changed files, impacted tests and proposed tests.',
  },
  {
    name: 'list_explorations',
    access: 'read',
    description: 'List AI Explorer runs of a project.',
  },
  {
    name: 'get_exploration',
    access: 'read',
    description:
      'Read an AI Explorer session with walked steps, findings and drafted test cases.',
  },
] as const satisfies readonly {
  name: string;
  access: McpPermission;
  description: string;
}[];

export type McpToolName = (typeof MCP_TOOLS)[number]['name'];
export const MCP_TOOL_NAMES: readonly McpToolName[] = MCP_TOOLS.map(
  (t) => t.name,
);
