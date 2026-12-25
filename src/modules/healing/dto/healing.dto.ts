import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { healStatus } from '../../../db/schema';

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

export class VerifyHealDto {
  @ApiPropertyOptional({
    description:
      'Playwright project (browser) to run; needs a `project` input on the workflow',
    example: 'firefox',
  })
  @IsOptional()
  // reaches the customer's workflow: plain names only
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,49}$/)
  browser?: string;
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

export class ListHealsQuery {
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
  @Max(100)
  pageSize?: number;

  @ApiPropertyOptional({ enum: healStatus.enumValues })
  @IsOptional()
  @IsString()
  status?: string;
}
