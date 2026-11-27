import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { environment } from '../../../db/schema';

const ENVIRONMENTS = environment.enumValues;
type Environment = (typeof ENVIRONMENTS)[number];
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateProjectDto {
  @ApiProperty({
    example: 'VPW',
    description:
      '2–10 letters/digits, starts with a letter; used in TC-/REQ- ids',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z][A-Z0-9]{1,9}$/, {
    message: 'Key must be 2–10 letters or digits and start with a letter.',
  })
  key!: string;

  @ApiProperty({ example: 'VinaPay Wallet' })
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name!: string;

  @ApiPropertyOptional({
    example: 'Consumer e-wallet: top-up, QR payments, bill pay.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: ENVIRONMENTS, default: 'staging' })
  @IsOptional()
  @IsIn(ENVIRONMENTS)
  defaultEnvironment?: Environment;

  @ApiPropertyOptional({ example: 'https://staging.vinapay.vn' })
  @IsOptional()
  @IsUrl(
    { require_tld: false, require_protocol: true },
    { message: 'appUrl must be a full URL (https://…)' },
  )
  appUrl?: string;

  @ApiPropertyOptional({ example: ['React', 'Node.js', 'Playwright'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  stack?: string[];

  @ApiPropertyOptional({ example: '#3987e5' })
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, {
    message: 'color must be a hex colour like #3987e5',
  })
  color?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Defaults to the caller; must be a workspace member',
  })
  @IsOptional()
  @IsUUID()
  ownerId?: string;
}

export class UpdateProjectDto extends PartialType(CreateProjectDto) {}

export class ListProjectsQuery {
  @ApiPropertyOptional({ description: 'Search in name, key and description' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    description: 'true = archived projects, false (default) = active projects',
  })
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === true || value === 'true',
  )
  @IsBoolean()
  archived?: boolean;
}
