import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const FailureAnalysisErrors = {
  clusterNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'CLUSTER_NOT_FOUND',
      'Failure cluster not found.',
    ),
  runNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'RUN_NOT_FOUND',
      'Test run not found.',
    ),
  caseNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'TEST_CASE_NOT_FOUND',
      'Test case not found.',
    ),
  assigneeNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'ASSIGNEE_NOT_FOUND',
      'Assignee is not a member of this workspace.',
    ),
  messageNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'ASSISTANT_MESSAGE_NOT_FOUND',
      'That answer is not one of yours.',
    ),
  assistantFailed: (message: string) =>
    new AppException(HttpStatus.BAD_GATEWAY, 'AI_FAILED', message),
  conversationNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'CONVERSATION_NOT_FOUND',
      'Assistant conversation not found.',
    ),
  actionNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'ASSISTANT_ACTION_NOT_FOUND',
      'Assistant action not found.',
    ),
  actionNotPending: (status: string) =>
    new AppException(
      HttpStatus.CONFLICT,
      'ASSISTANT_ACTION_NOT_PENDING',
      `This action was already ${status}.`,
    ),
};
