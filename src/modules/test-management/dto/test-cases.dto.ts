import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  caseFormat,
  caseStatus,
  priority,
  testResult,
  testType,
} from '../../../db/schema';
import {
  CASE_SORTS,
  type CaseSort,
} from '../repositories/test-cases.repository';

const PRIORITIES = priority.enumValues;
const TYPES = testType.enumValues;
const STATUSES = caseStatus.enumValues;
const FORMATS = caseFormat.enumValues;
const RESULTS = testResult.enumValues;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** "a,b" or ["a","b"] (repeated query param) → ["a","b"] */
const list = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return undefined;
  const parts: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [value];
  // Non-strings stay as they are so @IsIn / @IsString reject them.
  return parts
    .map((v) => (typeof v === 'string' ? v.trim() : v))
    .filter((v) => v !== '');
};
/** Tag names: trimmed, without a leading '#'/'@', de-duplicated case-insensitively. */
const tagList = ({ value }: { value: unknown }) => {
  if (!Array.isArray(value)) return value;
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const v of value) {
    if (typeof v !== 'string') {
      out.push(v);
      continue;
    }
    const name = v.trim().replace(/^[#@]/, '');
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
};

export class StepDto {
  @ApiProperty({ example: 'Open the top-up screen' })
  @Transform(trim)
  @IsString()
  @Length(1, 2000)
  action!: string;

  @ApiPropertyOptional({ example: 'amount = 100000', nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  data?: string | null;

  @ApiPropertyOptional({ example: 'The balance increases by 100,000 ₫' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  expected?: string;
}

export class CreateTestCaseDto {
  @ApiProperty({ example: 'Top up wallet with a linked bank card' })
  @Transform(trim)
  @IsString()
  @Length(3, 300)
  title!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  suiteId?: string | null;

  @ApiPropertyOptional({ example: 'Payments', nullable: true })
  @IsOptional()
  @Transform(trim)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(80)
  module?: string | null;

  @ApiPropertyOptional({ enum: PRIORITIES, default: 'medium' })
  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: (typeof PRIORITIES)[number];

  @ApiPropertyOptional({ enum: TYPES, default: 'functional' })
  @IsOptional()
  @IsIn(TYPES)
  type?: (typeof TYPES)[number];

  @ApiPropertyOptional({ enum: STATUSES, default: 'draft' })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];

  @ApiPropertyOptional({
    enum: FORMATS,
    default: 'steps',
    description:
      'steps = structured steps; markdown/gherkin = free text in `body`',
  })
  @IsOptional()
  @IsIn(FORMATS)
  format?: (typeof FORMATS)[number];

  @ApiPropertyOptional({ example: 'User is signed in with a verified wallet.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  preconditions?: string;

  @ApiPropertyOptional({
    description: 'Markdown or Gherkin text (format markdown/gherkin)',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(50_000)
  body?: string | null;

  @ApiPropertyOptional({ type: [StepDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => StepDto)
  steps?: StepDto[];

  @ApiPropertyOptional({ example: ['smoke', 'payments'] })
  @IsOptional()
  @Transform(tagList)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  automated?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Defaults to the caller; must be a workspace member',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  ownerId?: string | null;
}

export class UpdateTestCaseDto extends PartialType(CreateTestCaseDto) {}

export class ListTestCasesQuery {
  @ApiPropertyOptional({
    description: 'Search title, module and code (VPW-12)',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    description:
      'Suite id (includes its sub-suites), or "none" for cases without a suite',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== 'none')
  @IsUUID()
  suiteId?: string;

  @ApiPropertyOptional({
    description: 'With suiteId: only the cases of that suite itself',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  direct?: boolean;

  @ApiPropertyOptional({
    description: 'Comma-separated',
    example: 'active,draft',
  })
  @IsOptional()
  @Transform(list)
  @IsIn(STATUSES, { each: true })
  status?: (typeof STATUSES)[number][];

  @ApiPropertyOptional({
    description: 'Comma-separated',
    example: 'critical,high',
  })
  @IsOptional()
  @Transform(list)
  @IsIn(PRIORITIES, { each: true })
  priority?: (typeof PRIORITIES)[number][];

  @ApiPropertyOptional({ description: 'Comma-separated', example: 'smoke,api' })
  @IsOptional()
  @Transform(list)
  @IsIn(TYPES, { each: true })
  type?: (typeof TYPES)[number][];

  @ApiPropertyOptional({
    description: 'Comma-separated',
    example: 'failed,flaky',
  })
  @IsOptional()
  @Transform(list)
  @IsIn(RESULTS, { each: true })
  lastResult?: (typeof RESULTS)[number][];

  @ApiPropertyOptional({ description: 'Comma-separated tag names (any of)' })
  @IsOptional()
  @Transform(list)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  )
  @IsBoolean()
  automated?: boolean;

  @ApiPropertyOptional({
    description:
      'Exclude cases that are already automated, linked to a script, or passed in an automated run',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  )
  @IsBoolean()
  unautomated?: boolean;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional({ enum: CASE_SORTS, default: 'number' })
  @IsOptional()
  @IsIn(CASE_SORTS)
  sort?: CaseSort;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

/** Fields a bulk edit may set on many cases at once. */
export class BulkPatchDto {
  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];

  @ApiPropertyOptional({ enum: PRIORITIES })
  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: (typeof PRIORITIES)[number];

  @ApiPropertyOptional({ enum: TYPES })
  @IsOptional()
  @IsIn(TYPES)
  type?: (typeof TYPES)[number];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  suiteId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  ownerId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  automated?: boolean;

  @ApiPropertyOptional({ example: ['regression'] })
  @IsOptional()
  @Transform(tagList)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  addTags?: string[];

  @ApiPropertyOptional({ example: ['legacy'] })
  @IsOptional()
  @Transform(tagList)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  removeTags?: string[];
}

export class CaseIdsDto {
  @ApiProperty({ type: [String], format: 'uuid', example: ['0190…'] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids!: string[];
}

export class BulkUpdateDto extends CaseIdsDto {
  @ApiProperty({ type: BulkPatchDto })
  @ValidateNested()
  @Type(() => BulkPatchDto)
  patch!: BulkPatchDto;
}

export class ImportTestCasesDto {
  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Suite for rows that name none',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  suiteId?: string | null;

  @ApiProperty({
    type: [CreateTestCaseDto],
    description: 'Rows parsed from CSV/Excel by the client (max 1000)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => CreateTestCaseDto)
  cases!: CreateTestCaseDto[];
}

const cleanTag = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/^[#@]+/, '') : value;

export class CreateTagDto {
  @ApiProperty({ example: 'smoke' })
  @Transform(cleanTag)
  @IsString()
  @Length(1, 40)
  name!: string;

  @ApiPropertyOptional({ example: '#6366f1', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateTagDto {
  @ApiPropertyOptional({ example: 'smoke' })
  @IsOptional()
  @Transform(cleanTag)
  @IsString()
  @Length(1, 40)
  name?: string;

  @ApiPropertyOptional({ example: '#6366f1', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class ExportTestCasesDto {
  @ApiPropertyOptional({
    type: [String],
    description: 'Optional subset of case UUIDs to export',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsUUID('all', { each: true })
  ids?: string[];

  @ApiPropertyOptional({ example: 'VPW' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(32)
  projectKey?: string;

  @ApiPropertyOptional({ enum: ['xlsx', 'csv', 'md'], default: 'xlsx' })
  @IsOptional()
  @IsIn(['xlsx', 'csv', 'md'])
  format?: 'xlsx' | 'csv' | 'md';
}
