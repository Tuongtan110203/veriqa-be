import {
  missingWorkflowParts,
  workflowTemplate,
} from '../src/modules/executions/workflow-setup';

const parts = (yaml: string) => missingWorkflowParts(yaml).map((p) => p.part);
const code = (yaml: string, part: string) =>
  missingWorkflowParts(yaml).find((p) => p.part === part)?.code ?? '';

describe('what an existing workflow lacks', () => {
  it('nothing in our own template, with either line ending', () => {
    const own = workflowTemplate('main');
    expect(parts(own)).toEqual([]);
    expect(parts(own.replace(/\n/g, '\r\n'))).toEqual([]);
  });

  it.each([
    ['empty', ''],
    ['push only', 'on: push\njobs: {}\n'],
    ['short form', 'on: [push, workflow_dispatch]\njobs: {}\n'],
    [
      'the word only in an expression or a comment',
      "on: push\n# workflow_dispatch:\nif: github.event_name == 'workflow_dispatch'\n",
    ],
    ['everything commented out', workflowTemplate('main').replace(/^/gm, '# ')],
  ])('all of it: %s', (_, yaml) => {
    expect(parts(yaml)).toEqual(['inputs', 'command', 'secrets']);
  });

  it('names only the missing inputs and secrets', () => {
    const yaml = `on:
  workflow_dispatch:
    inputs:
      module:
        default: smoke

      spec:
        default: ""
jobs:
  test:
    project: x
    env:
      SPEC: \${{ inputs.spec }}
      VERIQA_API_URL: https://api.example.com
      VERIQA_API_TOKEN: \${{ secrets.VERIQA_API_TOKEN }}
`;
    const inputs = code(yaml, 'inputs');
    expect(inputs).toContain('      grep:');
    expect(inputs).toContain('      project:');
    expect(inputs).not.toContain('spec:');
    expect(code(yaml, 'command')).toBe(
      [
        'env:',
        '  GREP: ${{ inputs.grep }}',
        '  PROJECT: ${{ inputs.project }}',
        'run: |',
        '  npx playwright test \\',
        '    ${GREP:+--grep "$GREP"} \\',
        '    ${PROJECT:+--project="$PROJECT"}',
      ].join('\n'),
    );
    expect(code(yaml, 'secrets')).toBe(
      'env:\n  VERIQA_PROJECT_ID: ${{ secrets.VERIQA_PROJECT_ID }}',
    );
  });
});
