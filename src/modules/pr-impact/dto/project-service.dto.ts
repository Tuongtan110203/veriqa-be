import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { DEPENDENCY_KINDS, type DependencyKind } from '../service-graph';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
/** "services/payment" and "/services/payment/" are the folder "services/payment/"; "" or "/" = whole repository. */
const folder = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const p = value
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\/+/, '')
    .replace(/\/+$/, '');
  return p ? `${p}/` : '';
};

/** Contract globs: trimmed, without a leading "./", blank ones dropped, duplicates removed. */
const globs = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? [
        ...new Set(
          (value as unknown[])
            .map((v: unknown) =>
              typeof v === 'string' ? v.trim().replace(/^\.?\/+/, '') : v,
            )
            .filter((v) => v !== ''),
        ),
      ]
    : value;

const NAME = /^[a-z0-9][a-z0-9._-]{0,49}$/;
const NAME_MESSAGE =
  'Use lower-case letters, digits, ".", "_" or "-" (up to 50), starting with a letter or digit.';
const GITHUB_NAME = /^[A-Za-z0-9_.-]+$/;
const PREFIX = /^$|^[^/.][^\0]*\/$/;

export class CreateProjectServiceDto {
  @ApiProperty({
    example: 'payment',
    description: 'Short name; tests are linked by the tag service:<name>.',
  })
  @Transform(lower)
  @IsString()
  @Matches(NAME, { message: NAME_MESSAGE })
  name!: string;

  @ApiPropertyOptional({ example: 'Charges cards and wallets' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiProperty({ example: 'acme' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  @Matches(GITHUB_NAME, { message: 'Invalid GitHub repository owner.' })
  repoOwner!: string;

  @ApiProperty({ example: 'payment-service' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  @Matches(GITHUB_NAME, { message: 'Invalid GitHub repository name.' })
  repoName!: string;

  @ApiPropertyOptional({ example: 'main', default: 'main' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  defaultBranch?: string;

  @ApiPropertyOptional({
    example: 'services/payment/',
    description:
      'Monorepo: the folder of this service. Empty = the whole repository.',
  })
  @IsOptional()
  @Transform(folder)
  @IsString()
  @MaxLength(200)
  @Matches(PREFIX, { message: 'Give a folder inside the repository.' })
  pathPrefix?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['src/**/dto/**', 'src/modules/security/**'],
    description:
      'Globs (relative to the folder) of what other repositories rely on: DTOs, API routes, shared rules. A change there makes the tests of the repositories that depend on this one likely affected.',
  })
  @IsOptional()
  @Transform(globs)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @Length(1, 200, { each: true })
  @Matches(/^[^\0]*$/, { each: true })
  contractPaths?: string[];

  @ApiPropertyOptional({
    description:
      "Token that can read this repository. Omit it to use the CI connection's token or the workspace's GitHub account.",
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(10, 500)
  token?: string;
}

export class UpdateProjectServiceDto {
  @ApiPropertyOptional({ example: 'payment' })
  @IsOptional()
  @Transform(lower)
  @IsString()
  @Matches(NAME, { message: NAME_MESSAGE })
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiPropertyOptional({ example: 'main' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  defaultBranch?: string;

  @ApiPropertyOptional({ example: 'services/payment/' })
  @IsOptional()
  @Transform(folder)
  @IsString()
  @MaxLength(200)
  @Matches(PREFIX, { message: 'Give a folder inside the repository.' })
  pathPrefix?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['src/**/dto/**', 'src/modules/security/**'],
    description:
      'Globs (relative to the folder) of what other repositories rely on: DTOs, API routes, shared rules. A change there makes the tests of the repositories that depend on this one likely affected.',
  })
  @IsOptional()
  @Transform(globs)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @Length(1, 200, { each: true })
  @Matches(/^[^\0]*$/, { each: true })
  contractPaths?: string[];

  @ApiPropertyOptional({ description: 'A new token for this repository.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(10, 500)
  token?: string;
}

export class CreateDependencyDto {
  @ApiProperty({ format: 'uuid', description: 'The service that depends…' })
  @IsUUID()
  fromServiceId!: string;

  @ApiProperty({ format: 'uuid', description: '…on this one.' })
  @IsUUID()
  toServiceId!: string;

  @ApiPropertyOptional({ enum: DEPENDENCY_KINDS, default: 'calls' })
  @IsOptional()
  @IsIn(DEPENDENCY_KINDS)
  kind?: DependencyKind;

  @ApiPropertyOptional({ example: 'POST /charges' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  note?: string;
}
