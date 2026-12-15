import { Injectable } from '@nestjs/common';
import type { Executor } from '../../../db/database.module';
import { WithMeta } from '../../../common/http/api-response';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import { ApiTokenErrors } from '../api-tokens.errors';
import type {
  CreateApiTokenDto,
  ListApiTokensQuery,
} from '../dto/api-tokens.dto';
import { ApiTokensRepository } from '../repositories/api-tokens.repository';

export type AuthenticatedApiToken = {
  id: string;
  workspaceId: string;
  projectId: string | null;
  scopes: string[];
  name: string;
  createdBy: string | null;
};

@Injectable()
export class ApiTokensService {
  constructor(
    private readonly repo: ApiTokensRepository,
    private readonly tokens: TokenService,
    private readonly projects: ProjectsService,
  ) {}

  async list(workspaceId: string, q: ListApiTokensQuery = {}) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const { items, total } = await this.repo.list(workspaceId, {
      page,
      pageSize,
    });
    return new WithMeta(items, { page, pageSize, total });
  }

  async create(membership: Membership, dto: CreateApiTokenDto) {
    if (dto.projectId) {
      const project = await this.projects.findById(dto.projectId);
      if (!project || project.workspaceId !== membership.workspaceId) {
        throw ProjectErrors.notFound();
      }
    }

    const raw = `vq_live_${this.tokens.random()}`;
    const prefix = raw.slice(0, 12);
    const tokenHash = this.tokens.hash('api_token', raw);
    const scopes = dto.scopes?.length ? dto.scopes : ['results:write'];

    const { id } = await this.repo.create({
      workspaceId: membership.workspaceId,
      projectId: dto.projectId ?? null,
      name: dto.name,
      prefix,
      tokenHash,
      scopes,
      createdBy: membership.userId,
      expiresAt: dto.expiresAt ?? null,
    });

    const apiToken = await this.repo.findViewById(membership.workspaceId, id);
    return { token: raw, apiToken };
  }

  /** An access token handed out by another flow (OAuth). Returns it once. */
  async issue(
    token: {
      workspaceId: string;
      userId: string;
      name: string;
      scopes: string[];
      expiresAt: string;
    },
    db?: Executor,
  ) {
    const raw = `vq_live_${this.tokens.random()}`;
    const { userId, ...rest } = token;
    const { id } = await this.repo.create(
      {
        ...rest,
        projectId: null,
        createdBy: userId,
        prefix: raw.slice(0, 12),
        tokenHash: this.tokens.hash('api_token', raw),
      },
      db,
    );
    return { id, raw };
  }

  /** New secret and expiry for the same entry; the old secret stops working. */
  async rotate(tokenId: string, expiresAt: string, db?: Executor) {
    const raw = `vq_live_${this.tokens.random()}`;
    await this.repo.replaceSecret(
      tokenId,
      {
        prefix: raw.slice(0, 12),
        tokenHash: this.tokens.hash('api_token', raw),
        expiresAt,
      },
      db,
    );
    return raw;
  }

  async revoke(workspaceId: string, tokenId: string) {
    const revoked = await this.repo.revoke(workspaceId, tokenId);
    if (!revoked) throw ApiTokenErrors.notFound();
  }

  async authenticate(
    rawToken: string,
    requiredScope?: string,
    projectId?: string,
  ): Promise<AuthenticatedApiToken> {
    const tokenHash = this.tokens.hash('api_token', rawToken);
    const token = await this.repo.findActiveByHash(tokenHash);
    if (!token) throw ApiTokenErrors.invalidToken();

    if (requiredScope && !token.scopes.includes(requiredScope)) {
      throw ApiTokenErrors.insufficientScope(requiredScope);
    }

    if (projectId) {
      if (token.projectId && token.projectId !== projectId) {
        throw ProjectErrors.notFound();
      }
      const project = await this.projects.findById(projectId);
      if (
        !project ||
        project.workspaceId !== token.workspaceId ||
        project.archivedAt !== null
      ) {
        throw ProjectErrors.notFound();
      }
    }

    await this.repo.touchLastUsed(token.id);
    return token;
  }
}
