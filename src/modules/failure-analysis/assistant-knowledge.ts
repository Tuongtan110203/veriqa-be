import { PLAN_ORDER, WORKSPACE_PLANS } from '../workspaces/plans';

/**
 * Full product knowledge embedded in Veriqa Assistant prompts:
 * - Landing page positioning & public pages
 * - Complete screen/route directory of the platform
 * - Billing plans & pricing (synced directly from WORKSPACE_PLANS)
 * - Roles & permissions matrix (workspace + per-project)
 * - Setup guides & operational behavior across every module
 */
export function buildVeriqaKnowledge() {
  return {
    productOverview: {
      name: 'Veriqa',
      tagline: 'Your AI-Powered QA Engineering Platform',
      positioning:
        'An end-to-end AI QA platform unifying requirements analysis, AI test generation, test management (Classic & BDD), automated Playwright scripts, CI/CD executions, failure classification (RCA), self-healing locators, PR impact analysis, visual regression, autonomous AI Explorer, bugs, analytics, and MCP server integration.',
      publicPages: {
        '/': 'Landing page — hero live workflow stage (requirements → generated test cases → runs → self-healing → analytics), bento feature showcase (Test Generation, Playwright Automation, Failure Analysis/RCA, Self-Healing Locators, GitHub PR Impact, MCP Server), interactive workflow sandbox, pricing overview, CTA & footer.',
        '/docs':
          'Product documentation guides (EN & VI): Quickstart, Writing requirements AI can analyze, Tuning AI test generation, Playwright script conventions, Connecting CI (GitHub Actions / GitLab), Understanding AI failure classification.',
        '/status':
          'Live platform status page (API, database, email delivery health).',
        '/contact': 'Contact & support page.',
        '/terms': 'Terms of Service.',
        '/privacy': 'Privacy Policy.',
        '/share/run/[token]':
          'Public read-only shared test run report page (accessible via share link without login).',
      },
      authPages: {
        '/register':
          'Sign up with work email (6-digit email OTP verification) or Google/Microsoft OAuth. Supports Cloudflare Turnstile human check when enabled.',
        '/login':
          'Sign in with email/password, Google/Microsoft OAuth, or SSO.',
        '/verify-email':
          '6-digit OTP email verification step after registration.',
        '/forgot-password':
          'Request password reset email link. Supports Cloudflare Turnstile human check when enabled.',
        '/reset-password': 'Set a new password from an emailed reset token.',
        '/onboarding': 'Create your first workspace after verifying email.',
        '/invite': 'Accept a workspace invitation link.',
        '/oauth/authorize':
          'OAuth consent screen for connecting MCP clients (admins only).',
      },
    },
    screenDirectory: {
      '/dashboard':
        'Workspace overview: key stat tiles, project health/pass rates, trends, recent runs, and insights.',
      '/projects':
        'Create, edit, archive, delete projects; view pass rate, sparkline trend, last run status, and manage per-project member roles/visibility.',
      '/requirements':
        'Upload PDF/DOCX/TXT/MD requirement documents or import/sync from Notion. Run AI analysis to extract testable requirements & acceptance criteria, then generate test cases.',
      '/test-generator':
        'Generate structured test cases (positive, negative, boundary, security, decision table, equivalence partitioning, state transition, error guessing) from requirements; review, edit, accept, or reject AI suggestions.',
      '/test-cases':
        'Full test case management: folder/suite tree, Table & Classic/BDD views, search/filter/sort, tags, priorities, revisions/history, traceability (linked requirements & Playwright scripts), CSV/Excel/Markdown import & export, direct Testomat.io import (saved encrypted keys per project), Delete all in No suite, and Archive (soft-deleted cases excluded from counts, restorable or permanently emptied).',
      '/shared-steps':
        'Reusable shared step templates referenced across multiple test cases.',
      '/test-plans':
        'Organize test cases into test plans and run groups for structured manual or regression execution.',
      '/executions':
        'Create, run, and inspect manual and automated CI/CD test runs (`/executions/[id]`), filter results, record custom statuses, view attachments/traces/screenshots, and create shareable read-only links. Import JUnit XML results of any test tool (Cypress, Jest, pytest, Maven…) by upload or with curl from CI. Schedules & report (Team plan): start the GitHub workflow at set times, and a test report by email/Slack (new failures, still failing, fixed).',
      '/bugs':
        'Bug tracker linked to runs/failures/AI Explorer findings (`/bugs/[id]`): status workflow (open, in_progress, resolved, closed, rejected), resolution types, comments, assignees, and Slack alerts.',
      '/failure-analysis':
        'AI Failure Analysis (RCA): clusters failed CI results, classifies root cause (product_bug, test_script_issue, environment, flaky_timing, test_data), lets humans confirm classification, tracks investigation ticks, and hosts Veriqa Assistant.',
      '/automation':
        'Generate Playwright spec scripts from test cases (≤ 10 cases per spec), preview syntax-highlighted code, track script statuses, and open GitHub pull requests.',
      '/pull-requests':
        'PR Impact Analysis: sync/analyze open GitHub PRs, view AI diff analysis (changed behaviors, covered existing tests + measured coverage via veriqa-coverage.json, proposed new draft test cases), run affected tests via workflow_dispatch, comment on PR, and set commit status veriqa/impact.',
      '/self-healing':
        'Self-Healing Locators: scan failed CI results (last 14 days) for missing locators, propose safe single getBy.../locator(...) fixes checked against Playwright error-context.md snapshots, configure policy (off | suggest | auto_apply), and approve to open a PR (never auto-merges).',
      '/visual-regression':
        'Visual Regression: compare CI screenshots (<name>.visual.png) or Monitored Website captures (Veriqa Playwright browser, optional encrypted login, hourly/daily/weekly schedules) against approved baselines; approve/reject diffs, add ignored regions, and run AI region classification.',
      '/ai-explorer':
        'Autonomous AI Explorer: opens a target URL with Playwright and explores safely (same-origin only, blocks destructive/payment/logout/DELETE actions, never stores/sends test passwords to AI). Converts findings to bugs and flows to draft test cases tagged ai-explorer.',
      '/analytics':
        'Workspace & project quality analytics: pass rates, flaky trends, automation coverage, failure classifications, and execution metrics.',
      '/settings':
        'Workspace & project settings: profile, workspace members & invitations, roles & permissions, Plan & Billing (live usage meters + plan comparison), Integrations (GitHub, Slack, Notion), API Tokens, MCP OAuth, Notifications (in-app + email prefs), and rated AI Assistant feedback (admins).',
      '/settings/billing/checkout':
        'Plan upgrade checkout flow (supports bank transfer / SePay VietQR payment when configured).',
    },
    plans: PLAN_ORDER.map((id) => {
      const p = WORKSPACE_PLANS[id];
      return {
        id: p.id,
        name: p.name,
        monthlyPriceVnd: p.monthlyPriceVnd,
        annualMonthlyPriceVnd: p.annualMonthlyPriceVnd,
        limits: {
          editors: p.limits.editors ?? 'unlimited',
          projects: p.limits.projects ?? 'unlimited',
          testCases: p.limits.testCases ?? 'unlimited',
          aiTurnsPerMonth: p.limits.aiTurnsPerMonth ?? 'unlimited',
          retentionDays: p.limits.retentionDays ?? 'unlimited',
          storageGb:
            p.limits.storageBytes !== null
              ? Math.round(p.limits.storageBytes / (1024 * 1024 * 1024))
              : 'unlimited',
        },
        enabledFeatures: Object.entries(p.features)
          .filter(([, enabled]) => enabled)
          .map(([k]) => k),
      };
    }),
    aiTurnWeights: {
      assistantChat: 0.2,
      aiExplorer: 10,
      otherAiJobs: 1,
    },
    rolesAndPermissions: {
      hierarchy: 'owner > admin > member > viewer',
      owner: [
        'Full workspace control (everything admin can do).',
        'Manage billing/plan, delete workspace, manage workspace ownership.',
        'Always sees every project in the workspace.',
      ],
      admin: [
        'Invite/remove workspace members and change member/viewer/admin roles (cannot manage owner).',
        'Connect workspace integrations (GitHub, Slack, Notion), manage API tokens & MCP OAuth.',
        'Create/delete projects, configure project settings, healing auto-scan, and view rated assistant feedback.',
        'Set per-project roles (member/viewer/none to hide a project) on Business/Enterprise plans.',
        'Always sees every project in the workspace.',
      ],
      member: [
        'Full QA work on visible projects: create/edit/delete/restore test cases & suites, import CSV/Excel/Markdown/Testomat.io, manage Archive.',
        'Upload/analyze requirements, generate & accept AI test cases, create/run test plans & executions, create/update bugs.',
        'Generate automation scripts, run PR Impact analysis, Visual Regression checks, Self-Healing scans, and AI Explorer.',
        'Chat with Veriqa Assistant and rate answers.',
      ],
      viewer: [
        'Read-only access to visible projects: browse test cases, suites, requirements, runs, analytics, visual diffs, bugs, and PR Impact.',
        'Cannot create, edit, delete, import, trigger runs, or chat with Veriqa Assistant (to protect AI budget).',
      ],
      perProjectRoles:
        'Admins/owners can override member/viewer role per project, or set role="none" to completely hide a project from that user (returns 404 on project routes).',
    },
    setupGuides: {
      quickstart: [
        '1. Create a project in Projects (/projects).',
        '2. Go to Requirements (/requirements) -> upload PDF/DOCX/TXT/MD or import from Notion.',
        '3. Click Analyze so AI extracts testable requirements & acceptance criteria.',
        '4. Generate test cases (/test-generator) -> review and accept them into suites.',
        '5. Create a Test Plan / Execution run (/test-plans, /executions) or connect CI/CD to report automated results.',
      ],
      testomatImport: [
        '1. Go to Test Cases (/test-cases) -> Import -> select Testomat.io.',
        '2. Enter Testomat.io Project ID (e.g. savoy-3e4f3) and API Token once (saved encrypted per project; automatically reused next time).',
        '3. Browse the suite tree and select folders or individual suites.',
        '4. Options: Include child suites (auto-select nested suites), Preserve folder hierarchy (recreate folder/suite tree), Target suite in Veriqa, Initial case status (draft/active).',
        '5. Click Import. Use "Disconnect / change key" to switch project or token.',
      ],
      archiveAndDelete: [
        'Deleting a test case, deleting a suite (also soft-deletes sub-suites and all cases inside), or clicking "Delete all" inside "No suite" moves cases to Archive (soft-delete).',
        'Archived cases are excluded from All tests, suite counts, overviews, summaries, and analytics.',
        'Open Test Cases -> Archive to Restore individual cases, Restore all visible cases, or permanently Empty archive.',
      ],
      ciCdAndGitHub: [
        '1. Connect GitHub in Settings -> Integrations.',
        '2. Create an API token in Settings -> API Tokens and save VERIQA_TOKEN and VERIQA_PROJECT_ID in GitHub Actions / GitLab CI secrets.',
        '3. Configure the Playwright reporter to upload results, optional veriqa-coverage.json (measured PR Impact), and <name>.visual.png screenshots (Visual Regression).',
        '4. Optional webhook: POST /webhooks/github/:projectId for automatic PR Impact analysis.',
      ],
      prImpact: [
        'Sync or open a PR via GitHub connection -> click Analyze.',
        'AI reads the diff, identifies impacted behaviors, matches covered existing tests (plus measured coverage via veriqa-coverage.json), and proposes new draft test cases.',
        'Supports running affected tests, posting/updating a PR comment, and writing commit status veriqa/impact.',
      ],
      visualRegression: [
        'Mode 1 (CI): Attach screenshots named <name>.visual.png in Playwright runs.',
        'Mode 2 (Monitored website): Add target URLs in Visual Regression (optional encrypted test login) and run Check now or schedule hourly/daily/weekly.',
        'Approve/reject diffs, define ignored regions, and run AI region classification (regression / intentional / noise).',
      ],
      selfHealing: [
        'Scan failed CI results (last 14 days) with missing-locator errors.',
        'AI suggests safe single getBy.../locator(...) replacements verified against Playwright error-context.md snapshot.',
        'Policies: off | suggest | auto_apply. Approving opens a branch + PR with the fix (never auto-merges).',
      ],
      aiExplorer: [
        'Veriqa opens a target URL with Playwright and autonomously explores up to step/time limits.',
        'Guardrails: same-origin only, blocks destructive/payment/logout actions, blocks DELETE requests, never stores or sends test passwords to AI.',
        'Convert findings into bugs or explored flows into draft test cases tagged ai-explorer.',
      ],
      mcpAndOAuth: [
        'Admins can create API tokens or authorize MCP clients (Claude Code, Cursor, etc.) via OAuth (/oauth/authorize).',
      ],
      notificationsAndSlack: [
        'In-app bell updates every 30s; per-event email notifications are off by default (Settings -> Notifications).',
        'Connect Slack webhook in Settings -> Integrations for failed run alerts; switch on "Also send passed runs" there to post passed runs too. "Also send when a scheduled run starts" (on by default) posts when a schedule starts its tests; a scheduled run that could not start is always posted.',
      ],
      securityAndAuth: [
        'Email/password auth with 6-digit OTP email verification, Google & Microsoft OAuth SSO, and optional Cloudflare Turnstile human check on /register and /forgot-password.',
      ],
      analyticsAndTraffic: [
        'Veriqa has in-app QA Analytics (/analytics) for pass rates, flaky tests, and coverage; optional Google Analytics (GA4) can be enabled on the website via NEXT_PUBLIC_GA_ID.',
      ],
    },
  };
}
