import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export const QUALITY_PRESETS = ['balanced', 'manual', 'cicd'] as const;
export type QualityPreset = (typeof QUALITY_PRESETS)[number];

export class ProjectQualityQuery {
  @ApiPropertyOptional({ example: 30, minimum: 1, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
}

export class AnalyticsOverviewQuery extends ProjectQualityQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ enum: QUALITY_PRESETS, default: 'balanced' })
  @IsOptional()
  @IsIn(QUALITY_PRESETS)
  preset?: QualityPreset;
}
