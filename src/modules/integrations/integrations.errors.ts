import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const IntegrationErrors = {
  slackNotConnected: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'SLACK_NOT_CONNECTED',
      'Slack is not connected for this workspace.',
    ),
  slackFailed: (reason: string) =>
    new AppException(
      HttpStatus.BAD_GATEWAY,
      'SLACK_DELIVERY_FAILED',
      `Slack did not accept the message (${reason}). Check the webhook URL.`,
    ),
};
