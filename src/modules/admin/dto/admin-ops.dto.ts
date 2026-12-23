import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from './admin.dto';

// ── alerts & digest ──

class DigestSettingsDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({
    minimum: 0,
    maximum: 23,
    description: 'hour of the day, in OPS_TIME_ZONE',
  })
  @IsInt()
  @Min(0)
  @Max(23)
  hour!: number;
}

class AiCostAlertDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({ description: 'US dollars spent on AI today' })
  @IsNumber()
  @Min(0.01)
  @Max(100_000)
  usdPerDay!: number;
}

class ErrorsAlertDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({ description: 'server errors within ten minutes' })
  @IsInt()
  @Min(1)
  @Max(100_000)
  perTenMinutes!: number;
}

class SignInsAlertDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({
    description: 'failed sign-ins from one address within fifteen minutes',
  })
  @IsInt()
  @Min(3)
  @Max(100_000)
  failedPerIp!: number;
}

class AlertsSettingsDto {
  @ApiProperty()
  @IsBoolean()
  payment!: boolean;

  @ApiProperty()
  @IsBoolean()
  unmatchedPayment!: boolean;

  @ApiProperty({ type: AiCostAlertDto })
  @ValidateNested()
  @Type(() => AiCostAlertDto)
  aiCost!: AiCostAlertDto;

  @ApiProperty({ type: ErrorsAlertDto })
  @ValidateNested()
  @Type(() => ErrorsAlertDto)
  errors!: ErrorsAlertDto;

  @ApiProperty({ type: SignInsAlertDto })
  @ValidateNested()
  @Type(() => SignInsAlertDto)
  signIns!: SignInsAlertDto;
}

export class OpsSettingsDto {
  @ApiProperty({ type: DigestSettingsDto })
  @ValidateNested()
  @Type(() => DigestSettingsDto)
  digest!: DigestSettingsDto;

  @ApiProperty({ type: AlertsSettingsDto })
  @ValidateNested()
  @Type(() => AlertsSettingsDto)
  alerts!: AlertsSettingsDto;
}

export class DigestSendDto {
  @ApiPropertyOptional({ description: 'to every admin (default: only you)' })
  @IsOptional()
  @IsBoolean()
  everyone?: boolean;
}

// ── system errors ──

export class SystemEventsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['http', 'mail', 'webhook', 'job'] })
  @IsOptional()
  @IsIn(['', 'http', 'mail', 'webhook', 'job'])
  kind = '';

  @ApiPropertyOptional({
    default: 7,
    description: '0 = everything kept (30 days)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(30)
  days = 7;
}

// ── discount codes ──

export class CreateCouponDto {
  @ApiProperty({ example: 'LAUNCH50' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z0-9_-]{3,32}$/, {
    message: 'code must be 3–32 letters, digits, - or _',
  })
  code!: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  percentOff?: number;

  @ApiPropertyOptional({ minimum: 1000 })
  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(100_000_000)
  amountOffVnd?: number;

  @ApiPropertyOptional({
    type: [String],
    enum: ['team', 'business'],
    description: 'none = every paid plan',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsIn(['team', 'business'], { each: true })
  plans?: string[];

  @ApiPropertyOptional({
    type: [String],
    enum: ['monthly', 'annual'],
    description: 'none = both',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsIn(['monthly', 'annual'], { each: true })
  cycles?: string[];

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  maxRedemptions?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class CouponActiveDto {
  @ApiProperty()
  @IsBoolean()
  active!: boolean;
}

// ── a workspace's own limits ──

/** Each limit: a number, null = unlimited, left out = the plan's. */
export class LimitsDto {
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  editors?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  projects?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  testCases?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  aiTurnsPerMonth?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'bytes' })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt()
  @Min(0)
  @Max(1e15)
  storageBytes?: number | null;
}
