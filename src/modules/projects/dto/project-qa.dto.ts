import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { environment } from '../../../db/schema';

const ENVIRONMENTS = environment.enumValues;
type Environment = (typeof ENVIRONMENTS)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const PLAN_STATUSES = ['active', 'completed', 'archived'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const READINESS_VALUES = ['ready', 'at_risk', 'blocked'] as const;
export type Readiness = (typeof READINESS_VALUES)[number];

export class CreateTestPlanDto {
  @ApiProperty({ example: 'Release v2.4.0' })
  @Transform(trim)
  @IsString()
  @Length(1, 160)
  name!: string;

  @ApiPropertyOptional({ example: 'Full regression before production deploy' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ example: 'v2.4.0' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  targetVersion?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  dueDate?: string;

  @ApiPropertyOptional({ enum: PLAN_STATUSES, default: 'active' })
  @IsOptional()
  @IsIn(PLAN_STATUSES)
  status?: PlanStatus;
}

export class UpdateTestPlanDto extends PartialType(CreateTestPlanDto) {}

export class AttachPlanRunsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  runIds!: string[];
}

export class SharedStepItemDto {
  @ApiProperty({ example: 'Click Sign In' })
  @Transform(trim)
  @IsString()
  @Length(1, 1000)
  action!: string;

  @ApiPropertyOptional({ example: 'admin@veriqa.io' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  data?: string | null;

  @ApiProperty({ example: 'Dashboard loads cleanly' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  expected?: string;
}

export class CreateSharedStepDto {
  @ApiProperty({ example: 'Login as Workspace Admin' })
  @Transform(trim)
  @IsString()
  @Length(1, 160)
  title!: string;

  @ApiProperty({ type: [SharedStepItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SharedStepItemDto)
  steps!: SharedStepItemDto[];
}

export class UpdateSharedStepDto extends PartialType(CreateSharedStepDto) {}

export class CreateEnvironmentDto {
  @ApiProperty({ example: 'Chrome · Staging' })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiPropertyOptional({ enum: ENVIRONMENTS, default: 'staging' })
  @IsOptional()
  @IsIn(ENVIRONMENTS)
  environment?: Environment;

  @ApiPropertyOptional({ example: 'chromium' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 40)
  browser?: string;

  @ApiPropertyOptional({ example: 'linux' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 40)
  os?: string;

  @ApiPropertyOptional({ example: 'https://staging.example.com' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  baseUrl?: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  variables?: Record<string, string>;
}

export class UpdateEnvironmentDto extends PartialType(CreateEnvironmentDto) {}

export const ISSUE_PROVIDERS = ['jira', 'linear'] as const;
export type IssueProvider = (typeof ISSUE_PROVIDERS)[number];

export class UpsertIssueIntegrationDto {
  @ApiProperty({ enum: ISSUE_PROVIDERS })
  @IsIn(ISSUE_PROVIDERS)
  provider!: IssueProvider;

  @ApiPropertyOptional({ example: 'https://myteam.atlassian.net' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  baseUrl?: string;

  @ApiProperty({ example: 'VER' })
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  projectKey!: string;

  @ApiPropertyOptional({ example: 'qa@company.com' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  email?: string;

  @ApiPropertyOptional({ description: 'Leave empty to keep existing token' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  apiToken?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class PushBugIssueDto {
  @ApiProperty({ enum: ISSUE_PROVIDERS })
  @IsIn(ISSUE_PROVIDERS)
  provider!: IssueProvider;
}

export class ListProjectQaQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ enum: PLAN_STATUSES })
  @IsOptional()
  @IsIn(PLAN_STATUSES)
  status?: PlanStatus;

  @ApiPropertyOptional({ enum: READINESS_VALUES })
  @IsOptional()
  @IsIn(READINESS_VALUES)
  readiness?: Readiness;

  @ApiPropertyOptional({ enum: ['recent', 'name', 'steps', 'due_date'] })
  @IsOptional()
  @IsIn(['recent', 'name', 'steps', 'due_date'])
  sort?: 'recent' | 'name' | 'steps' | 'due_date';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
