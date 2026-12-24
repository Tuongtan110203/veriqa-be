import { SetMetadata } from '@nestjs/common';
import {
  type PlanDefinition,
  WORKSPACE_PLANS,
  type WorkspacePlanId,
} from './plans';

/** A feature a plan switches on or off (`PlanDefinition.features`). */
export type PlanFeature = keyof PlanDefinition['features'];

export const REQUIRED_FEATURE = 'requiredPlanFeature';

/**
 * Routes under /projects/:projectId that only some plans include. ProjectAccessGuard reads it
 * after the membership check (non-members still get 404) and answers 403 PLAN_FEATURE_REQUIRED.
 */
export const RequireFeature = (feature: PlanFeature) =>
  SetMetadata(REQUIRED_FEATURE, feature);

const PLAN_ORDER: WorkspacePlanId[] = [
  'free',
  'team',
  'business',
  'enterprise',
];

/** The cheapest plan that includes the feature (what to upgrade to). */
export function lowestPlanWith(feature: PlanFeature): PlanDefinition {
  const id =
    PLAN_ORDER.find((p) => WORKSPACE_PLANS[p].features[feature]) ??
    'enterprise';
  return WORKSPACE_PLANS[id];
}

/** Human names used in the error message. */
export const FEATURE_NAME: Record<PlanFeature, string> = {
  core: 'Test management',
  aiAssistant: 'AI assistant',
  integrations: 'Integrations',
  automation: 'Automation Scripts',
  prImpact: 'PR Impact Analysis',
  selfHealing: 'Self-Healing',
  visualRegression: 'Visual Regression',
  aiExplorer: 'AI Explorer',
  projectRoles: 'Per-project roles',
  sso: 'Single sign-on',
};
