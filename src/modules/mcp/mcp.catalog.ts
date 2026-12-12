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
] as const satisfies readonly {
  name: string;
  access: McpPermission;
  description: string;
}[];

export type McpToolName = (typeof MCP_TOOLS)[number]['name'];
export const MCP_TOOL_NAMES: readonly McpToolName[] = MCP_TOOLS.map(
  (t) => t.name,
);
