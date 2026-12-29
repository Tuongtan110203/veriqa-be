import { Injectable } from '@nestjs/common';
import { type Executor, UnitOfWork } from '../../../db/database.module';
import { RealtimeService } from '../../realtime/realtime.service';
import type { Membership } from '../../workspaces/roles';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import type {
  ImportTestomatDto,
  TestomatConnectionDto,
} from '../dto/testomat.dto';
import { ImportEvents } from '../import-events';
import { SuitesRepository } from '../repositories/suites.repository';
import { TestomatLinksRepository } from '../repositories/testomat-links.repository';
import { TestomatConnectionRepository } from '../repositories/testomat-connection.repository';
import { TestManagementErrors } from '../test-management.errors';
import {
  type TestomatAuth,
  TestomatClient,
  type TestomatSuiteNode,
  type TestomatTestItem,
} from '../testomat-client';
import { cleanTitle, toVeriqaTestCaseDto } from '../testomat-parser';
import { SuitesService } from './suites.service';
import { TestCasesService } from './test-cases.service';

const FETCH_CONCURRENCY = 5;

/** A Testomat.io suite with how many of its tests (sub-suites included, like testCount) are in Veriqa. */
export type TestomatSuiteView = Omit<TestomatSuiteNode, 'children'> & {
  importedCount: number;
  children: TestomatSuiteView[];
};

const suiteName = (node: TestomatSuiteNode) =>
  node.title.slice(0, 120) || 'Imported Suite';
const suiteDescription = (node: TestomatSuiteNode) =>
  node.file
    ? `Imported from Testomat.io (${node.file})`
    : 'Imported from Testomat.io';

@Injectable()
export class TestomatImportService {
  constructor(
    private readonly client: TestomatClient,
    private readonly connectionRepo: TestomatConnectionRepository,
    private readonly links: TestomatLinksRepository,
    private readonly suitesRepo: SuitesRepository,
    private readonly suitesService: SuitesService,
    private readonly testCasesService: TestCasesService,
    private readonly planLimits: PlanLimitsService,
    private readonly uow: UnitOfWork,
    private readonly realtime: RealtimeService,
    private readonly events: ImportEvents,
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
    const imported = await this.uow.run(async (tx) => {
      await this.links.lock(projectId, tx);
      await this.linkEarlierImports(projectId, suites, tx);
      return this.links.importedCounts(projectId, tx);
    });
    return { project, suites: this.withImported(suites, imported) };
  }

  private withImported(
    nodes: TestomatSuiteNode[],
    imported: Map<string, number>,
  ): TestomatSuiteView[] {
    return nodes.map((node) => {
      const children = this.withImported(node.children, imported);
      const count = children.reduce(
        (sum, child) => sum + child.importedCount,
        imported.get(node.id) ?? 0,
      );
      return {
        ...node,
        children,
        // tests deleted in Testomat.io may still be here
        importedCount: Math.min(count, node.testCount),
      };
    });
  }

