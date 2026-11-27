import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { map, type Observable } from 'rxjs';
import { type ApiSuccess, WithMeta } from './api-response';

/** Postgres timestamptz text, e.g. "2026-11-27 00:03:10.370246+07" (what drizzle's mode:'string' returns). */
const PG_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}(:?\d{2})?|Z)$/;

/** Rewrites Postgres timestamps to ISO 8601 UTC ("2026-11-26T17:03:10.370Z") so every browser parses them. */
export function isoDates(value: unknown): unknown {
  if (typeof value === 'string')
    return PG_TIMESTAMP.test(value) ? new Date(value).toISOString() : value;
  if (Array.isArray(value)) return value.map(isoDates);
  if (value && typeof value === 'object' && value.constructor === Object) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, isoDates(v)]),
    );
  }
  return value;
}

/** Wraps every successful handler result as { success: true, data, meta? } (timestamps as ISO). 204s stay empty. */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const res = ctx.switchToHttp().getResponse<Response>();

    return next.handle().pipe(
      map((result: unknown) => {
        if (res.statusCode === 204 || result instanceof StreamableFile)
          return result;
        if (result instanceof WithMeta) {
          const body: ApiSuccess<unknown> = {
            success: true,
            data: isoDates(result.data),
            meta: result.meta,
          };
          return body;
        }
        const body: ApiSuccess<unknown> = {
          success: true,
          data: isoDates(result ?? null),
        };
        return body;
      }),
    );
  }
}
