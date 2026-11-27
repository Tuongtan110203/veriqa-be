import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A business error. AllExceptionsFilter renders it inside the envelope as
 *   { success: false, error: { code, message, details: { ...extra }, path, timestamp } }
 * Thrown shape before rendering:
 *   { code: 'EMAIL_TAKEN', message: 'An account with…', ...extra }
 * `code` is stable (the FE switches on it); `message` is for display.
 */
export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: string,
    message: string,
    extra: Record<string, unknown> = {},
  ) {
    super({ code, message, ...extra }, status);
  }
}