  /** Imports made before Veriqa kept links: finds their suites by place, name and file, parents first. */
  private async linkEarlierImports(
    projectId: string,
    tree: TestomatSuiteNode[],
    tx: Executor,
  ) {
    const unlinked = await this.links.unlinkedImports(projectId, tx);
    if (!unlinked.length) return;
    const linked = await this.links.linkedSuites(projectId, tx);
    const free = new Set(unlinked);
    const found: string[] = [];

    const label = (name: string, description: string) =>
      `${name}\n${description}`;
    const inTree = new Map<string, number>();
    for (const node of this.indexTree(tree).values()) {
      const key = label(suiteName(node), suiteDescription(node));
      inTree.set(key, (inTree.get(key) ?? 0) + 1);
    }

    // parent: null at the top, undefined below a suite that is not in Veriqa
    const visit = async (
      nodes: TestomatSuiteNode[],
      parent: string | null | undefined,
    ) => {
      for (const node of nodes) {
        if (!linked.has(node.id)) {
          const same = [...free].filter(
            (s) =>
              s.name === suiteName(node) &&
              s.description === suiteDescription(node),
          );
          const match =
            same.find((s) => s.parentId === parent) ??
            // moved in Veriqa, or imported without its parent: only when no other suite is called the same
            (inTree.get(label(suiteName(node), suiteDescription(node))) === 1
              ? same[0]
              : undefined);
          if (match) {
            free.delete(match);
            await this.links.linkSuite(match.id, node.id, tx);
            linked.set(node.id, match.id);
            found.push(match.id);
          }
        }
        await visit(node.children, linked.get(node.id));
      }
    };
    await visit(tree, null);
    await this.links.linkCasesOf(found, tx);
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

    const result = await this.uow.run(async (tx) => {
      await this.links.lock(projectId, tx);
      await this.linkEarlierImports(projectId, tree, tx);
      const newTests = await this.notImportedYet(projectId, orderedTests, tx);
      if (newTests.length > 0)
        await this.planLimits.assertTestCaseSlots(
          m.workspaceId,
          newTests.length,
        );

      // a suite whose tests are all here already is not made again, even if somebody removed it
      const withNew = new Set(newTests.map((t) => t.suiteId));
      const withAny = new Set(orderedTests.map((t) => t.suiteId));
      const holds = (node: TestomatSuiteNode, ids: Set<string>): boolean =>
        ids.has(node.id) || node.children.some((child) => holds(child, ids));

      const veriqaSuiteByTestomatId = await this.links.linkedSuites(
        projectId,
        tx,
      );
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
          if (veriqaSuiteByTestomatId.has(node.id)) continue;
          if (holds(node, withAny) && !holds(node, withNew)) continue;
          const parentLink = node.parentId
            ? veriqaSuiteByTestomatId.get(node.parentId)
            : undefined;
          const parentVeriqaId =
            node.parentId && selectedIdSet.has(node.parentId) && parentLink
              ? parentLink
              : (dto.targetSuiteId ?? parentLink ?? null);

          const created = await this.suitesRepo.create(
            projectId,
            {
              name: suiteName(node),
              description: suiteDescription(node),
              parentId: parentVeriqaId,
              kind: node.fileType === 'folder' ? 'folder' : 'suite',
              position: await nextPos(parentVeriqaId),
            },
            tx,
          );
          await this.links.linkSuite(created.id, node.id, tx);
          veriqaSuiteByTestomatId.set(node.id, created.id);
          createdSuiteIds.push(created.id);
        }
      }

      const createdCaseIds: string[] = [];
      for (const { suiteId, test } of newTests) {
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
        await this.links.linkCase(
          projectId,
          createdId,
          { id: test.id, suiteId },
          tx,
        );
        createdCaseIds.push(createdId);
      }

      return {
        suitesCreated: createdSuiteIds.length,
        casesCreated: createdCaseIds.length,
        casesSkipped: orderedTests.length - createdCaseIds.length,
        suiteIds: createdSuiteIds,
        caseIds: createdCaseIds,
      };
    });

    // results that came in before their test case did
    await this.events.casesImported(projectId);
    this.realtime.emitToWorkspace(m.workspaceId, 'test_cases', projectId);
    return result;
  }

  /**
   * Finds the Testomat.io test of cases imported before Veriqa kept it. False: there was nothing to find, or
   * the project is not connected to Testomat.io any more.
   */
  async identifyTests(
    workspaceId: string,
    projectId: string,
    caseIds: string[],
  ): Promise<boolean> {
    let missing = await this.links.unidentified(projectId, caseIds);
    if (!missing.length) return false;
    const saved = await this.connectionRepo.get(workspaceId, projectId);
    if (!saved) return false;
    const auth: TestomatAuth = {
      apiToken: saved.apiToken,
      projectId: saved.testomatProjectId,
      baseUrl: saved.baseUrl,
      branch: saved.branch,
    };

    if (missing.some((c) => !c.testomatSuiteId)) {
      const tree = await this.client.listSuites(auth);
      await this.uow.run(async (tx) => {
        await this.links.lock(projectId, tx);
        await this.linkEarlierImports(projectId, tree, tx);
      });
      missing = await this.links.unidentified(projectId, caseIds);
    }
    const suiteIds = [
      ...new Set(missing.flatMap((c) => c.testomatSuiteId ?? [])),
    ];
    const testsBySuite = await this.fetchTestsInBatches(
      auth,
      suiteIds.map((id) => ({ id })),
    );
    const tests = [...testsBySuite].flatMap(([suiteId, items]) =>
      items.map((test) => ({ suiteId: test.suiteId ?? suiteId, test })),
    );
    await this.uow.run(async (tx) => {
      await this.links.lock(projectId, tx);
      await this.notImportedYet(projectId, tests, tx);
    });
    return true;
  }

  /** Leaves out the tests that have a case, binding the cases of earlier imports to their test by title. */
  private async notImportedYet(
    projectId: string,
    tests: { suiteId: string; test: TestomatTestItem }[],
    tx: Executor,
  ) {
    const known = await this.links.importedTestIds(projectId, tx);
    const unbound = await this.links.casesWithoutTest(projectId, tx);
    const fresh: typeof tests = [];
    for (const item of tests) {
      if (known.has(item.test.id)) continue;
      const title = cleanTitle(item.test);
      const at = unbound.findIndex(
        (c) =>
          c.testomatSuiteId === item.suiteId &&
          (c.importedTitle === title || c.title === title),
      );
      if (at < 0) {
        fresh.push(item);
        continue;
      }
      const [found] = unbound.splice(at, 1);
      await this.links.linkCase(
        projectId,
        found.id,
        { id: item.test.id, suiteId: item.suiteId },
        tx,
      );
    }
    return fresh;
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
    nodes: Pick<TestomatSuiteNode, 'id'>[],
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
