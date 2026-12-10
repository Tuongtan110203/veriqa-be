import { Injectable, Logger } from '@nestjs/common';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import { RequirementErrors } from '../requirements.errors';

export type DocumentFormat = 'pdf' | 'docx' | 'txt' | 'md';

/** ~100K tokens — enough for a long SRS, and bounded so one upload can't cost a fortune. */
export const MAX_TEXT_CHARS = 400_000;

/** Pulls plain text out of an uploaded requirement document. */
@Injectable()
export class DocumentTextService {
  private readonly log = new Logger(DocumentTextService.name);

  formatOf(fileName: string): DocumentFormat {
    const ext = fileName.split('.').pop()?.toLowerCase();
    if (ext === 'markdown') return 'md';
    if (ext === 'pdf' || ext === 'docx' || ext === 'txt' || ext === 'md')
      return ext;
    throw RequirementErrors.unsupportedFile(ext ?? '');
  }

  async extract(
    fileName: string,
    data: Buffer,
  ): Promise<{ format: DocumentFormat; text: string }> {
    const format = this.formatOf(fileName);
    let text: string;
    try {
      text = await this.read(format, data);
    } catch (e) {
      this.log.warn(
        `Could not read ${format} "${fileName}": ${e instanceof Error ? e.message : String(e)}`,
      );
      throw RequirementErrors.unreadableFile(format);
    }
    text = text
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (text.length < 20) throw RequirementErrors.emptyDocument();
    if (text.length > MAX_TEXT_CHARS)
      throw RequirementErrors.documentTooLong(MAX_TEXT_CHARS);
    return { format, text };
  }

  private async read(format: DocumentFormat, data: Buffer): Promise<string> {
    switch (format) {
      case 'pdf': {
        const parser = new PDFParse({ data: new Uint8Array(data) });
        try {
          return (await parser.getText()).text;
        } finally {
          await parser.destroy();
        }
      }
      case 'docx':
        return (await mammoth.extractRawText({ buffer: data })).value;
      default: {
        const text = data.toString('utf8');
        return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // UTF-8 BOM
      }
    }
  }
}
