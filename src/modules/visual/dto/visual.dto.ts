import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const SNAPSHOT_FILTERS = [
  'review',
  'all',
  'passed',
  'approved',
  'rejected',
] as const;
export type SnapshotFilter = (typeof SNAPSHOT_FILTERS)[number];
export const SNAPSHOT_SOURCES = ['ci', 'website'] as const;
export const SNAPSHOT_BROWSERS = ['chromium', 'firefox', 'webkit'] as const;
export const SNAPSHOT_SORTS = ['newest', 'name', 'difference'] as const;
export type SnapshotSort = (typeof SNAPSHOT_SORTS)[number];

/** An empty "?q=" is the same as none. */
const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class ListSnapshotsQuery {
  @ApiPropertyOptional({
    enum: SNAPSHOT_FILTERS,
    default: 'review',
    description: 'review = new or changed',
  })
  @IsOptional()
  @IsIn(SNAPSHOT_FILTERS)
  filter?: SnapshotFilter;

  @ApiPropertyOptional({
    description: 'Text in the name or the test title, or a run number ("#16")',
  })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: SNAPSHOT_SOURCES })
  @IsOptional()
  @IsIn(SNAPSHOT_SOURCES)
  source?: (typeof SNAPSHOT_SOURCES)[number];

  @ApiPropertyOptional({ format: 'uuid', description: 'Only this CI run' })
  @IsOptional()
  @IsUUID()
  runId?: string;

  @ApiPropertyOptional({ enum: SNAPSHOT_BROWSERS })
  @IsOptional()
  @IsIn(SNAPSHOT_BROWSERS)
  browser?: (typeof SNAPSHOT_BROWSERS)[number];

  @ApiPropertyOptional({ example: '1440', description: 'Width in pixels' })
  @IsOptional()
  @Matches(/^\d{1,5}$/, { message: 'Width is a number of pixels.' })
  viewport?: string;

  @ApiPropertyOptional({
    enum: SNAPSHOT_SORTS,
    default: 'newest',
    description: 'difference = the most changed first',
  })
  @IsOptional()
  @IsIn(SNAPSHOT_SORTS)
  sort?: SnapshotSort;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

/** A rectangle to ignore, in percent of the screenshot. */
export class CreateMaskDto {
  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsNumber()
  @Min(0)
  @Max(100)
  x!: number;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsNumber()
  @Min(0)
  @Max(100)
  y!: number;

  @ApiProperty({ minimum: 0.1, maximum: 100 })
  @IsNumber()
  @Min(0.1)
  @Max(100)
  w!: number;

  @ApiProperty({ minimum: 0.1, maximum: 100 })
  @IsNumber()
  @Min(0.1)
  @Max(100)
  h!: number;

  @ApiPropertyOptional({ example: 'Clock' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  reason?: string;
}
