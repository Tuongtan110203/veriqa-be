import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** May be omitted, but not null. */
const provided = (_: unknown, v: unknown) => v !== undefined;

/**
 * A spec file inside the repository. Only *.spec / *.test files in normal folders: a script must never be
 * able to overwrite workflows, config or source code through a pull request.
 */
export const SPEC_PATH =
  /^(?:[A-Za-z0-9_@-][A-Za-z0-9_.@-]*\/)*[A-Za-z0-9_@-][A-Za-z0-9_.@-]*\.(?:spec|test)\.(?:ts|js)$/;
const PATH_MESSAGE =
  'path must be a relative *.spec.ts or *.test.ts file, such as tests/login.spec.ts';

export class GenerateScriptDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  caseIds!: string[];

  @ApiPropertyOptional({
    example: 'tests/auth/logout.spec.ts',
    description: 'Derived from the first case when omitted',
  })
  @ValidateIf(provided)
  @Transform(trim)
  @Length(1, 200)
  @Matches(SPEC_PATH, { message: PATH_MESSAGE })
  path?: string;

  @ApiPropertyOptional({
    description:
      'Base URL, selectors, page objects or an example spec to follow',
  })
  @ValidateIf(provided)
  @Transform(trim)
  @IsString()
  @MaxLength(8000)
  hints?: string;

  @ApiPropertyOptional({
    description:
      'Read the connected repository and follow its structure (default when connected)',
  })
  @ValidateIf(provided)
  @IsBoolean()
  useRepo?: boolean;
}

export class SupportFileDto {
  @ApiProperty({ example: 'pages/login.page.ts' })
  @IsString()
  @Length(1, 200)
  path!: string;

  @ApiProperty()
  @IsString()
  @Length(1, 100_000)
  content!: string;
}

export class UpdateScriptDto {
  @ApiPropertyOptional()
  @ValidateIf(provided)
  @IsString()
  @Length(1, 100_000)
  content?: string;

  @ApiPropertyOptional()
  @ValidateIf(provided)
  @Transform(trim)
  @Length(1, 200)
  @Matches(SPEC_PATH, { message: PATH_MESSAGE })
  path?: string;

  @ApiPropertyOptional({
    type: [SupportFileDto],
    description:
      'New content of support files; the list replaces them (leave one out to drop it)',
  })
  @ValidateIf(provided)
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => SupportFileDto)
  files?: SupportFileDto[];
}
