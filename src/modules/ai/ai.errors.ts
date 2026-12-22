import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const AiErrors = {
  /** No provider has a key on this server. */
  notConfigured: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'AI_NOT_CONFIGURED',
      'AI is coming soon. You can analyze this document as soon as AI is switched on.',
    ),
  budgetExceeded: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'AI_BUDGET_EXCEEDED',
      'This workspace has reached its AI limit for this month. It resets on the 1st.',
    ),
  modelNotAvailable: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'AI_MODEL_NOT_AVAILABLE',
      'The selected AI model is not available on this server.',
    ),
  modelPlanLocked: (modelLabel: string, minPlan: string) =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'AI_MODEL_PLAN_LOCKED',
      `${modelLabel} requires the ${minPlan} plan or higher.`,
      { minPlan },
    ),
};
