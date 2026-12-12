import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  COVERAGE_DEPTHS,
  type CoverageDepth,
  SCENARIO_KINDS,
} from '../prompts';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const trimArray = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value)
    ? (value as unknown[]).map((v): unknown =>
        typeof v === 'string' ? v.trim() : v,
      )
    : value;
/** multipart fields arrive as strings */
const bool = ({ value }: { value: unknown }) =>
  value === 'true' || value === true
    ? true
    : value === 'false' || value === false
      ? false
      : value;

/** Fields sent next to the file in POST /projects/:projectId/requirements (multipart/form-data). */
export class UploadRequirementDto {
  @ApiPropertyOptional({
    description:
      'Defaults to the file name; replaced by the AI title after analysis unless set here.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(3, 200)
  title?: string;

  @ApiPropertyOptional({
    default: true,
    description: 'Start AI analysis right after the upload.',
  })
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  autoAnalyze?: boolean;
}

export class UpdateRequirementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(3, 200)
  title?: string;

  @ApiPropertyOptional({ nullable: true, example: 'Payments' })
  @IsOptional()
  @Transform(trim)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(80)
  module?: string | null;
}

export class LinkTestCaseDto {
  @ApiPropertyOptional({
    type: [String],
    example: ['AC1', 'AC3'],
    description:
      'Acceptance criteria this case covers (replaces earlier ones for this requirement).',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @Matches(/^AC\d{1,3}$/, {
    each: true,
    message: 'Criteria are codes like AC1.',
  })
  criteria?: string[];
}

export class GenerateTestsDto {
  @ApiPropertyOptional({
    enum: SCENARIO_KINDS,
    isArray: true,
    default: SCENARIO_KINDS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(SCENARIO_KINDS, { each: true })
  kinds?: (typeof SCENARIO_KINDS)[number][];

  @ApiPropertyOptional({
    enum: COVERAGE_DEPTHS,
    default: 'standard',
    description:
      'Controls how thorough the AI plan should be without artificially cutting generated cases.',
  })
  @IsOptional()
  @IsIn(COVERAGE_DEPTHS)
  depth?: CoverageDepth;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 100,
    description:
      'Optional hard cap on generated cases. Omit to display every test case the AI produces.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  maxCases?: number;

  @ApiPropertyOptional({
    example: 'Focus on VND amounts and Vietnamese error messages.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  instructions?: string;
}

export class ReviewGeneratedDto {
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'Generated cases to turn into real test cases.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  accept?: string[];

  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  reject?: string[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'Put rejected cases back to “new”.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  restore?: string[];

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Suite for accepted cases (none = no suite).',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  suiteId?: string | null;

  @ApiProperty({
    enum: ['draft', 'active'],
    default: 'active',
    required: false,
  })
  @IsOptional()
  @IsIn(['draft', 'active'])
  status?: 'draft' | 'active';
}

export class AddCriteriaDto {
  @ApiProperty({
    type: [String],
    example: ['Verify account locks for 15 minutes after 5 failed attempts.'],
    description:
      '1–10 acceptance criteria texts to append (e.g. promoted from risks).',
  })
  @Transform(trimArray)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @Length(3, 1000, { each: true })
  texts!: string[];
}
