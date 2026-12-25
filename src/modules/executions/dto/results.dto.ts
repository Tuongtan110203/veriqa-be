import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
import { list, MANUAL_RESULTS, type ManualResult, trim } from './runs.dto';

export class ListResultsQuery {
  @ApiPropertyOptional({
    description: `Comma-separated: ${MANUAL_RESULTS.join(', ')}`,
  })
  @IsOptional()
  @Transform(list)
  @IsArray()
  @IsIn([...MANUAL_RESULTS, 'flaky'], { each: true })
  status?: (ManualResult | 'flaky')[];

  @ApiPropertyOptional({ description: 'A member id, "me" or "none"' })
  @IsOptional()
  @Matches(
    /^(me|none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    { message: 'assignee must be a member id, "me" or "none"' },
  )
  assignee?: string;

  @ApiPropertyOptional({
    description:
      'true = results of quarantined tests, false = only results that count; left out = both',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  quarantined?: boolean;

  @ApiPropertyOptional({
    description: 'Matches title, case code, suite, file path, browser',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class UpdateResultDto {
  @ApiPropertyOptional({ enum: MANUAL_RESULTS })
  @IsOptional()
  @IsIn(MANUAL_RESULTS)
  status?: ManualResult;

  @ApiPropertyOptional({
    description: 'Optional project custom status tag',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  customStatus?: string | null;

  @ApiPropertyOptional({ description: 'What actually happened' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(10_000)
  actualResult?: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({ description: 'Time spent, ms' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(24 * 3600 * 1000)
  durationMs?: number;
}

export class BulkUpdateResultsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids!: string[];

  @ApiPropertyOptional({ enum: MANUAL_RESULTS })
  @IsOptional()
  @IsIn(MANUAL_RESULTS)
  status?: ManualResult;

  @ApiPropertyOptional({
    description: 'Optional project custom status tag',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  customStatus?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  assigneeId?: string | null;
}

export class UpdateStepDto {
  @ApiPropertyOptional({ enum: MANUAL_RESULTS })
  @IsOptional()
  @IsIn(MANUAL_RESULTS)
  status?: ManualResult;

  @ApiPropertyOptional({
    description: 'Optional project custom status tag',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  customStatus?: string | null;

  @ApiPropertyOptional({ description: 'What actually happened at this step' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  actual?: string;
}

export class CommentDto {
  @ApiProperty({
    example: 'Blocked by BUG-231, OTP service is down on staging',
  })
  @Transform(trim)
  @IsString()
  @Length(1, 5000)
  body!: string;
}

export class UploadAttachmentDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Attach to this step instead of the whole test',
  })
  @IsOptional()
  @IsUUID()
  stepId?: string;
}
