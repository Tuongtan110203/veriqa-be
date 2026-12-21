import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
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
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class TestomatConnectionDto {
  @ApiPropertyOptional({
    example: 'tstmt_live_xxxxxxxxxxxx',
    description: 'Testomat.io API token (optional once saved for this project)',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 2000)
  apiToken?: string;

  @ApiPropertyOptional({
    example: 'savoy-3e4f3',
    description:
      'Testomat.io project slug/ID (optional once saved for this project)',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{1,120}$/, {
    message:
      'testomatProjectId must contain only letters, numbers, hyphens, or underscores',
  })
  testomatProjectId?: string;

  @ApiPropertyOptional({
    example: 'https://app.testomat.io',
    description:
      'Optional Testomat.io server URL (defaults to https://app.testomat.io)',
  })
  @IsOptional()
  @Transform(trim)
  @IsUrl({ require_tld: false, protocols: ['http', 'https'] })
  @MaxLength(300)
  baseUrl?: string;

  @ApiPropertyOptional({
    example: 'main',
    description: 'Optional Testomat.io branch slug',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  branch?: string;
}

export class ImportTestomatDto extends TestomatConnectionDto {
  @ApiProperty({
    example: ['1c51a53a', '60f64c58'],
    description:
      'Selected Testomat.io suite IDs (folders or file suites) to import',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 120, { each: true })
  suiteIds!: string[];

  @ApiPropertyOptional({
    default: true,
    description:
      'When true, selecting a folder suite also imports all nested child suites',
  })
  @IsOptional()
  @IsBoolean()
  includeChildSuites?: boolean;

  @ApiPropertyOptional({
    default: true,
    description:
      'When true, recreates the selected Testomat.io suite/folder hierarchy in Veriqa',
  })
  @IsOptional()
  @IsBoolean()
  preserveHierarchy?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Optional Veriqa parent suite/folder UUID to import into',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  targetSuiteId?: string | null;

  @ApiPropertyOptional({
    enum: ['draft', 'active'],
    default: 'draft',
    description: 'Initial status for imported test cases',
  })
  @IsOptional()
  @IsIn(['draft', 'active'])
  defaultStatus?: 'draft' | 'active';
}
