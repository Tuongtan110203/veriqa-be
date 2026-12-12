import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ApiTokenErrors } from '../api-tokens.errors';
import {
  ApiTokensService,
  type AuthenticatedApiToken,
} from '../services/api-tokens.service';

export const REQUIRED_SCOPE = 'apiToken:requiredScope';
export const RequireScope = (scope: string) =>
  SetMetadata(REQUIRED_SCOPE, scope);

export type ApiTokenRequest = Request & { apiToken?: AuthenticatedApiToken };

export const CurrentApiToken = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<ApiTokenRequest>().apiToken,
);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Authenticates CI/reporter requests via `Authorization: Bearer vq_live_...`.
 * Checks required scope and, if `:projectId` is in route params, ensures the project
 * belongs to the token's workspace (and matches `token.projectId` if scoped).
 */
@Injectable()
export class ApiTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: ApiTokensService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<ApiTokenRequest>();
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) {
      throw ApiTokenErrors.invalidToken();
    }
    const raw = auth.slice(7).trim();
    if (!raw) throw ApiTokenErrors.invalidToken();

    const scope = this.reflector.getAllAndOverride<string | undefined>(
      REQUIRED_SCOPE,
      [ctx.getHandler(), ctx.getClass()],
    );

    const projectId =
      typeof req.params?.projectId === 'string' &&
      UUID_RE.test(req.params.projectId)
        ? req.params.projectId
        : undefined;

    req.apiToken = await this.tokens.authenticate(raw, scope, projectId);
    return true;
  }
}
