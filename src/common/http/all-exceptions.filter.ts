import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppException } from '../app.exception';
import { reportSystemEvent } from '../system-events';
import type { ApiFailure } from './api-response';

/** Code for HttpExceptions thrown by Nest or libraries (not by our AppException). */
const CODE_BY_STATUS: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'RATE_LIMITED',
};

const MESSAGE_BY_CODE: Record<string, string> = {
  NOT_FOUND: 'This endpoint does not exist.',
  RATE_LIMITED: 'Too many requests. Please slow down and try again shortly.',
  INTERNAL_ERROR: 'Something went wrong on our side. Please try again.',
};

/** Turns every thrown error into { success: false, error: { code, message, details?, path, timestamp } }. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    const { status, code, message, details } = this.describe(exception);
    const path = req.originalUrl.split('?')[0];
    const webhook = path.startsWith('/webhooks/');
    if (status >= 500) {
      this.logger.error(
        `${req.method} ${req.originalUrl} → ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }
    if (status >= 500 || (webhook && status !== 404)) {
      const user = (req as Request & { user?: { id?: string; email?: string } })
        .user;
      reportSystemEvent({
        kind: webhook ? 'webhook' : 'http',
        message:
          exception instanceof Error
            ? exception.message || exception.name
            : String(exception),
        details: {
          method: req.method,
          path,
          status,
          code,
          error: exception instanceof Error ? exception.name : typeof exception,
          stack:
            status >= 500 && exception instanceof Error
              ? exception.stack?.split('\n').slice(0, 12).join('\n')
              : undefined,
          userId: user?.id,
          userEmail: user?.email,
        },
      });
    }

    const body: ApiFailure = {
      success: false,
      error: {
        code,
        message,
        ...(details && Object.keys(details).length ? { details } : {}),
        path: req.originalUrl,
        timestamp: new Date().toISOString(),
      },
    };
    res.status(status).json(body);
  }

  private describe(exception: unknown): {
    status: number;
    code: string;
    message: string;
    details?: Record<string, unknown>;
  } {
    if (exception instanceof AppException) {
      const raw = exception.getResponse() as Record<string, unknown>;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { code, message, ...details } = raw;
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: String(message),
        details,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code =
        CODE_BY_STATUS[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'ERROR');
      const raw = exception.getResponse();
      const rawMessage =
        typeof raw === 'string' ? raw : (raw as { message?: unknown }).message;
      const message =
        MESSAGE_BY_CODE[code] ??
        (Array.isArray(rawMessage)
          ? rawMessage.join('; ')
          : typeof rawMessage === 'string'
            ? rawMessage
            : exception.message);
      return { status, code, message };
    }

    // Malformed JSON body (thrown by express' body parser before Nest's pipes run).
    if (
      exception instanceof SyntaxError &&
      (exception as { status?: number }).status === 400
    ) {
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'INVALID_JSON',
        message: 'The request body is not valid JSON.',
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: MESSAGE_BY_CODE.INTERNAL_ERROR,
    };
  }
}
