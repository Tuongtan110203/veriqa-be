import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { integrations } from '../../../db/schema';
import { TokenService } from '../../security/token.service';

export type SavedTestomatProject = {
  testomatProjectId: string;
  baseUrl?: string;
  branch?: string;
  connectedAt: string;
};

type StoredConfig = {
  projects?: Record<string, SavedTestomatProject>;
};

type StoredSecrets = {
  projects?: Record<string, string>;
};

const i = integrations;
const testomatio = (workspaceId: string) =>
  and(eq(i.workspaceId, workspaceId), eq(i.provider, 'testomatio'));

@Injectable()
export class TestomatConnectionRepository {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly tokens: TokenService,
  ) {}

  async get(
    workspaceId: string,
    projectId: string,
    db: Executor = this.db,
  ): Promise<(SavedTestomatProject & { apiToken: string }) | null> {
    const [row] = await db
      .select({
        config: i.config,
        secret: i.credentialsEncrypted,
      })
      .from(i)
      .where(testomatio(workspaceId))
      .limit(1);

    if (!row?.secret) return null;
    const cfg = (row.config ?? {}) as StoredConfig;
    const projectCfg = cfg.projects?.[projectId];
    if (!projectCfg?.testomatProjectId) return null;

    try {
      const secrets = JSON.parse(
        this.tokens.decrypt(row.secret),
      ) as StoredSecrets;
      const apiToken = secrets.projects?.[projectId];
      if (!apiToken) return null;
      return { ...projectCfg, apiToken };
    } catch {
      return null;
    }
  }

  async save(
    workspaceId: string,
    projectId: string,
    userId: string,
    data: {
      apiToken: string;
      testomatProjectId: string;
      baseUrl?: string;
      branch?: string;
    },
    db: Executor = this.db,
  ) {
    const [existing] = await db
      .select({
        config: i.config,
        secret: i.credentialsEncrypted,
      })
      .from(i)
      .where(testomatio(workspaceId))
      .limit(1);

    const prevCfg = (existing?.config ?? {}) as StoredConfig;
    let prevSecrets: StoredSecrets = {};
    if (existing?.secret) {
      try {
        prevSecrets = JSON.parse(
          this.tokens.decrypt(existing.secret),
        ) as StoredSecrets;
      } catch {
        prevSecrets = {};
      }
    }

    const nextCfg: StoredConfig = {
      ...prevCfg,
      projects: {
        ...(prevCfg.projects ?? {}),
        [projectId]: {
          testomatProjectId: data.testomatProjectId,
          ...(data.baseUrl ? { baseUrl: data.baseUrl } : {}),
          ...(data.branch ? { branch: data.branch } : {}),
          connectedAt: new Date().toISOString(),
        },
      },
    };

    const nextSecrets: StoredSecrets = {
      ...prevSecrets,
      projects: {
        ...(prevSecrets.projects ?? {}),
        [projectId]: data.apiToken,
      },
    };

    const set = {
      config: nextCfg,
      credentialsEncrypted: this.tokens.encrypt(JSON.stringify(nextSecrets)),
      externalAccount: data.testomatProjectId,
      connectedBy: userId,
      connectedAt: sql`now()`,
      status: 'connected' as const,
      lastError: null,
    };

    await db
      .insert(i)
      .values({ workspaceId, provider: 'testomatio', ...set })
      .onConflictDoUpdate({ target: [i.workspaceId, i.provider], set });
  }

  async remove(workspaceId: string, projectId: string, db: Executor = this.db) {
    const [existing] = await db
      .select({
        config: i.config,
        secret: i.credentialsEncrypted,
      })
      .from(i)
      .where(testomatio(workspaceId))
      .limit(1);

    if (!existing) return;

    const prevCfg = (existing.config ?? {}) as StoredConfig;
    const projectsCfg = { ...(prevCfg.projects ?? {}) };
    delete projectsCfg[projectId];

    let projectsSecrets: Record<string, string> = {};
    if (existing.secret) {
      try {
        const parsed = JSON.parse(
          this.tokens.decrypt(existing.secret),
        ) as StoredSecrets;
        projectsSecrets = { ...(parsed.projects ?? {}) };
      } catch {
        projectsSecrets = {};
      }
    }
    delete projectsSecrets[projectId];

    if (Object.keys(projectsCfg).length === 0) {
      await db.delete(i).where(testomatio(workspaceId));
      return;
    }

    await db
      .update(i)
      .set({
        config: { ...prevCfg, projects: projectsCfg },
        credentialsEncrypted: this.tokens.encrypt(
          JSON.stringify({ projects: projectsSecrets }),
        ),
      })
      .where(testomatio(workspaceId));
  }
}
