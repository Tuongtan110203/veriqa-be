import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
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
import { bugResolution, bugStatus, priority } from '../../../db/schema';

export const BUG_STATUSES = bugStatus.enumValues;
export const BUG_SEVERITIES = priority.enumValues;
export type BugStatus = (typeof BUG_STATUSES)[number];
export type BugSeverity = (typeof BUG_SEVERITIES)[number];
export const BUG_RESOLUTIONS = bugResolution.enumValues;
export type BugResolution = (typeof BUG_RESOLUTIONS)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const list = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').filter(Boolean) : value;
/** May be omitted, but not null. */
const provided = (_: unknown, v: unknown) => v !== undefined;

export class CreateBugDto {
  @ApiPropertyOptional({
    example: 'Top-up fails with a 500',
    description: 'Optional when resultId or clusterId is given',
  })
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @Length(3, 300)
  title?: string;

  @ApiPropertyOptional({
    description: 'Filled from the failed test when omitted',
  })
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(20_000)
  description?: string;

  @ApiPropertyOptional({ enum: BUG_SEVERITIES, default: 'medium' })
  @ValidateIf(provided)
  @IsIn(BUG_SEVERITIES)
  severity?: BugSeverity;

  @ApiPropertyOptional({ example: 'staging' })
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  environment?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  testCaseId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A test of a run; also links its run and test case',
  })
  @IsOptional()
  @IsUUID()
  resultId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'A failure cluster' })
  @IsOptional()
  @IsUUID()
  clusterId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'A screenshot of Visual Regression: the bug keeps its pictures and the screenshot becomes rejected',
  })
  @IsOptional()
  @IsUUID()
  snapshotId?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(20_000)
  stepsToReproduce?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  expectedResult?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  actualResult?: string;

  @ApiPropertyOptional({ example: '1.4.0' })
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  foundInVersion?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  fixedInVersion?: string;

  @ApiPropertyOptional({ enum: BUG_SEVERITIES, default: 'medium' })
  @ValidateIf(provided)
  @IsIn(BUG_SEVERITIES)
  priority?: BugSeverity;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The tester who verifies the fix',
  })
  @IsOptional()
  @IsUUID()
  qaAssigneeId?: string | null;

  @ApiPropertyOptional({
    default: true,
    description: 'Copy the files of the failed test to the bug',
  })
  @ValidateIf(provided)
  @IsBoolean()
  copyEvidence?: boolean;
}

/** What a new bug would be filled with. */
export class BugDraftQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  testCaseId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  resultId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  clusterId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A screenshot of Visual Regression',
  })
  @IsOptional()
  @IsUUID()
  snapshotId?: string;
}

export class UpdateBugDto {
  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @Length(3, 300)
  title?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(20_000)
  description?: string;

  @ApiPropertyOptional({ enum: BUG_SEVERITIES })
  @ValidateIf(provided)
  @IsIn(BUG_SEVERITIES)
  severity?: BugSeverity;

  @ApiPropertyOptional({ enum: BUG_STATUSES })
  @ValidateIf(provided)
  @IsIn(BUG_STATUSES)
  status?: BugStatus;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  environment?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'null unassigns',
  })
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(20_000)
  stepsToReproduce?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  expectedResult?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  actualResult?: string;

  @ApiPropertyOptional({ example: '1.4.0' })
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  foundInVersion?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  fixedInVersion?: string;

  @ApiPropertyOptional({ enum: BUG_SEVERITIES, default: 'medium' })
  @ValidateIf(provided)
  @IsIn(BUG_SEVERITIES)
  priority?: BugSeverity;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The tester who verifies the fix',
  })
  @IsOptional()
  @IsUUID()
  qaAssigneeId?: string | null;

  @ApiPropertyOptional({
    enum: BUG_RESOLUTIONS,
    nullable: true,
    description: 'Kept only while the bug is resolved, closed or rejected',
  })
  @IsOptional()
  @IsIn(BUG_RESOLUTIONS)
  resolution?: BugResolution | null;
}

export class ListBugsQuery {
  @ApiPropertyOptional({ description: 'Matches title and code (BUG-3)' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({
    description: `Comma-separated: ${BUG_STATUSES.join()}`,
  })
  @IsOptional()
  @Transform(list)
  @IsArray()
  @IsIn(BUG_STATUSES, { each: true })
  status?: BugStatus[];

  @ApiPropertyOptional({ enum: BUG_SEVERITIES })
  @IsOptional()
  @IsIn(BUG_SEVERITIES)
  severity?: BugSeverity;

  @ApiPropertyOptional({ description: 'A member id, "me" or "none"' })
  @IsOptional()
  @Matches(
    /^(me|none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    { message: 'assignee must be a member id, "me" or "none"' },
  )
  assignee?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  resultId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  clusterId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  testCaseId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Raised from this screenshot of Visual Regression',
  })
  @IsOptional()
  @IsUUID()
  snapshotId?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class CreateBugCommentDto {
  @ApiProperty({ example: 'Reproduced on staging.' })
  @Transform(trim)
  @IsString()
  @Length(1, 5000)
  body!: string;
}
