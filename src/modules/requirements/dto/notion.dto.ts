import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ConnectNotionTokenDto {
  @ApiProperty({
    example: 'ntn_1234567890abcdef',
    description: 'Notion Internal Integration Token (or OAuth access token).',
  })
  @Transform(trim)
  @IsString()
  @Length(10, 400)
  token!: string;
}

export class NotionOAuthStartQueryDto {
  @ApiPropertyOptional({ example: '/requirements' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  returnTo?: string;
}

export class ListNotionPagesQueryDto {
  @ApiPropertyOptional({ example: 'VietQR' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  projectId?: string;
}

export class ImportNotionDto {
  @ApiProperty({
    type: [String],
    example: ['1a2b3c4d-5e6f-7890-abcd-ef1234567890'],
    description: 'Notion page IDs or full notion.so page URLs (1–15 pages).',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(15)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  pageIds!: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  autoAnalyze?: boolean;
}

export class SyncNotionDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  reanalyze?: boolean;
}

export class PreviewNotionSyncDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  suggestWithAi?: boolean;
}

export class ApplyNotionSyncDto {
  @ApiProperty({ example: 'Login Spec v2' })
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  title!: string;

  @ApiProperty({ description: 'Updated Notion Markdown content.' })
  @IsString()
  @Length(20, 400_000)
  contentText!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  notionUrl!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  notionPath!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(64)
  sourceChangedAt!: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'User-approved acceptance criteria to append to this requirement.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(3, 1000, { each: true })
  approvedCriteria?: string[];

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  summary?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @Length(3, 500, { each: true })
  addRisks?: string[];
}
