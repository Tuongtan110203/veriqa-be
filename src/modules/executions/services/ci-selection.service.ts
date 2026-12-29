import { Injectable, Logger } from '@nestjs/common';
import { TestomatImportService } from '../../test-management/services/testomat-import.service';
import type { Executor } from '../../../db/database.module';
import {
  grepFor,
  grepForTag,
  MAX_GREP,
  ONE_TAG,
  testomatIdIn,
  withoutTags,
} from '../ci-selection';
import { TestManagementErrors } from '../../test-management/test-management.errors';
import type { TriggerCiDto } from '../dto/ci-connection.dto';
import { ExecutionErrors } from '../executions.errors';
import {
  CiSelectionRepository,
  TAG_NOTE,
} from '../repositories/ci-selection.repository';
import { RunsRepository } from '../repositories/runs.repository';
import { CiConnectionsService } from './ci-connections.service';

const NAMES_SHOWN = 3;

/** Runs chosen suites, tags and test cases in CI, and finds the test cases of results that come back. */
@Injectable()
export class CiSelectionService {
  private readonly log = new Logger(CiSelectionService.name);

  constructor(
    private readonly ci: CiConnectionsService,
    private readonly runs: RunsRepository,
    private readonly repo: CiSelectionRepository,
    private readonly testomat: TestomatImportService,
  ) {}

  /** Without suites, tags, test cases or a tag in the code: the workflow as it is, with whatever it runs by default. */
  async trigger(
    /** nobody, when a schedule starts it */
    by: { workspaceId: string; userId?: string },
    projectId: string,
    dto: TriggerCiDto,
    /** a schedule has its own name; else the run is called after what was chosen */
    as?: { trigger: 'schedule'; name: string },
  ) {
    const { suiteIds = [], tags = [], testCaseIds = [], codeTag } = dto;
    if (codeTag) {
      if (suiteIds.length || tags.length || testCaseIds.length)
        throw ExecutionErrors.ciSelectionMixed();
      const grep = await this.grepOfTag(by.workspaceId, projectId, codeTag);
      return this.ci.trigger(
        projectId,
        dto,
        by.userId,
        { grep },
        {
          trigger: 'ci',
          name: `@${codeTag}`,
          description: `${TAG_NOTE}${codeTag}`,
          ...as,
        },
      );
    }
    if (!suiteIds.length && !tags.length && !testCaseIds.length)
      return this.ci.trigger(projectId, dto, by.userId, undefined, as);

    // says so before Testomat.io is asked
    if (!(await this.ci.get(projectId))) throw ExecutionErrors.ciNotConnected();
    const picked = await this.runs.pickCases(projectId, {
      suiteIds,
      tags,
      caseIds: testCaseIds,
    });
    const ids = picked.map((c) => c.id);
    // a test asked for by name must not be left out silently
    if (testCaseIds.some((id) => !ids.includes(id)))
      throw TestManagementErrors.caseNotFound();
    const automated = ids.length
      ? (await this.repo.casesByIds(projectId, ids)).filter((c) => c.automated)
      : [];
    if (!automated.length) throw ExecutionErrors.ciSelectionEmpty();

    // cases imported before Veriqa kept test ids learn them now: the code often has no other name for them
    const automatedIds = automated.map((c) => c.id);
    const learned = await this.testomat.identifyTests(
      by.workspaceId,
      projectId,
      automatedIds,
    );
    const tests = learned
      ? await this.repo.casesByIds(projectId, automatedIds)
      : automated;
    const grep = grepFor(tests);
    if (grep.length > MAX_GREP) throw ExecutionErrors.ciSelectionTooLarge();

    const suites = suiteIds.length
      ? await this.repo.suiteNames(projectId, suiteIds)
      : [];
    const chosen = picked.filter((c) => testCaseIds.includes(c.id));
    const names = [
      ...suites,
      ...tags.map((tag) => `@${tag}`),
      // one test says what it is; the codes of several are enough
      ...(chosen.length === 1
        ? [`${chosen[0].code} ${chosen[0].title}`]
        : chosen.map((c) => c.code)),
    ];
    const more = names.length - NAMES_SHOWN;
    const started = await this.ci.trigger(
      projectId,
      dto,
      by.userId,
      { grep },
      {
        trigger: 'ci',
        name: `${names.slice(0, NAMES_SHOWN).join(', ')}${more > 0 ? ` +${more}` : ''}`.slice(
          0,
          200,
        ),
        description: [
          suites.length && `Suites: ${suites.join(', ')}`,
          tags.length && `Tags: ${tags.join(', ')}`,
          chosen.length &&
            `Tests: ${chosen.map((c) => `${c.code} ${c.title}`).join(', ')}`,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 5000),
        ...as,
      },
    );
    return {
      ...started,
      tests: tests.length,
      manual: picked.length - tests.length,
    };
  }

