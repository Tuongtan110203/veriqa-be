export type WorkspacePlanId = 'free' | 'team' | 'business' | 'enterprise';

export interface PlanDefinition {
  id: WorkspacePlanId;
  name: string;
  /** Flat price for the whole workspace per month (any number of editors). */
  monthlyPriceVnd: number | null;
  /** Monthly equivalent when paid yearly (a year costs 10 months). */
  annualMonthlyPriceVnd: number | null;
  minEditors?: number;
  limits: {
    editors: number | null;
    projects: number | null;
    testCases: number | null;
    /** Monthly AI turns (per editor if `aiTurnsPerEditor`, else workspace total). */
    aiTurnsPerMonth: number | null;
    aiTurnsPerEditor: boolean;
    retentionDays: number | null;
    storageBytes: number | null;
  };
  features: {
    core: boolean;
    aiAssistant: boolean;
    integrations: boolean;
    automation: boolean;
    prImpact: boolean;
    selfHealing: boolean;
    visualRegression: boolean;
    aiExplorer: boolean;
    projectRoles: boolean;
    sso: boolean;
  };
}

const GB = 1024 * 1024 * 1024;

/** Plans: a flat price per workspace (not per editor), user's call 2026-12-19. */
export const WORKSPACE_PLANS: Record<WorkspacePlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    monthlyPriceVnd: 0,
    annualMonthlyPriceVnd: 0,
    limits: {
      editors: 3,
      projects: 1,
      testCases: 300,
      aiTurnsPerMonth: 10,
      aiTurnsPerEditor: false,
      retentionDays: 14,
      storageBytes: 1 * GB,
    },
    features: {
      core: true,
      aiAssistant: true,
      integrations: false,
      automation: false,
      prImpact: false,
      selfHealing: false,
      visualRegression: false,
      aiExplorer: false,
      projectRoles: false,
      sso: false,
    },
  },
  team: {
    id: 'team',
    name: 'Team',
    monthlyPriceVnd: 29_000,
    annualMonthlyPriceVnd: 24_167,
    limits: {
      editors: null,
      projects: 10,
      testCases: 5_000,
      aiTurnsPerMonth: 500,
      aiTurnsPerEditor: false,
      retentionDays: 90,
      storageBytes: 20 * GB,
    },
    features: {
      core: true,
      aiAssistant: true,
      integrations: true,
      automation: true,
      prImpact: true,
      selfHealing: false,
      visualRegression: false,
      aiExplorer: false,
      projectRoles: false,
      sso: false,
    },
  },
  business: {
    id: 'business',
    name: 'Business',
    monthlyPriceVnd: 59_000,
    annualMonthlyPriceVnd: 49_167,
    limits: {
      editors: null,
      projects: null,
      testCases: null,
      aiTurnsPerMonth: 2_000,
      aiTurnsPerEditor: false,
      retentionDays: 365,
      storageBytes: 100 * GB,
    },
    features: {
      core: true,
      aiAssistant: true,
      integrations: true,
      automation: true,
      prImpact: true,
      selfHealing: true,
      visualRegression: true,
      aiExplorer: true,
      projectRoles: true,
      sso: false,
    },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    monthlyPriceVnd: null,
    annualMonthlyPriceVnd: null,
    limits: {
      editors: null,
      projects: null,
      testCases: null,
      aiTurnsPerMonth: null,
      aiTurnsPerEditor: false,
      retentionDays: null,
      storageBytes: null,
    },
    features: {
      core: true,
      aiAssistant: true,
      integrations: true,
      automation: true,
      prImpact: true,
      selfHealing: true,
      visualRegression: true,
      aiExplorer: true,
      projectRoles: true,
      sso: true,
    },
  },
};

export const PLAN_ORDER: WorkspacePlanId[] = [
  'free',
  'team',
  'business',
  'enterprise',
];

/** AI turn weight per ai_jobs.kind (matching BILLING.md: chat = 0.2, explorer = 10, others = 1). */
export function aiTurnWeight(kind: string): number {
  if (kind === 'assistant') return 0.2;
  if (kind === 'explorer') return 10;
  return 1;
}

/** Limits a Veriqa admin can set per workspace: a key missing = the plan's, null = unlimited. */
export type LimitOverrides = Partial<
  Record<
    'editors' | 'projects' | 'testCases' | 'aiTurnsPerMonth' | 'storageBytes',
    number | null
  >
>;
export const OVERRIDABLE_LIMITS = [
  'editors',
  'projects',
  'testCases',
  'aiTurnsPerMonth',
  'storageBytes',
] as const;

/** The plan as this workspace has it: its own limits (if an admin set any) over the plan's. */
export function withOverrides(
  plan: PlanDefinition,
  overrides: LimitOverrides | null | undefined,
): PlanDefinition {
  if (!overrides || !Object.keys(overrides).length) return plan;
  const limits = { ...plan.limits };
  for (const key of OVERRIDABLE_LIMITS)
    if (key in overrides) limits[key] = overrides[key] ?? null;
  // a set AI limit is for the whole workspace, not per editor
  if ('aiTurnsPerMonth' in overrides) limits.aiTurnsPerEditor = false;
  return { ...plan, limits };
}
