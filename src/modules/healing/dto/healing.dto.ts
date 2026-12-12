import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class UpdateHealingPolicyDto {
  @ApiPropertyOptional({ enum: ['off', 'suggest', 'auto_apply'] })
  @IsOptional()
  @IsIn(['off', 'suggest', 'auto_apply'])
  mode?: 'off' | 'suggest' | 'auto_apply';

  @ApiPropertyOptional({ minimum: 0.5, maximum: 1 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.5)
  @Max(1)
  autoApplyMinConfidence?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireRerun?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  openPullRequest?: boolean;

  @ApiPropertyOptional({
    description: 'Scan by itself when a CI run fails (spends AI budget)',
  })
  @IsOptional()
  @IsBoolean()
  autoScan?: boolean;
}

export class ApproveHealDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Defaults to the best suggestion',
  })
  @IsOptional()
  @IsUUID()
  candidateId?: string;
}
