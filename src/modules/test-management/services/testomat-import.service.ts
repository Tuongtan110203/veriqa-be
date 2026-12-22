import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import { RealtimeService } from '../../realtime/realtime.service';
import type { Membership } from '../../workspaces/roles';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import type {
  ImportTestomatDto,
  TestomatConnectionDto,
} from '../dto/testomat.dto';
import { SuitesRepository } from '../repositories/suites.repository';
import { TestomatConnectionRepository } from '../repositories/testomat-connection.repository';
import { TestManagementErrors } from '../test-management.errors';
import {
  type TestomatAuth,
  TestomatClient,
  type TestomatSuiteNode,
  type TestomatTestItem,
} from '../testomat-client';
import { toVeriqaTestCaseDto } from '../testomat-parser';
import { SuitesService } from './suites.service';
import { TestCasesService } from './test-cases.service';

const FETCH_CONCURRENCY = 5;

@Injectable()
export class TestomatImportService {
  constructor(
    private readonly client: TestomatClient,
    private readonly connectionRepo: TestomatConnectionRepository,
    private readonly suitesRepo: SuitesRepository,
    private readonly suitesService: SuitesService,
    private readonly testCasesService: TestCasesService,
    private readonly planLimits: PlanLimitsService,
    private readonly uow: UnitOfWork,
    private readonly realtime: RealtimeService,
  ) {}

  async getConnection(m: Membership, projectId: string) {
    const saved = await this.connectionRepo.get(m.workspaceId, projectId);
    if (!saved) {
      return {
        connected: false,
        testomatProjectId: null,
        baseUrl: null,
        branch: null,
        connectedAt: null,
      };
    }
    return {
      connected: true,
      testomatProjectId: saved.testomatProjectId,
      baseUrl: saved.baseUrl ?? null,
      branch: saved.branch ?? null,
      connectedAt: saved.connectedAt,
    };
  }

  async disconnect(m: Membership, projectId: string) {
    await this.connectionRepo.remove(m.workspaceId, projectId);
  }

  async listSuites(
    m: Membership,
    projectId: string,
    dto: TestomatConnectionDto,
  ) {
    const { auth, shouldSave } = await this.resolveAuth(m, projectId, dto);
    const [project, suites] = await Promise.all([
      this.client.getProjectInfo(auth),
      this.client.listSuites(auth),
    ]);
    if (shouldSave) {
      await this.connectionRepo.save(m.workspaceId, projectId, m.userId, {
        apiToken: auth.apiToken,
        testomatProjectId: auth.projectId,
        baseUrl: auth.baseUrl,
        branch: auth.branch,
      });
    }
    return { project, suites };
  }

  async importSuites(m: Membership, projectId: string, dto: ImportTestomatDto) {
    if (dto.targetSuiteId) {
      await this.suitesService.require(projectId, dto.targetSuiteId);
    }

    const { auth, shouldSave } = await this.resolveAuth(m, projectId, dto);
    const tree = await this.client.listSuites(auth);
    if (shouldSave) {
      await this.connectionRepo.save(m.workspaceId, projectId, m.userId, {
        apiToken: auth.apiToken,
        testomatProjectId: auth.projectId,
        baseUrl: auth.baseUrl,
        branch: auth.branch,
      });
    }
    const index = this.indexTree(tree);

    const missing = dto.suiteIds.filter((id) => !index.has(id));
    if (missing.length > 0) {
      throw TestManagementErrors.testomatSuiteNotFound(missing);
    }

    const includeChildren = dto.includeChildSuites !== false;
    const preserveHierarchy = dto.preserveHierarchy !== false;
    const defaultStatus = dto.defaultStatus ?? 'draft';

    const selectedNodes = this.collectSelected(
      dto.suiteIds,
      index,
      includeChildren,
    );

    // Only fetch leaf/file suites (folder queries in Testomat.io return the whole subtree).
    const suitesToFetch = selectedNodes.filter(
      (n) =>
        n.fileType === 'file' || (n.children.length === 0 && n.testCount > 0),
    );
    const testsBySuite = await this.fetchTestsInBatches(auth, suitesToFetch);

    // Deduplicate tests by Testomat test ID and assign each to its own suiteId.
    const selectedIdSet = new Set(selectedNodes.map((n) => n.id));
    const seenTestIds = new Set<string>();
    const orderedTests: { suiteId: string; test: TestomatTestItem }[] = [];
    for (const node of suitesToFetch) {
      for (const test of testsBySuite.get(node.id) ?? []) {
        if (seenTestIds.has(test.id)) continue;
        seenTestIds.add(test.id);
        const suiteId =
          test.suiteId && selectedIdSet.has(test.suiteId)
            ? test.suiteId
            : node.id;
        orderedTests.push({ suiteId, test });
      }
    }

    if (orderedTests.length > 0) {
      await this.planLimits.assertTestCaseSlots(
        m.workspaceId,
        orderedTests.length,
      );
    }

    const result = await this.uow.run(async (tx) => {
      const veriqaSuiteByTestomatId = new Map<string, string>();
      const createdSuiteIds: string[] = [];

      if (preserveHierarchy) {
        const positionCache = new Map<string, number>();
        const nextPos = async (parentId: string | null) => {
          const key = parentId ?? '__root__';
          const current = positionCache.get(key);
          if (current !== undefined) {
            positionCache.set(key, current + 1);
            return current;
          }
          const initial = await this.suitesRepo.nextPosition(
            projectId,
            parentId,
            tx,
          );
          positionCache.set(key, initial + 1);
          return initial;
        };

        // selectedNodes is already in top-down (pre-order) order, so parents are created before children.
        for (const node of selectedNodes) {
          const parentVeriqaId =
            node.parentId && veriqaSuiteByTestomatId.has(node.parentId)
              ? veriqaSuiteByTestomatId.get(node.parentId)!
              : (dto.targetSuiteId ?? null);

          const created = await this.suitesRepo.create(
            projectId,
            {
              name: node.title.slice(0, 120) || 'Imported Suite',
              description: node.file
                ? `Imported from Testomat.io (${node.file})`
                : 'Imported from Testomat.io',
              parentId: parentVeriqaId,
              kind: node.fileType === 'folder' ? 'folder' : 'suite',
              position: await nextPos(parentVeriqaId),
            },
            tx,
          );
          veriqaSuiteByTestomatId.set(node.id, created.id);
          createdSuiteIds.push(created.id);
        }
      }

      const createdCaseIds: string[] = [];
      for (const { suiteId, test } of orderedTests) {
        const targetVeriqaSuiteId = preserveHierarchy
          ? (veriqaSuiteByTestomatId.get(suiteId) ?? dto.targetSuiteId ?? null)
          : (dto.targetSuiteId ?? null);

        const caseDto = toVeriqaTestCaseDto(
          test,
          targetVeriqaSuiteId,
          defaultStatus,
        );
        const createdId = await this.testCasesService.createInTransaction(
          m,
          projectId,
          caseDto,
          tx,
        );
        createdCaseIds.push(createdId);
      }

      return {
        suitesCreated: createdSuiteIds.length,
        casesCreated: createdCaseIds.length,
        suiteIds: createdSuiteIds,
        caseIds: createdCaseIds,
      };
    });

    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return result;
  }

