import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const TestScheduleErrors = {
  /** Also used when the schedule belongs to another project. */
  notFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'TEST_SCHEDULE_NOT_FOUND',
      'Schedule not found.',
    ),
  tooMany: (max: number) =>
    new AppException(
      HttpStatus.CONFLICT,
      'TEST_SCHEDULE_LIMIT',
      `A project can have at most ${max} schedules.`,
      { max },
    ),
  oneSelection: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'TEST_SCHEDULE_ONE_SELECTION',
      'Choose suites or a tag, not both.',
    ),
  suiteNotFound: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'TEST_SCHEDULE_SUITE_NOT_FOUND',
      'One of the chosen suites is not in this project any more. Choose again.',
    ),
  nobodyToTell: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'TEST_REPORT_NO_RECIPIENT',
      'Choose at least one person or Slack to send the report to.',
    ),
  recipientNotMember: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'TEST_REPORT_RECIPIENT_NOT_MEMBER',
      'The report can only be sent to people who can open this project.',
    ),
};
