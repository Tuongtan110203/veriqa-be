import { PLAN_ORDER, WORKSPACE_PLANS } from '../workspaces/plans';

/**
 * Product knowledge embedded in Veriqa Assistant prompts:
 * billing plans (from WORKSPACE_PLANS), roles/permissions, and setup/how-to docs.
 */
export function buildVeriqaKnowledge() {
  return {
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
        '1. Create a project in Projects.',
        '2. Go to Requirements -> upload PDF/DOCX/TXT/MD or import from Notion.',
        '3. Click Analyze so AI extracts testable requirements & acceptance criteria.',
        '4. Generate test cases -> review and accept them into suites.',
        '5. Create a Test Plan / Execution run or connect CI/CD to report automated results.',
      ],
      testomatImport: [
        '1. Go to Test Cases -> Import -> select Testomat.io.',
        '2. Enter Testomat.io Project ID (e.g. savoy-3e4f3) and API Token once (saved encrypted per project; reuse automatically on future visits).',
        '3. Pick folders or individual suites from the tree.',
        '4. Choose options: Include child suites (auto-select nested suites), Preserve folder hierarchy (recreate folder/suite tree), Target suite in Veriqa, Initial case status (draft/active).',
        '5. Click Import. Use "Disconnect / change key" if you need to switch project or token.',
      ],
      archiveAndDelete: [
        'Deleting a test case, deleting a suite (also soft-deletes sub-suites and all cases inside), or clicking "Delete all" inside "No suite" moves cases to Archive (soft-delete).',
        'Archived test cases are excluded from All tests, suite counts, overviews, summaries, and analytics.',
        'Open Test Cases -> Archive to Restore single cases, Restore all visible cases, or permanently Empty archive.',
      ],
      ciCdAndGitHub: [
        '1. Connect GitHub in Settings / Integrations.',
        '2. Create an API token in Settings -> API Tokens and save VERIQA_TOKEN and VERIQA_PROJECT_ID in GitHub Actions / GitLab CI secrets.',
        '3. Configure the Playwright reporter to upload results, optional veriqa-coverage.json (for measured PR Impact), and <name>.visual.png screenshots (for Visual Regression).',
        '4. Optional webhook: POST /webhooks/github/:projectId for automatic PR Impact analysis.',
      ],
      prImpact: [
        'Sync or open a PR via GitHub connection -> click Analyze.',
        'AI reads the diff, identifies impacted behaviors, matches covered existing tests (plus measured coverage via veriqa-coverage.json), and proposes new draft test cases.',
        'Supports posting/updating PR comment and commit status veriqa/impact.',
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
        'In-app bell updates every 30s; per-event email notifications are off by default (configure in Settings -> Notifications).',
        'Connect Slack webhook in Settings -> Integrations to receive failed run alerts.',
      ],
      securityAndAuth: [
        'Email/password auth with 6-digit email OTP verification, optional Google & Microsoft OAuth SSO, and optional Cloudflare Turnstile human verification on /register and /forgot-password.',
      ],
    },
  };
}
