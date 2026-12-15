import { Injectable } from '@nestjs/common';
import { coveredPaths, samePath } from '../coverage-file';
import { CaseCoverageRepository } from '../repositories/case-coverage.repository';

const MAX_FILES_ASKED = 300;

/** Which test cases run through which application files, as measured by CI. */
@Injectable()
export class CaseCoverageService {
  constructor(private readonly coverage: CaseCoverageRepository) {}

  async record(testCaseId: string, attachment: Buffer) {
    const paths = coveredPaths(attachment);
    if (paths.length) await this.coverage.save(testCaseId, paths);
  }

  /** For each of the files: the test cases seen running it. Files nothing ran are left out. */
  async casesRunning(projectId: string, files: string[]) {
    const found = new Map<string, string[]>();
    const asked = files.slice(0, MAX_FILES_ASKED);
    if (!asked.length) return found;
    const rows = await this.coverage.find(projectId, asked);
    for (const file of asked) {
      const ids = rows
        .filter((r) => samePath(r.path, file))
        .map((r) => r.testCaseId);
      if (ids.length) found.set(file, [...new Set(ids)]);
    }
    return found;
  }
}
