import type { Request } from 'express';
import type { StorageEngine } from 'multer';
import type { AnyFilesInterceptor } from '@nestjs/platform-express';
import { ExecutionErrors } from './executions.errors';

type Options = NonNullable<Parameters<typeof AnyFilesInterceptor>[0]>;

export const MAX_JUNIT_FILES = 300;
/** Of one upload together: Surefire writes hundreds of small files, Jest one big one. */
export const MAX_JUNIT_BYTES = 20 * 1024 * 1024;

/** Keeps the files in memory and stops as soon as all of them together are too big. */
const boundedMemory: StorageEngine = {
  _handleFile(req: Request & { junitBytes?: number }, file, done) {
    const parts: Buffer[] = [];
    let over = false;
    file.stream.on('data', (part: Buffer) => {
      if (over) return;
      req.junitBytes = (req.junitBytes ?? 0) + part.length;
      over = req.junitBytes > MAX_JUNIT_BYTES;
      if (over) {
        parts.length = 0;
        done(ExecutionErrors.junitTooLarge(MAX_JUNIT_BYTES));
      } else parts.push(part);
    });
    file.stream.on('error', (e: Error) => done(e));
    file.stream.on('end', () => {
      if (over) return;
      const buffer = Buffer.concat(parts);
      done(null, { buffer, size: buffer.length });
    });
  },
  _removeFile(_req, _file, done) {
    done(null);
  },
};

/** Any field name: `-F file=@a.xml -F file=@b.xml` as well as `-F "files[]=@a.xml"`. */
export const junitUpload: Options = {
  storage: boundedMemory,
  limits: { files: MAX_JUNIT_FILES },
};

/** The form in Swagger. */
export const JUNIT_FORM = {
  type: 'object',
  required: ['file'],
  properties: {
    file: {
      type: 'array',
      items: { type: 'string', format: 'binary' },
      description: `JUnit XML files, up to ${MAX_JUNIT_FILES} and ${MAX_JUNIT_BYTES / 1024 / 1024} MB together`,
    },
    name: { type: 'string', example: 'Cypress #482' },
    branch: { type: 'string', example: 'main' },
    commitSha: { type: 'string' },
    environment: { type: 'string', example: 'staging' },
    build: { type: 'string' },
    ciProvider: { type: 'string', example: 'github_actions' },
    ciUrl: { type: 'string' },
    runGroup: { type: 'string', example: 'Regression / Checkout' },
    description: { type: 'string' },
  },
};