  /** Tags to choose from: those of automated cases (how many have it), then others that runs were started for. */
  async tags(projectId: string) {
    const [ofCases, used] = await Promise.all([
      this.repo.caseTags(projectId),
      this.repo.usedTags(projectId),
    ]);
    const known = new Set(ofCases.map((t) => t.name.toLowerCase()));
    const others = new Map(
      used
        .filter((name) => ONE_TAG.test(name) && !known.has(name.toLowerCase()))
        .map((name) => [name.toLowerCase(), { name, tests: null }]),
    );
    return [
      ...ofCases.filter((t) => ONE_TAG.test(t.name)),
      ...others.values(),
    ].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The tests with the tag in the code, and those whose test case has it. */
  private async grepOfTag(workspaceId: string, projectId: string, tag: string) {
    if (!(await this.ci.get(projectId))) throw ExecutionErrors.ciNotConnected();
    const ids = (await this.runs.pickCases(projectId, { tags: [tag] })).map(
      (c) => c.id,
    );
    const read = async () =>
      ids.length
        ? (await this.repo.casesByIds(projectId, ids)).filter(
            (c) => c.automated,
          )
        : [];
    let cases = await read();
    const automated = cases.map((c) => c.id);
    // the tag in the code works without Testomat.io: its being away must not stop a nightly run
    const learned =
      automated.length > 0 &&
      (await this.testomat
        .identifyTests(workspaceId, projectId, automated)
        .catch((e: Error) => {
          this.log.warn(`Test ids not read from Testomat.io — ${e.message}`);
          return false;
        }));
    if (learned) cases = await read();

    const ofCases = cases.length ? grepFor(cases) : '';
    if (ofCases.length > MAX_GREP) throw ExecutionErrors.ciSelectionTooLarge();
    const grep = [/\s/.test(tag) ? '' : grepForTag(tag), ofCases]
      .filter(Boolean)
      .join('|');
    if (!grep) throw ExecutionErrors.ciSelectionEmpty();
    return grep;
  }

  /** The case of each result title that names a Testomat.io test; a title two cases share finds none. */
  async casesOfTitles(projectId: string, titles: string[], db?: Executor) {
    const wanted = [...new Set(titles)].map((title) => ({
      title,
      id: testomatIdIn(title),
      plain: withoutTags(title).slice(0, 300),
    }));
    if (!wanted.length) return new Map<string, never>();
    const cases = await this.repo.testomatCases(
      projectId,
      wanted.flatMap((w) => (w.id ? [w.id] : [])),
      wanted.map((w) => w.plain),
      db,
    );
    const byId = new Map(
      cases.map((c) => [c.testomatId?.replace(/^t(?=.{8}$)/, ''), c]),
    );
    const found = new Map<string, (typeof cases)[number]>();
    for (const w of wanted) {
      const sameTitle = cases.filter((c) => c.title === w.plain);
      const match =
        (w.id ? byId.get(w.id) : undefined) ??
        (sameTitle.length === 1 ? sameTitle[0] : undefined);
      if (match) found.set(w.title, match);
    }
    return found;
  }
}
