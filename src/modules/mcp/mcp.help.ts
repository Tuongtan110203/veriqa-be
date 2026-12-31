/** What the `help` tool returns: how to address things and chain the tools. */
export const MCP_HELP = {
  ids: {
    project:
      'Every tool except help takes `project`: the project key ("PAY") or id from `projects` list.',
    test: 'Test case code, e.g. "PAY-12" (the number is what counts).',
    run: 'Run number ("12", "#12", "RUN-12") or id.',
    result:
      '`results` address a test inside a run by its case code ("PAY-12"); if the run has it more than once (several browsers), use the result id from `results` list.',
    step: 'Steps are numbered from 1 in the order shown by `results` get.',
    bug: 'Bug code ("BUG-4") or id.',
    requirement: 'Requirement code ("REQ-2") or id.',
    failure: 'Failure cluster code ("FA-3") or id.',
    suite:
      'Suite or folder: name (case-insensitive), path ("e2e/client/auth", or just its end, "client/auth") or id; "none" means no suite. Use the path when several have the same name.',
    run_group:
      'Run group: name, path ("client/auth") or id from `run_groups` list; "none" means in no group.',
    other:
      'Everything else (plans, schedules, screenshots, comments, files …) goes by the id its list or get returns.',
    person: 'People are given by email, "me" (the connection owner) or "none".',
  },
  tests: {
    filters:
      '`tests` list filters: query (title/module/code), suite, status, priority, type, last_result (array), tags (any of), automated, owner. All filters combine with AND.',
    counts:
      'Add count=true for totals only; with group_by (status, priority, type, last_result, automated, suite, owner, tag) you get totals per value. Same on `runs` list (status, kind, environment) and `bugs` list (status, severity, priority, assignee).',
    pages:
      'Lists return { total, page, per_page, items }; per_page is at most 100.',
    statuses:
      'Case status: draft, in_review, active, deprecated. Priority: critical, high, medium, low. Result: passed, failed, blocked, skipped, retest, flaky, not_run.',
    editing:
      'update changes only the fields you give; `steps` and `tags` replace the whole list. bulk_update can add_tags/remove_tags instead.',
  },
  runs: {
    manual:
      'Manual testing: `runs` create (tests: codes, suites: names, or all=true; environment is required) → `results` update / update_step for each test → `runs` complete.',
    evidence:
      'Files for a test of a manual run in progress: `results` attachments_upload (test, files: names, optional step) → send each file to its upload_url within 10 minutes, e.g. curl -sS -F "file=@shot.png" "<upload_url>" → check with `results` get. Up to 25 MB per file and 20 files per test. Needs a client that can run commands or send HTTP requests.',
    groups:
      'Test Executions are sorted into groups and subgroups. `run_groups` create_from_suites makes them after the test suites (kind: manual or automated; default every folder); new CI runs then go into the right group by themselves. Put a run into a group with `runs` create or update (group).',
    results_from_elsewhere:
      'Results of another tool: `runs` import_junit (files: JUnit XML).',
    ci: '`runs` trigger_ci starts the GitHub workflow (suites: names, tags: names, tests: case codes; without them its default tests). It returns the run number; read the results with `runs` get. Always ask the user first.',
    failures:
      '`runs` get lists failed tests with errors. `failures` analyze_run groups them into clusters, `failures` get reads one; analysis calls the AI and spends budget.',
  },
  bugs: {
    lifecycle:
      'Bug status: open → in_progress → resolved → closed (or rejected); resolution is set when resolved/closed/rejected. severity and priority: critical, high, medium, low.',
    link: 'Give `test` (a case code) when creating a bug to link it to that test case; with `run` the error, steps and evidence of that run come along. `failure` (FA-3) and `snapshot` work the same way. `bugs` draft shows what would be filled in.',
    evidence:
      '`bugs` attachments_upload works like the one of `results`: one upload link per file.',
  },
  workflows: {
    coverage:
      'Which tests cover a feature: `tests` list with query or tags, or `requirements` get for linked tests.',
    from_spec:
      'From a spec: `requirements` create (text) → `requirements` analyze → `tests` bulk_create → `requirements` link.',
    triage:
      'Why did CI fail: `runs` list (kind automated) → `runs` get → `failures` analyze_run → `bugs` create.',
    generate_tests:
      'Let the AI write tests: `requirements` generate → generations (until succeeded) → review_generated. As Playwright code: `scripts` generate → job → approve → open_pull_request.',
    organise:
      '`suites` create (kind: folder or suite, parent) for test cases; `run_groups` for runs; `test_plans` for releases.',
    pull_request:
      '`pull_requests` sync → analyze → get (until analysed) → accept_tests → run_tests.',
  },
  only_in_veriqa: {
    note: 'Not possible here, a person does it in Veriqa: connecting GitHub, Slack, Notion, Jira or Testomat.io and their keys, members and roles, billing, passwords, deleting a project or workspace, emptying the bin.',
  },
};
