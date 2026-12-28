/** The workflow of a repository that has none yet. */
export const workflowTemplate = (
  defaultBranch: string,
) => `name: Playwright Tests
# the name the run has in Veriqa; empty = GitHub's own
run-name: \${{ inputs.run_name }}

on:
  push:
    branches: [${defaultBranch}]
  pull_request:
  workflow_dispatch:
    inputs:
      spec:
        description: "Run only this spec file"
        required: false
        default: ""
      grep:
        description: "Filter tests by tag or title (e.g. SD123587)"
        required: false
        default: ""
      project:
        description: "Run only this Playwright project (browser)"
        required: false
        default: ""
      run_name:
        description: "Name of the run"
        required: false
        default: ""

jobs:
  e2e:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - name: Run Playwright tests
        env:
          CI: "true"
          SPEC: \${{ inputs.spec }}
          GREP: \${{ inputs.grep }}
          PROJECT: \${{ inputs.project }}
          VERIQA_API_URL: \${{ secrets.VERIQA_API_URL }}
          VERIQA_API_TOKEN: \${{ secrets.VERIQA_API_TOKEN }}
          VERIQA_PROJECT_ID: \${{ secrets.VERIQA_PROJECT_ID }}
        run: |
          npx playwright test \\
            \${SPEC:+"$SPEC"} \\
            \${PROJECT:+--project="$PROJECT"} \\
            \${GREP:+--grep "$GREP"}
`;

const INPUTS = {
  spec: 'Run only this spec file',
  grep: 'Filter tests by tag or title',
  project: 'Run only this Playwright project (browser)',
} as const;
type Input = keyof typeof INPUTS;
const NAMES = Object.keys(INPUTS) as Input[];
const SECRETS = ['VERIQA_API_URL', 'VERIQA_API_TOKEN', 'VERIQA_PROJECT_ID'];

const ARGUMENTS: Record<Input, string> = {
  spec: '${SPEC:+"$SPEC"}',
  project: '${PROJECT:+--project="$PROJECT"}',
  grep: '${GREP:+--grep "$GREP"}',
};

export type WorkflowPart = {
  part: 'inputs' | 'command' | 'secrets';
  /** the lines to add */
  code: string;
};

/** The lines under `workflow_dispatch:`, or null when the workflow cannot be started by hand at all. */
function dispatchBlock(lines: string[]): string[] | null {
  const at = lines.findIndex((l) =>
    /(^|[\s,[])workflow_dispatch(\s*[:,\]]|\s*$)/.test(l),
  );
  if (at < 0) return null;
  const indent = (l: string) => l.length - l.trimStart().length;
  const block: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.trim()) continue;
    if (indent(line) <= indent(lines[at])) break;
    block.push(line);
  }
  return block;
}

/** What an existing workflow lacks to be run from Veriqa and to report back, as lines to add by hand. */
export function missingWorkflowParts(yaml: string): WorkflowPart[] {
  const lines = yaml.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));
  const text = lines.join('\n');
  const dispatch = dispatchBlock(lines);
  const parts: WorkflowPart[] = [];

  const undeclared = NAMES.filter(
    (n) => !dispatch?.some((l) => new RegExp(`^\\s+${n}\\s*:`).test(l)),
  );
  if (undeclared.length)
    parts.push({
      part: 'inputs',
      code: [
        'on:',
        '  workflow_dispatch:',
        '    inputs:',
        ...undeclared.flatMap((n) => [
          `      ${n}:`,
          `        description: "${INPUTS[n]}"`,
          '        required: false',
          '        default: ""',
        ]),
      ].join('\n'),
    });

  const unused = NAMES.filter(
    (n) => !new RegExp(`inputs\\.${n}\\b`).test(text),
  );
  if (unused.length)
    parts.push({
      part: 'command',
      code: [
        'env:',
        ...unused.map((n) => `  ${n.toUpperCase()}: \${{ inputs.${n} }}`),
        'run: |',
        '  npx playwright test \\',
        unused.map((n) => `    ${ARGUMENTS[n]}`).join(' \\\n'),
      ].join('\n'),
    });

  const secrets = SECRETS.filter((n) => !text.includes(n));
  if (secrets.length)
    parts.push({
      part: 'secrets',
      code: [
        'env:',
        ...secrets.map((n) => `  ${n}: \${{ secrets.${n} }}`),
      ].join('\n'),
    });
  return parts;
}
