import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const FAILURE_CLASSES = [
  'product_bug',
  'test_script_issue',
  'environment',
  'flaky_timing',
  'test_data',
] as const;

export type FailureClass = (typeof FAILURE_CLASSES)[number];

export const FAILURE_STATUSES = [
  'new',
  'investigating',
  'resolved',
  'ignored',
] as const;

export type FailureStatus = (typeof FAILURE_STATUSES)[number];

/** List filters: "open" = new + investigating; "unclassified" = no class yet. */
export const STATUS_FILTERS = [...FAILURE_STATUSES, 'open'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export const CLASS_FILTERS = [...FAILURE_CLASSES, 'unclassified'] as const;
export type ClassFilter = (typeof CLASS_FILTERS)[number];
export const FAILURE_SORTS = ['recent', 'occurrences', 'tests'] as const;
export type FailureSort = (typeof FAILURE_SORTS)[number];

export class ListFailuresQuery {
  @ApiPropertyOptional({ example: 'timeout' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(trim)
  q?: string;

  @ApiPropertyOptional({
    enum: CLASS_FILTERS,
    description: 'unclassified = not classified yet',
  })
  @IsOptional()
  @IsIn(CLASS_FILTERS)
  classification?: ClassFilter;

  @ApiPropertyOptional({
    enum: STATUS_FILTERS,
    description: 'open = new or investigating',
  })
  @IsOptional()
  @IsIn(STATUS_FILTERS)
  status?: StatusFilter;

  @ApiPropertyOptional({
    enum: ['me'],
    description: 'me = assigned to the caller',
  })
  @IsOptional()
  @IsIn(['me'])
  assignee?: 'me';

  @ApiPropertyOptional({
    enum: FAILURE_SORTS,
    default: 'recent',
    description:
      'recent = last seen first; occurrences = most failures; tests = most tests affected',
  })
  @IsOptional()
  @IsIn(FAILURE_SORTS)
  sort?: FailureSort;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only the clusters with a failure in this run',
  })
  @IsOptional()
  @IsUUID()
  runId?: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export class UpdateFailureClusterDto {
  @ApiPropertyOptional({ enum: FAILURE_STATUSES })
  @IsOptional()
  @IsIn(FAILURE_STATUSES)
  status?: FailureStatus;

  @ApiPropertyOptional({ enum: FAILURE_CLASSES })
  @IsOptional()
  @IsIn(FAILURE_CLASSES)
  classification?: FailureClass;

  @ApiPropertyOptional({ nullable: true, format: 'uuid' })
  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({
    description: 'Positions (from 0) of the investigation steps already done',
    type: [Number],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(19, { each: true })
  investigationDone?: number[];
}

export const FEEDBACK_REASONS = [
  'inaccurate',
  'incomplete',
  'wrong_action',
  'outdated_docs',
  'wrong_language',
  'other',
] as const;

export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

export class MessageFeedbackDto {
  @ApiProperty({ enum: ['up', 'down'], nullable: true })
  @ValidateIf((_, v) => v !== null)
  @IsIn(['up', 'down'])
  rating!: 'up' | 'down' | null;

  @ApiPropertyOptional({ enum: FEEDBACK_REASONS, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(FEEDBACK_REASONS)
  reason?: FeedbackReason | null;

  @ApiPropertyOptional({ maxLength: 500, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Transform(trim)
  @MaxLength(500)
  note?: string | null;
}

export class ListFeedbackQuery {
  @ApiPropertyOptional({ enum: ['up', 'down'] })
  @IsOptional()
  @IsIn(['up', 'down'])
  rating?: 'up' | 'down';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 10, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

export class AnalyzeRunDto {
  @ApiPropertyOptional({
    description: 'Re-analyze clusters that already have AI analysis.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  reanalyze?: boolean;
}

export const FLAKY_STATES = ['active', 'quarantined', 'ready', 'mine'] as const;
export type FlakyState = (typeof FLAKY_STATES)[number];

export class ListFlakyTestsQuery {
  @ApiPropertyOptional({
    enum: FLAKY_STATES,
    description:
      'active = not quarantined, ready = quarantined and stable again, mine = assigned to me',
  })
  @IsOptional()
  @IsIn(FLAKY_STATES)
  state?: FlakyState;

  @ApiPropertyOptional({ example: 0.1 })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  @Max(1)
  minScore?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  quarantinedOnly?: boolean;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}

export class UpdateFlakyTestDto {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description: 'Who takes care of the test; null = nobody',
  })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  assigneeId!: string | null;
}

export class QuarantineCaseDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  quarantined!: boolean;
}

/** ai: the assistant answers; expert: only the Veriqa team does. */
export const ASSISTANT_CHANNELS = ['ai', 'expert'] as const;
export type AssistantChannel = (typeof ASSISTANT_CHANNELS)[number];

export class ListConversationsQuery {
  @ApiPropertyOptional({
    enum: ASSISTANT_CHANNELS,
    description: 'Only these; empty: both',
  })
  @IsOptional()
  @IsIn(ASSISTANT_CHANNELS)
  channel?: AssistantChannel;
}

export class AssistantChatDto {
  @ApiProperty({ example: 'Why did the latest run fail?' })
  @IsString()
  @Transform(trim)
  @MinLength(1)
  @MaxLength(4000)
  message!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @ApiPropertyOptional({
    enum: ASSISTANT_CHANNELS,
    default: 'ai',
    description:
      'Who a new conversation is with: the AI, or the people of the Veriqa team (no AI, no AI budget)',
  })
  @IsOptional()
  @IsIn(ASSISTANT_CHANNELS)
  channel?: AssistantChannel;

  @ApiPropertyOptional({ example: '/failure-analysis' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(trim)
  pathname?: string;
}

export class UpdateFailureSettingsDto {
  @ApiPropertyOptional({
    description:
      'When a CI run finishes with failures, also explain the new groups with AI (spends AI turns, in the name of the admin who switched it on)',
  })
  @ValidateIf(
    (o: UpdateFailureSettingsDto) => o.autoAnalyzeWithAi !== undefined,
  )
  @IsBoolean()
  autoAnalyzeWithAi?: boolean;

  @ApiPropertyOptional({
    description: 'New groups the AI explains by itself per CI run',
    minimum: 1,
    maximum: 50,
    default: 10,
  })
  @ValidateIf((o: UpdateFailureSettingsDto) => o.maxGroupsPerRun !== undefined)
  @IsInt()
  @Min(1)
  @Max(50)
  maxGroupsPerRun?: number;
}
