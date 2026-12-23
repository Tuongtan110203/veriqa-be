import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';

/** Who is calling — set on the request by the global SessionGuard. */
export type AuthUser = {
  id: string;
  email: string;
  name: string;
  /** set when an admin of the platform is acting as this user */
  impersonatedBy?: string | null;
};
export type AuthedRequest = Request & { user?: AuthUser };

export const IS_PUBLIC = 'auth:isPublic';

/** Route (or controller) that needs no session: login, register… Everything else requires one. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The signed-in user. Only valid on routes that are not @Public(). */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<AuthedRequest>().user,
);
