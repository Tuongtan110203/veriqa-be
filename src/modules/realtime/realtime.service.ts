import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { authConfig, type AuthConfig } from '../../config/auth.config';
import { type Database, InjectDb } from '../../db/database.module';
import { workspaceMembers, projects } from '../../db/schema';
import { SessionService } from '../auth/services/session.service';

export type RealtimeDomain =
  | 'projects'
  | 'requirements'
  | 'test_cases'
  | 'executions'
  | 'bugs'
  | 'pull_requests'
  | 'automation'
  | 'healing'
  | 'visual'
  | 'explorer'
  | 'workspace';

export type RealtimeEvent =
  | { type: 'connected'; userId: string }
  | { type: 'inbox.updated'; workspaceId: string; projectId?: string | null }
  | {
      type: 'data.changed';
      workspaceId: string;
      domain: RealtimeDomain;
      projectId?: string;
    };

type ClientState = {
  userId: string;
  workspaceIds: Set<string>;
  alive: boolean;
};

function parseCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

/**
 * Global WebSocket hub at `/ws` for instant bell notifications and live data sync.
 * Authenticates upgrades via the existing `veriqa_session` httpOnly cookie.
 */
@Injectable()
export class RealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RealtimeService.name);
  private wss: WebSocketServer | null = null;
  private readonly clients = new Map<WebSocket, ClientState>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private upgradeHandler:
    ((req: IncomingMessage, socket: Duplex, head: Buffer) => void) | null =
    null;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly sessions: SessionService,
    @InjectDb() private readonly db: Database,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  onModuleInit() {
    const server = this.adapterHost.httpAdapter?.getHttpServer() as
      | {
          on?: (
            event: 'upgrade',
            fn: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
          ) => void;
          off?: (
            event: 'upgrade',
            fn: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
          ) => void;
        }
      | undefined;
    if (!server?.on) return;

    this.wss = new WebSocketServer({ noServer: true });
    this.upgradeHandler = (req, socket, head) => {
      void this.handleUpgrade(req, socket, head);
    };
    server.on('upgrade', this.upgradeHandler);

    this.heartbeat = setInterval(() => {
      for (const [ws, state] of this.clients) {
        if (!state.alive) {
          ws.terminate();
          this.clients.delete(ws);
          continue;
        }
        state.alive = false;
        if (ws.readyState === WebSocket.OPEN) ws.ping();
      }
    }, 30_000);
    this.heartbeat.unref();
  }

  onModuleDestroy() {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
    const server = this.adapterHost.httpAdapter?.getHttpServer() as
      | {
          off?: (
            event: 'upgrade',
            fn: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
          ) => void;
        }
      | undefined;
    if (server?.off && this.upgradeHandler) {
      server.off('upgrade', this.upgradeHandler);
    }
    for (const ws of this.clients.keys()) {
      ws.close();
    }
    this.clients.clear();
    this.wss?.close();
    this.wss = null;
  }

  private async handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws' || !this.wss) {
        socket.destroy();
        return;
      }

      const token = parseCookie(req.headers.cookie, this.cfg.sessionCookie);
      const user = token ? await this.sessions.resolve(token) : null;
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const workspaceIds = await this.memberWorkspaceIds(user.id);
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        const state: ClientState = {
          userId: user.id,
          workspaceIds,
          alive: true,
        };
        this.clients.set(ws, state);

        ws.on('pong', () => {
          state.alive = true;
        });
        ws.on('close', () => {
          this.clients.delete(ws);
        });
        ws.on('error', () => {
          this.clients.delete(ws);
        });
        ws.on('message', (raw) => {
          void this.handleMessage(ws, state, raw);
        });

        this.send(ws, { type: 'connected', userId: user.id });
      });
    } catch (e) {
      this.log.warn(`WebSocket upgrade failed: ${String(e)}`);
      socket.destroy();
    }
  }

  private async handleMessage(
    ws: WebSocket,
    state: ClientState,
    raw: Buffer | ArrayBuffer | Buffer[],
  ) {
    try {
      const text = Buffer.isBuffer(raw)
        ? raw.toString('utf8')
        : Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : Buffer.from(raw).toString('utf8');
      const msg = JSON.parse(text) as { type?: string; workspaceId?: string };
      if (msg.type === 'subscribe' && typeof msg.workspaceId === 'string') {
        state.workspaceIds = await this.memberWorkspaceIds(state.userId);
      } else if (msg.type === 'ping') {
        if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"pong"}');
      }
    } catch {
      // Ignore malformed client frames.
    }
  }

  private async memberWorkspaceIds(userId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));
    return new Set(rows.map((r) => r.workspaceId));
  }

  private send(ws: WebSocket, event: RealtimeEvent) {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(event));
  }

  emitToUser(userId: string, workspaceId: string, projectId?: string | null) {
    try {
      for (const [ws, state] of this.clients) {
        if (state.userId === userId && state.workspaceIds.has(workspaceId)) {
          this.send(ws, {
            type: 'inbox.updated',
            workspaceId,
            ...(projectId !== undefined ? { projectId } : {}),
          });
        }
      }
    } catch {
      // Never fail caller.
    }
  }

  emitToWorkspace(
    workspaceId: string,
    domain: RealtimeDomain,
    projectId?: string,
  ) {
    try {
      for (const [ws, state] of this.clients) {
        if (state.workspaceIds.has(workspaceId)) {
          this.send(ws, {
            type: 'data.changed',
            workspaceId,
            domain,
            ...(projectId ? { projectId } : {}),
          });
        }
      }
    } catch {
      // Never fail caller.
    }
  }

  async emitForProject(projectId: string, domain: RealtimeDomain) {
    try {
      if (!this.clients.size) return;
      const [row] = await this.db
        .select({ workspaceId: projects.workspaceId })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      if (row) this.emitToWorkspace(row.workspaceId, domain, projectId);
    } catch {
      // Never fail caller.
    }
  }
}
