import { Injectable } from '@nestjs/common';
import { type Membership } from '../../workspaces/roles';
import { AutomationErrors } from '../automation.errors';
import type { UpdateScriptDto } from '../dto/scripts.dto';
import { ScriptsRepository } from '../repositories/scripts.repository';

/** A page object or fixture that travels with the spec. */
export type SupportFile = {
  path: string;
  content: string;
  /** hash of the repository's version it was written from; null = new file */
  baseHash: string | null;
  sentHash: string | null;
};

/** Scripts of a project. Callers are authorised by ProjectAccessGuard (viewer reads, member writes). */
@Injectable()
export class ScriptsService {
  constructor(private readonly scripts: ScriptsRepository) {}

  async list(projectId: string) {
    const rows = await this.scripts.list(projectId);
    const cases = await this.scripts.casesOf(rows.map((r) => r.id));
    return rows.map((r) => ({
      ...r,
      testCases: cases
        .filter((c) => c.scriptId === r.id)
        .map(({ id, code, title }) => ({ id, code, title })),
    }));
  }

  async get(projectId: string, scriptId: string) {
    const { baseHash, supportFiles, ...script } = await this.require(
      projectId,
      scriptId,
    );
    const cases = await this.scripts.casesOf([scriptId]);
    return {
      ...script,
      sentHash: undefined,
      existsInRepo: baseHash !== null,
      files: (supportFiles as SupportFile[]).map((f) => ({
        path: f.path,
        content: f.content,
        isNew: f.baseHash === null,
      })),
      testCases: cases.map(({ id, code, title }) => ({ id, code, title })),
    };
  }

  /** Any change to the code or its path has to be approved again. */
  async update(projectId: string, scriptId: string, dto: UpdateScriptDto) {
    const script = await this.require(projectId, scriptId);
    const normal = (text: string) => text.replace(/\r\n/g, '\n');
    const content = dto.content === undefined ? undefined : normal(dto.content);
    const path = dto.path !== script.path ? dto.path : undefined;
    if (path && (await this.scripts.pathTaken(projectId, path)))
      throw AutomationErrors.pathTaken();

    // support files can be edited or dropped, never added or moved: their paths were checked when written
    const current = script.supportFiles as SupportFile[];
    let supportFiles: SupportFile[] | undefined;
    if (dto.files) {
      const next = current.flatMap((f) => {
        const edit = dto.files!.find((x) => x.path === f.path);
        return edit ? [{ ...f, content: normal(edit.content) }] : [];
      });
      if (JSON.stringify(next) !== JSON.stringify(current)) supportFiles = next;
    }

    if (
      (content !== undefined && content !== script.content) ||
      path ||
      supportFiles
    )
      await this.scripts.update(scriptId, {
        content,
        path,
        supportFiles,
        // a new path is a new file in the repository
        ...(path ? { baseHash: null, sentHash: null } : {}),
        status: 'draft',
        approvedBy: null,
        approvedAt: null,
      });
    return this.get(projectId, scriptId);
  }

  async approve(m: Membership, projectId: string, scriptId: string) {
    const script = await this.require(projectId, scriptId);
    if (script.status !== 'approved')
      await this.scripts.update(scriptId, {
        status: 'approved',
        approvedBy: m.userId,
        approvedAt: new Date().toISOString(),
      });
    return this.get(projectId, scriptId);
  }

  async delete(projectId: string, scriptId: string) {
    await this.require(projectId, scriptId);
    await this.scripts.delete(scriptId);
  }

  async require(projectId: string, scriptId: string) {
    const script = await this.scripts.find(projectId, scriptId);
    if (!script) throw AutomationErrors.scriptNotFound();
    return script;
  }
}
