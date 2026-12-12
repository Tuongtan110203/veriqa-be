import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const ALLOWED_TOKEN_SCOPES = [
  'results:write',
  'runs:write',
  'cases:read',
  'mcp:read',
  'mcp:run',
  'mcp:write',
] as const;

export type ApiTokenScope = (typeof ALLOWED_TOKEN_SCOPES)[number];

export class ListApiTokensQuery {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class CreateApiTokenDto {
  @ApiProperty({ example: 'GitHub Actions – e2e' })
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  name!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Restrict token to a single project (null = all workspace projects)',
  })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({
    example: ['results:write'],
    enum: ALLOWED_TOKEN_SCOPES,
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsIn(ALLOWED_TOKEN_SCOPES, { each: true })
  scopes?: ApiTokenScope[];

  @ApiPropertyOptional({ example: '2027-01-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}
