import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** May be omitted, but not null. */
const provided = (_: unknown, v: unknown) => v !== undefined;
const URL_OPTIONS = {
  protocols: ['http', 'https'],
  require_protocol: true,
  require_tld: false, // localhost and intranet names
};

export class SaveLoginDto {
  @ApiProperty({ example: 'https://app.example.com/login' })
  @Transform(trim)
  @IsUrl(URL_OPTIONS)
  @MaxLength(2000)
  loginUrl!: string;

  @ApiProperty({ example: 'qa@example.com' })
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  username!: string;

  @ApiPropertyOptional({
    description: 'Required the first time; leave out to keep the saved one',
  })
  @ValidateIf(provided)
  @IsString()
  @Length(1, 500)
  password?: string;

  @ApiPropertyOptional({
    description: 'CSS selector; found automatically when empty',
    nullable: true,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  usernameSelector?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  passwordSelector?: string | null;

  @ApiPropertyOptional({
    description: 'Pressing Enter is used when empty',
    nullable: true,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  submitSelector?: string | null;
}

export class CreateTargetDto {
  @ApiProperty({ example: 'Dashboard' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name!: string;

  @ApiProperty({ example: 'https://app.example.com/dashboard' })
  @Transform(trim)
  @IsUrl(URL_OPTIONS)
  @MaxLength(2000)
  url!: string;

  @ApiPropertyOptional({ default: 1366, minimum: 320, maximum: 3840 })
  @ValidateIf(provided)
  @IsInt()
  @Min(320)
  @Max(3840)
  width?: number;

  @ApiPropertyOptional({ default: true })
  @ValidateIf(provided)
  @IsBoolean()
  fullPage?: boolean;

  @ApiPropertyOptional({
    default: true,
    description: 'false for a page seen before signing in, like the login page',
  })
  @ValidateIf(provided)
  @IsBoolean()
  signedIn?: boolean;

  @ApiPropertyOptional({
    default: 1000,
    description: 'Extra wait after the page loads, in ms',
  })
  @ValidateIf(provided)
  @IsInt()
  @Min(0)
  @Max(15_000)
  waitMs?: number;
}

export class UpdateTargetDto {
  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @IsUrl(URL_OPTIONS)
  @MaxLength(2000)
  url?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @IsInt()
  @Min(320)
  @Max(3840)
  width?: number;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @IsBoolean()
  fullPage?: boolean;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @IsBoolean()
  signedIn?: boolean;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @IsInt()
  @Min(0)
  @Max(15_000)
  waitMs?: number;
}

export class ScheduleDto {
  @ApiProperty({ enum: ['off', 'hourly', 'daily', 'weekly'] })
  @IsIn(['off', 'hourly', 'daily', 'weekly'])
  every!: 'off' | 'hourly' | 'daily' | 'weekly';
}
