import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { environment } from '../../../db/schema';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const INGEST_ENVIRONMENTS = environment.enumValues;
export const INGEST_TRIGGERS = ['ci', 'api', 'schedule'] as const;
export const INGEST_RESULT_STATUSES = [
  'passed',
  'failed',
  'skipped',
  'flaky',
  'not_run',
] as const;
export const FINISH_RUN_STATUSES = ['passed', 'failed', 'cancelled'] as const;
export const ATTACHMENT_KINDS = [
  'screenshot',
  'trace',
  'video',
  'log',
  'dom_snapshot',
  'other',
] as const;

export class StartIngestRunDto {
  @ApiProperty({ example: 'Playwright E2E #482' })
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  name!: string;

  @ApiPropertyOptional({ example: 'Nightly regression on main' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: INGEST_ENVIRONMENTS, example: 'staging' })
  @IsOptional()
  @IsIn(INGEST_ENVIRONMENTS)
  environment?: (typeof INGEST_ENVIRONMENTS)[number];

  @ApiPropertyOptional({ enum: INGEST_TRIGGERS, example: 'ci' })
  @IsOptional()
  @IsIn(INGEST_TRIGGERS)
  trigger?: (typeof INGEST_TRIGGERS)[number];

  @ApiPropertyOptional({ example: 'v2.14.0-482' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  build?: string;

  @ApiPropertyOptional({ example: 'main' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  branch?: string;

  @ApiPropertyOptional({ example: 'a1b2c3d4e5f6' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  commitSha?: string;

  @ApiPropertyOptional({ example: 'github_actions' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  ciProvider?: string;

  @ApiPropertyOptional({
    example: 'https://github.com/org/repo/actions/runs/12345',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  ciUrl?: string;

  @ApiPropertyOptional({ example: ['chromium', 'firefox'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  browsers?: string[];

  @ApiPropertyOptional({ example: '2026-12-10T06:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  startedAt?: string;

  @ApiPropertyOptional({
    description: 'Explicit automated run group UUID',
  })
  @IsOptional()
  @IsUUID()
  runGroupId?: string;

  @ApiPropertyOptional({
    example: 'Authentication / Login',
    description: 'Automated run group path/name to match against existing groups',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  runGroup?: string;
}

export const INGEST_STEP_STATUSES = ['passed', 'failed', 'skipped'] as const;

export class IngestResultStepDto {
  @ApiProperty({ example: 'Click checkout button (120ms)' })
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  action!: string;

  @ApiProperty({ enum: INGEST_STEP_STATUSES, example: 'passed' })
  @IsIn(INGEST_STEP_STATUSES)
  status!: (typeof INGEST_STEP_STATUSES)[number];

  @ApiPropertyOptional({
    example: 'Expected "Payment Success", got "Payment Error"',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  actual?: string;

  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @IsInt()
  @Min(0)
  durationMs?: number;
}

export class IngestResultItemDto {
  @ApiProperty({ example: 'logs in with valid credentials @PAY-12' })
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  title!: string;

  @ApiProperty({ enum: INGEST_RESULT_STATUSES, example: 'passed' })
  @IsIn(INGEST_RESULT_STATUSES)
  status!: (typeof INGEST_RESULT_STATUSES)[number];

  @ApiPropertyOptional({ example: 'PAY-12' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  caseCode?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  testCaseId?: string;

  @ApiPropertyOptional({ example: 'Auth / Login' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  suiteName?: string;

  @ApiPropertyOptional({ example: 'tests/auth/login.spec.ts' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  filePath?: string;

  @ApiPropertyOptional({ example: 14 })
  @IsOptional()
  @IsInt()
  @Min(0)
  line?: number;

  @ApiPropertyOptional({ example: 'chromium' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  browser?: string;

  @ApiPropertyOptional({ example: 4120 })
  @IsOptional()
  @IsInt()
  @Min(0)
  durationMs?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  retries?: number;

  @ApiPropertyOptional({ example: 'Expected status 200, got 500' })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  errorMessage?: string;

  @ApiPropertyOptional({ example: 'Error: Expected status 200...' })
  @IsOptional()
  @IsString()
  @MaxLength(50000)
  stackTrace?: string;

  @ApiPropertyOptional({ example: '[stdout] navigating to /login' })
  @IsOptional()
  @IsString()
  @MaxLength(100000)
  stdout?: string;

  @ApiPropertyOptional({ example: '2026-12-10T06:00:01.000Z' })
  @IsOptional()
  @IsISO8601()
  startedAt?: string;

  @ApiPropertyOptional({ example: '2026-12-10T06:00:05.000Z' })
  @IsOptional()
  @IsISO8601()
  executedAt?: string;

  @ApiPropertyOptional({ type: [IngestResultStepDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => IngestResultStepDto)
  steps?: IngestResultStepDto[];
}

export class IngestResultsBatchDto {
  @ApiProperty({ type: [IngestResultItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => IngestResultItemDto)
  results!: IngestResultItemDto[];
}

export class RunReportLinkDto {
  @ApiProperty({
    example: 'https://github.com/org/repo/actions/runs/12345',
    description: 'The CI address the run was sent with',
  })
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  ciUrl!: string;

  @ApiProperty({ example: 'https://reports.example.com/12345' })
  @Transform(trim)
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  @MaxLength(1000)
  reportUrl!: string;
}

export class FinishIngestRunDto {
  @ApiPropertyOptional({ enum: FINISH_RUN_STATUSES, example: 'passed' })
  @IsOptional()
  @IsIn(FINISH_RUN_STATUSES)
  status?: (typeof FINISH_RUN_STATUSES)[number];

  @ApiPropertyOptional({ example: 18420 })
  @IsOptional()
  @IsInt()
  @Min(0)
  durationMs?: number;

  @ApiPropertyOptional({ example: '2026-12-10T06:05:00.000Z' })
  @IsOptional()
  @IsISO8601()
  finishedAt?: string;
}

export class UploadIngestAttachmentDto {
  @ApiPropertyOptional({ enum: ATTACHMENT_KINDS, example: 'screenshot' })
  @IsOptional()
  @IsIn(ATTACHMENT_KINDS)
  kind?: (typeof ATTACHMENT_KINDS)[number];
}
