import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AttachPlanRunsDto,
  CreateEnvironmentDto,
  CreateSharedStepDto,
  CreateTestPlanDto,
  IssueProvider,
  ListProjectQaQueryDto,
  UpdateEnvironmentDto,
  UpdateSharedStepDto,
  UpdateTestPlanDto,
  UpsertIssueIntegrationDto,
} from '../dto/project-qa.dto';
import { ProjectQaRepository } from '../repositories/project-qa.repository';
import { ProjectErrors } from '../projects.errors';
import { TokenService } from '../../security/token.service';
import { openIssueToken, sealIssueToken } from '../issue-token';

@Injectable()
export class ProjectQaService {
  constructor(
    private readonly repo: ProjectQaRepository,
    private readonly tokens: TokenService,
  ) {}

  listPlans(projectId: string, query?: ListProjectQaQueryDto) {
    return this.repo.listPlans(projectId, query);
  }

  createPlan(projectId: string, userId: string, dto: CreateTestPlanDto) {
    return this.repo.createPlan(projectId, userId, dto);
  }

  async updatePlan(projectId: string, planId: string, dto: UpdateTestPlanDto) {
    const updated = await this.repo.updatePlan(projectId, planId, dto);
    if (!updated) throw new NotFoundException('Test plan not found');
    return updated;
  }

  async deletePlan(projectId: string, planId: string) {
    const deleted = await this.repo.deletePlan(projectId, planId);
    if (!deleted) throw new NotFoundException('Test plan not found');
    return { deleted: true, id: deleted.id };
  }

  attachRunsToPlan(projectId: string, planId: string, dto: AttachPlanRunsDto) {
    return this.repo.attachRunsToPlan(projectId, planId, dto.runIds);
  }

  detachRunFromPlan(projectId: string, planId: string, runId: string) {
    return this.repo.detachRunFromPlan(projectId, planId, runId);
  }

  listSharedSteps(projectId: string, query?: ListProjectQaQueryDto) {
    return this.repo.listSharedSteps(projectId, query);
  }

  createSharedStep(
    projectId: string,
    userId: string,
    dto: CreateSharedStepDto,
  ) {
    return this.repo.createSharedStep(projectId, userId, dto);
  }

  async updateSharedStep(
    projectId: string,
    stepId: string,
    dto: UpdateSharedStepDto,
  ) {
    const updated = await this.repo.updateSharedStep(projectId, stepId, dto);
    if (!updated) throw new NotFoundException('Shared step not found');
    return updated;
  }

  async deleteSharedStep(projectId: string, stepId: string) {
    const deleted = await this.repo.deleteSharedStep(projectId, stepId);
    if (!deleted) throw new NotFoundException('Shared step not found');
    return { deleted: true, id: deleted.id };
  }

  listEnvironments(projectId: string) {
    return this.repo.listEnvironments(projectId);
  }

  createEnvironment(projectId: string, dto: CreateEnvironmentDto) {
    return this.repo.createEnvironment(projectId, dto);
  }

  async updateEnvironment(
    projectId: string,
    envId: string,
    dto: UpdateEnvironmentDto,
  ) {
    const updated = await this.repo.updateEnvironment(projectId, envId, dto);
    if (!updated) throw new NotFoundException('Environment not found');
    return updated;
  }

  async deleteEnvironment(projectId: string, envId: string) {
    const deleted = await this.repo.deleteEnvironment(projectId, envId);
    if (!deleted) throw new NotFoundException('Environment not found');
    return { deleted: true, id: deleted.id };
  }

  listIssueIntegrations(projectId: string) {
    return this.repo.listIssueIntegrations(projectId);
  }

  upsertIssueIntegration(projectId: string, dto: UpsertIssueIntegrationDto) {
    // the token never reaches the database in clear text
    return this.repo.upsertIssueIntegration(projectId, {
      ...dto,
      apiToken: dto.apiToken
        ? sealIssueToken(this.tokens, dto.apiToken)
        : dto.apiToken,
    });
  }

  async deleteIssueIntegration(projectId: string, provider: IssueProvider) {
    const deleted = await this.repo.deleteIssueIntegration(projectId, provider);
    if (!deleted) throw new NotFoundException('Integration not found');
    return { deleted: true, provider };
  }

  async pushBugToIssue(
    projectId: string,
    bugId: string,
    provider: IssueProvider,
  ) {
    const bug = await this.repo.findBugForIssue(projectId, bugId);
    if (!bug) throw new NotFoundException('Bug not found');
    if (bug.externalIssueKey)
      throw ProjectErrors.issueAlreadyLinked(bug.externalIssueKey);

    const cfg = await this.repo.findIssueIntegration(projectId, provider);
    if (!cfg || !cfg.enabled || !cfg.apiToken) {
      throw new BadRequestException(
        `${provider.toUpperCase()} integration is not configured with an API token for this project.`,
      );
    }
    const apiToken = openIssueToken(this.tokens, cfg.apiToken);

    const description = [
      bug.stepsToReproduce
        ? `Steps to reproduce:\n${bug.stepsToReproduce}`
        : '',
      bug.expectedResult ? `Expected:\n${bug.expectedResult}` : '',
      bug.actualResult ? `Actual:\n${bug.actualResult}` : '',
      bug.description ? `Notes:\n${bug.description}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    if (provider === 'jira') {
      const base = cfg.baseUrl.replace(/\/+$/, '');
      if (!base) throw new BadRequestException('Jira base URL is required');
      const auth = Buffer.from(`${cfg.email}:${apiToken}`).toString('base64');
      const res = await fetch(`${base}/rest/api/3/issue`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          fields: {
            project: { key: cfg.projectKey },
            summary: `[BUG-${bug.number}] ${bug.title}`,
            issuetype: { name: 'Bug' },
            description: {
              type: 'doc',
              version: 1,
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: description || bug.title }],
                },
              ],
            },
          },
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new BadRequestException(
          `Jira API error (${res.status}): ${text.slice(0, 240)}`,
        );
      }
      const data = (await res.json()) as { key: string };
      return this.repo.attachBugExternalIssue(bug.id, {
        externalProvider: 'jira',
        externalIssueKey: data.key,
        externalIssueUrl: `${base}/browse/${data.key}`,
        externalStatus: 'Open',
      });
    }

    // Linear GraphQL API
    const res = await fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: {
        Authorization: apiToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: `mutation CreateIssue($teamId: String!, $title: String!, $description: String) {
          issueCreate(input: { teamId: $teamId, title: $title, description: $description }) {
            success
            issue { id identifier url state { name } }
          }
        }`,
        variables: {
          teamId: cfg.projectKey,
          title: `[BUG-${bug.number}] ${bug.title}`,
          description: description || bug.title,
        },
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new BadRequestException(
        `Linear API error (${res.status}): ${text.slice(0, 240)}`,
      );
    }
    const json = (await res.json()) as {
      data?: {
        issueCreate?: {
          success: boolean;
          issue?: { identifier: string; url: string; state?: { name: string } };
        };
      };
      errors?: Array<{ message: string }>;
    };
    const issue = json.data?.issueCreate?.issue;
    if (!issue) {
      throw new BadRequestException(
        json.errors?.[0]?.message ?? 'Linear did not create the issue',
      );
    }
    return this.repo.attachBugExternalIssue(bug.id, {
      externalProvider: 'linear',
      externalIssueKey: issue.identifier,
      externalIssueUrl: issue.url,
      externalStatus: issue.state?.name ?? 'Backlog',
    });
  }
}
