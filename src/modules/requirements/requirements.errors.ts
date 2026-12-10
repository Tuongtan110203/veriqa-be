import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const RequirementErrors = {
  notFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'REQUIREMENT_NOT_FOUND',
      'Requirement not found.',
    ),
  fileRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'FILE_REQUIRED',
      'Choose a PDF, DOCX, TXT or Markdown file to upload.',
    ),
  unsupportedFile: (ext: string) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'UNSUPPORTED_FILE',
      `.${ext || '?'} files aren’t supported. Use PDF, DOCX, TXT or Markdown.`,
    ),
  unreadableFile: (format: string) =>
    new AppException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'UNREADABLE_FILE',
      `This ${format.toUpperCase()} file could not be read. It may be damaged or password-protected.`,
    ),
  emptyDocument: () =>
    new AppException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'EMPTY_DOCUMENT',
      'No text was found in this file. Scanned PDFs (images only) are not supported yet.',
    ),
  documentTooLong: (max: number) =>
    new AppException(
      HttpStatus.PAYLOAD_TOO_LARGE,
      'DOCUMENT_TOO_LONG',
      `This document has more than ${max.toLocaleString('en-US')} characters of text. Split it into smaller requirements.`,
      { maxChars: max },
    ),
  analysisRunning: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'ANALYSIS_RUNNING',
      'This requirement is being analyzed. Wait until it finishes.',
    ),
  notAnalyzed: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'REQUIREMENT_NOT_ANALYZED',
      'Analyze the requirement before generating test cases.',
    ),
  generationNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'GENERATION_NOT_FOUND',
      'Generation not found.',
    ),
  generationNotReady: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'GENERATION_NOT_READY',
      'This generation has not finished yet.',
    ),
  generatedCaseNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'GENERATED_CASE_NOT_FOUND',
      'One or more generated cases were not found.',
    ),
  alreadyAccepted: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'GENERATED_CASE_ACCEPTED',
      'One or more of these cases were already accepted into the test suite.',
    ),
  criterionNotFound: (codes: string[]) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CRITERION_NOT_FOUND',
      `Unknown acceptance criteria: ${codes.join(', ')}.`,
      { codes },
    ),
  caseNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'TEST_CASE_NOT_FOUND',
      'Test case not found.',
    ),
};
