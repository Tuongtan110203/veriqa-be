import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, catchError, tap, throwError } from 'rxjs';
import type { AuthUser } from '../../../common/auth.decorators';
import type { AuthenticatedApiToken } from '../../api-tokens/services/api-tokens.service';
import { describe, labelOf, sanitize } from '../activity-describe';
import {
  type ActivityEntry,
  ActivityRepository,
} from '../repositories/activity.repository';

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/**
 * Routes not logged here: the admin site (its own log), machine traffic (CI ingest, webhooks, MCP — MCP logs
 * itself), public links, one-time upload links (the address is the secret, the run logs the file), and manual runs (they write a detailed log of their own, old → new values).
 */
const SKIP = [
  /^\/admin(\/|$)/,
  /^\/mcp(\/|$)/,
  /^\/ingest\//,
  /^\/webhooks\//,
  /^\/public\//,
  /^\/uploads\//,
  /^\/health/,
  /^\/projects\/:projectId\/runs(?!\/import-junit$)(\/|$)/,
  /\/inbox\/read$/,
];
/** Sign-in and account routes: a failure is worth a line too (who tried, from where). */
const AUTH =
  /^\/auth\/(login|register|verify-email|forgot-password|reset-password|resend-code|impersonation)/;

type Req = Request & {
  user?: AuthUser;
  apiToken?: AuthenticatedApiToken;
  file?: { originalname?: string; size?: number; mimetype?: string };
};

/** The body a route returned: unwrap the response envelope if it was already applied. */
function unwrap(result: unknown): unknown {
  if (
    result &&
    typeof result === 'object' &&
    'success' in result &&
    'data' in result
  )
    return (result as { data: unknown }).data;
  if (
    result &&
    typeof result === 'object' &&
    'data' in result &&
    'meta' in result
  )
    return (result as { data: unknown }).data;
  return result;
}

/**
 * The activity log of the product: every write a person (or an API token) makes, with who, where, what, on
 * which thing, from which address, and what was sent (secrets masked). Never slows down or fails the request.
 */
@Injectable()
export class ActivityInterceptor implements NestInterceptor {
  private readonly log = new Logger('Activity');

  constructor(private readonly repo: ActivityRepository) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Req>();
    const route = (req.route as { path?: string } | undefined)?.path ?? '';
    if (!WRITES.has(req.method) || !route || SKIP.some((r) => r.test(route)))
      return next.handle();
    const res = ctx.switchToHttp().getResponse<Response>();
    const auth = AUTH.test(route);

    return next.handle().pipe(
      tap((result) =>
        this.write(req, res.statusCode, route, unwrap(result), null),
      ),
      catchError((err: unknown) => {
        if (auth) {
          const status = err instanceof HttpException ? err.getStatus() : 500;
          const body =
            err instanceof HttpException
              ? (err.getResponse() as { code?: string })
              : null;
          this.write(req, status, route, null, body?.code ?? 'ERROR');
        }
        return throwError(() => err);
      }),
    );
  }

  private write(
    req: Req,
    status: number,
    route: string,
    result: unknown,
    failure: string | null,
  ) {
    void this.entry(req, status, route, result, failure)
      .then((e) => this.repo.insert(e))
      .catch((e: unknown) => this.log.debug(`Not logged: ${String(e)}`));
  }

  private async entry(
    req: Req,
    status: number,
    route: string,
    result: unknown,
    failure: string | null,
  ): Promise<ActivityEntry> {
    const d = describe(req.method, route);
    const params = req.params as Record<string, string>;
    const body = req.body as unknown;
    const r = (result ?? {}) as Record<string, unknown>;
    const created = d.action.endsWith('.create');

    // who: the session's user; else an API token; else (sign-in) the account the route answered with
    const signedIn =
      (r.user as { id?: string; email?: string; name?: string } | undefined) ??
      undefined;
    const actorId =
      req.user?.id ?? req.apiToken?.createdBy ?? signedIn?.id ?? null;
    const actorType =
      req.user || signedIn ? 'user' : req.apiToken ? 'api_token' : 'anonymous';

    // where: the workspace in the route, the project's workspace, the token's, or the one just created
    let workspaceId: string | null = params.workspaceId ?? null;
    if (!workspaceId && params.projectId)
      workspaceId = await this.repo.workspaceOfProject(params.projectId);
    if (!workspaceId && req.apiToken) workspaceId = req.apiToken.workspaceId;
    if (
      !workspaceId &&
      d.action === 'workspaces.create' &&
      typeof r.id === 'string'
    )
      workspaceId = r.id;

    const parentId = d.entityParam ? (params[d.entityParam] ?? null) : null;
    const entityId = created
      ? typeof r.id === 'string'
        ? r.id
        : null
      : parentId;
    const bodyObj =
      body && typeof body === 'object'
        ? (body as Record<string, unknown>)
        : null;

    return {
      workspaceId,
      actorType: actorType,
      actorUserId: actorId,
      apiTokenId: req.apiToken?.id ?? null,
      action: failure ? `${d.action}.failed` : d.action,
      entityType: d.entityType,
      entityId,
      metadata: {
        method: req.method,
        path: req.originalUrl.split('?')[0],
        route,
        status,
        ...(failure ? { error: failure } : {}),
        label:
          labelOf(result, body) ??
          (entityId ? await this.repo.lastLabel(d.entityType, entityId) : null),
        ...(created && parentId
          ? { parent: { param: d.entityParam, id: parentId } }
          : {}),
        actorEmail:
          req.user?.email ??
          signedIn?.email ??
          (typeof bodyObj?.email === 'string' ? bodyObj.email : null),
        actorName: req.user?.name ?? signedIn?.name ?? null,
        ...(req.user?.impersonatedBy
          ? { impersonatedBy: req.user.impersonatedBy }
          : {}),
        ...(req.apiToken ? { apiToken: req.apiToken.name } : {}),
        workspaceName: workspaceId
          ? await this.repo.workspaceName(workspaceId)
          : null,
        ip: req.ip ?? null,
        userAgent: (req.headers['user-agent'] ?? '').slice(0, 200) || null,
        body: sanitize(body),
        ...(req.file
          ? {
              file: {
                name: req.file.originalname,
                size: req.file.size,
                type: req.file.mimetype,
              },
            }
          : {}),
      },
    };
  }
}
