/**
 * The one response shape every endpoint returns (except 204 No Content).
 *
 *   success → { success: true,  data, meta? }
 *   failure → { success: false, error: { code, message, details?, path, timestamp } }
 *
 * `error.code` is stable (the FE switches on it); `error.message` is for display.
 */
export type ApiSuccess<T> = {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
};

export type ApiErrorBody = {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  path: string;
  timestamp: string;
};

export type ApiFailure = { success: false; error: ApiErrorBody };

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

/** Return this from a controller to add `meta` (e.g. pagination) next to `data`. */
export class WithMeta<T> {
  constructor(
    readonly data: T,
    readonly meta: Record<string, unknown>,
  ) {}
}
