import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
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

export class ListSnapshotsQuery {
  @ApiPropertyOptional({
    enum: SNAPSHOT_FILTERS,
    default: 'review',
    description: 'review = new or changed',
  })
  @IsOptional()
  @IsIn(SNAPSHOT_FILTERS)
  filter?: SnapshotFilter;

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
