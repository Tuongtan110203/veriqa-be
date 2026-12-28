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
} from 'class-validator';
import {
  environment,
  runKind,
  runStatus,
  testResult,
} from '../../../db/schema';

export const ENVIRONMENTS = environment.enumValues;
export const RUN_KINDS = runKind.enumValues;
export const RUN_STATUSES = runStatus.enumValues;
export const RESULTS = testResult.enumValues;
/** Statuses a tester can set (flaky is computed for automated runs only). */
export const MANUAL_RESULTS = [
  'not_run',
  'passed',
  'failed',
  'blocked',
  'skipped',
  'retest',
] as const satisfies readonly (typeof RESULTS)[number][];
export type ManualResult = (typeof MANUAL_RESULTS)[number];

/** Largest manual run (cases copied into it at creation). */
export const MAX_RUN_CASES = 2000;

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** "a,b" or ["a","b"] (repeated query param) → ["a","b"] */
export const list = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return undefined;
  const parts: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [value];
  return parts
    .map((v) => (typeof v === 'string' ? v.trim() : v))
    .filter((v) => v !== '');
};

export class ListRunsQuery {
  @ApiPropertyOptional({ enum: RUN_KINDS })
  @IsOptional()
  @IsIn(RUN_KINDS)
  kind?: (typeof RUN_KINDS)[number];

  @ApiPropertyOptional({
    description: `Comma-separated: ${RUN_STATUSES.join(', ')}`,
  })
  @IsOptional()
  @Transform(list)
  @IsArray()
  @IsIn(RUN_STATUSES, { each: true })
  status?: (typeof RUN_STATUSES)[number][];

  @ApiPropertyOptional({ enum: ENVIRONMENTS })
  @IsOptional()
  @IsIn(ENVIRONMENTS)
  environment?: (typeof ENVIRONMENTS)[number];

  @ApiPropertyOptional({ description: 'Matches name, #number, build, branch' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({
    description: 'Filter by run group UUID or "none" for ungrouped',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  runGroupId?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class CreateRunDto {
  @ApiProperty({ example: 'Regression v2.3 — Sprint 14' })
  @Transform(trim)
  @IsString()
  @Length(3, 200)
  name!: string;

  @ApiPropertyOptional({ example: 'Full regression before the 2.3 release' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiProperty({ enum: ENVIRONMENTS, example: 'staging' })
  @IsIn(ENVIRONMENTS)
  environment!: (typeof ENVIRONMENTS)[number];

  @ApiPropertyOptional({ example: '2.3.0-rc.1', nullable: true })
  @IsOptional()
  @Transform(trim)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  build?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'Cases to include (with suiteIds / all: the union)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RUN_CASES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  caseIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Every live case in these suites and their sub-suites',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  suiteIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Every live case with any of these tags',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @ApiPropertyOptional({
    description: 'Every live case of the project (except deprecated)',
  })
  @IsOptional()
  @IsBoolean()
  all?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Assign every test to this member',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Optional run group / subgroup to place this run in',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  runGroupId?: string | null;
}

class RunFieldsDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @Length(3, 200)
  name!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  description!: string;

  @ApiProperty({ enum: ENVIRONMENTS })
  @IsIn(ENVIRONMENTS)
  environment!: (typeof ENVIRONMENTS)[number];

  @ApiProperty({ nullable: true })
  @Transform(trim)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  build!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  runGroupId?: string | null;
}

export class UpdateRunDto extends PartialType(RunFieldsDto) {}

export class RerunDto {
  @ApiPropertyOptional({
    enum: MANUAL_RESULTS,
    isArray: true,
    default: ['failed', 'blocked', 'retest'],
    description: 'Copy the tests that ended with these statuses',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(MANUAL_RESULTS, { each: true })
  statuses?: ManualResult[];

  @ApiPropertyOptional({ description: 'Default: "<name> (rerun)"' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(3, 200)
  name?: string;
}

export class ReportQuery {
  @ApiPropertyOptional({
    example: 'Asia/Ho_Chi_Minh',
    description: 'IANA time zone for dates in the file (default UTC)',
  })
  @IsOptional()
  @Matches(/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/, {
    message: 'tz must be an IANA time zone such as Asia/Ho_Chi_Minh',
  })
  tz?: string;
}