  private async resolveAuth(
    m: Membership,
    projectId: string,
    dto: TestomatConnectionDto,
  ): Promise<{ auth: TestomatAuth; shouldSave: boolean }> {
    if (dto.apiToken && dto.testomatProjectId) {
      return {
        auth: {
          apiToken: dto.apiToken,
          projectId: dto.testomatProjectId,
          baseUrl: dto.baseUrl,
          branch: dto.branch,
        },
        shouldSave: true,
      };
    }

    const saved = await this.connectionRepo.get(m.workspaceId, projectId);
    if (!saved) {
      throw TestManagementErrors.testomatNotConnected();
    }
    return {
      auth: {
        apiToken: dto.apiToken ?? saved.apiToken,
        projectId: dto.testomatProjectId ?? saved.testomatProjectId,
        baseUrl: dto.baseUrl ?? saved.baseUrl,
        branch: dto.branch ?? saved.branch,
      },
      shouldSave: Boolean(
        dto.apiToken || dto.testomatProjectId || dto.baseUrl || dto.branch,
      ),
    };
  }

  private indexTree(
    nodes: TestomatSuiteNode[],
    parentId: string | null = null,
    map = new Map<string, TestomatSuiteNode>(),
  ): Map<string, TestomatSuiteNode> {
    for (const node of nodes) {
      map.set(node.id, {
        ...node,
        parentId: node.parentId ?? parentId,
      });
      if (node.children.length > 0) {
        this.indexTree(node.children, node.id, map);
      }
    }
    return map;
  }

  private collectSelected(
    requestedIds: string[],
    index: Map<string, TestomatSuiteNode>,
    includeChildren: boolean,
  ): TestomatSuiteNode[] {
    const visited = new Set<string>();
    const ordered: TestomatSuiteNode[] = [];

    const visit = (node: TestomatSuiteNode) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      ordered.push(node);
      if (includeChildren) {
        for (const child of node.children) {
          visit(index.get(child.id) ?? child);
        }
      }
    };

    for (const id of requestedIds) {
      const node = index.get(id);
      if (node) visit(node);
    }
    return ordered;
  }

  private async fetchTestsInBatches(
    auth: TestomatAuth,
    nodes: TestomatSuiteNode[],
  ): Promise<Map<string, TestomatTestItem[]>> {
    const result = new Map<string, TestomatTestItem[]>();
    for (let i = 0; i < nodes.length; i += FETCH_CONCURRENCY) {
      const batch = nodes.slice(i, i + FETCH_CONCURRENCY);
      const entries = await Promise.all(
        batch.map(async (node) => {
          const tests = await this.client.listTestsForSuite(auth, node.id);
          return [node.id, tests] as const;
        }),
      );
      for (const [id, tests] of entries) {
        result.set(id, tests);
      }
    }
    return result;
  }
}
