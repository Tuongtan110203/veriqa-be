-- MCP tools became one tool per kind of data with commands (tests, runs, bugs …, 2026-12-20).
-- Admins' switched-off tools are kept: each old name maps to its new tool or "tool.command".
-- Names that map to nothing are dropped. Data only: no schema change, no db:pull needed.
UPDATE mcp_server_settings s
SET disabled_tools = coalesce(
  (
    SELECT array_agg(DISTINCT m.new_name ORDER BY m.new_name)
    FROM unnest(s.disabled_tools) AS old(name)
    JOIN (
      VALUES
        ('list_projects', 'projects.list'),
        ('create_project', 'projects.create'),
        ('list_suites', 'suites.list'),
        ('search_test_cases', 'tests.list'),
        ('get_test_case', 'tests.get'),
        ('create_test_case', 'tests.create'),
        ('update_test_case', 'tests.update'),
        ('list_executions', 'runs.list'),
        ('get_execution', 'runs.get'),
        ('run_tests', 'runs.trigger_ci'),
        ('analyze_failure', 'failures'),
        ('list_requirements', 'requirements.list'),
        ('get_requirement', 'requirements.get'),
        ('list_bugs', 'bugs.list'),
        ('get_bug', 'bugs.get'),
        ('create_bug', 'bugs.create'),
        ('update_bug_status', 'bugs.update'),
        ('list_scripts', 'scripts.list'),
        ('get_script', 'scripts.get'),
        ('list_heal_events', 'healing.list'),
        ('get_heal_event', 'healing.get'),
        ('list_visual_checks', 'visual.list'),
        ('get_visual_check', 'visual.get'),
        ('list_pull_requests', 'pull_requests.list'),
        ('get_pull_request', 'pull_requests.get'),
        ('list_explorations', 'explorations.list'),
        ('get_exploration', 'explorations.get')
    ) AS m(old_name, new_name) ON m.old_name = old.name
  ),
  '{}'
)
WHERE cardinality(s.disabled_tools) > 0;
