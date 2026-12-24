import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

/** At most this many issues per import call (each one is read from Jira with its comments and files). */
export const MAX_IMPORT_KEYS = 25;
export const JIRA_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ListJiraIssuesQuery {
  @ApiPropertyOptional({
    enum: ['open', 'done', 'all'],
    default: 'open',
    description: 'open = not done in Jira',
  })
  @IsOptional()
  @IsIn(['open', 'done', 'all'])
  status?: 'open' | 'done' | 'all';

  @ApiPropertyOptional({
    enum: ['bug', 'all'],
    default: 'bug',
    description: 'bug = only issues of type Bug',
  })
  @IsOptional()
  @IsIn(['bug', 'all'])
  type?: 'bug' | 'all';

  @ApiPropertyOptional({ description: 'Words to look for, or an issue key' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ description: 'nextPageToken of the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  pageToken?: string;
}

export class ImportJiraIssuesDto {
  @ApiProperty({ type: [String], example: ['KAN-12', 'KAN-14'] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_IMPORT_KEYS)
  @ArrayUnique()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? (value as unknown[]).map((v) =>
          typeof v === 'string' ? v.trim().toUpperCase() : v,
        )
      : value,
  )
  @IsString({ each: true })
  @Matches(JIRA_KEY, { each: true, message: 'Each key looks like KAN-12.' })
  keys!: string[];
}
