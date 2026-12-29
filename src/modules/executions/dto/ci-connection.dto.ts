import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { ONE_TAG } from '../ci-selection';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpsertCiConnectionDto {
  @ApiProperty({ example: 'Tuongtan110203' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  @Matches(/^[A-Za-z0-9_.-]+$/, { message: 'Invalid GitHub repository owner.' })
  repoOwner!: string;

  @ApiProperty({ example: 'veriqa-pw-demo' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  @Matches(/^[A-Za-z0-9_.-]+$/, { message: 'Invalid GitHub repository name.' })
  repoName!: string;

  @ApiPropertyOptional({ example: 'playwright.yml', default: 'playwright.yml' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  workflowId?: string;

  @ApiPropertyOptional({ example: 'main', default: 'main' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  defaultBranch?: string;

  @ApiPropertyOptional({
    example: 'github_pat_...',
    description:
      'GitHub PAT with Actions read/write scope. Required on first connect.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(10, 500)
  githubToken?: string;
}

export class TriggerCiDto {
  @ApiPropertyOptional({ example: 'main' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  branch?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Run only the automated tests of these suites and their sub-suites. Empty: whatever the workflow runs by default. Needs the grep input in the workflow.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  suiteIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Run the automated tests with any of these tags (together with suiteIds: the union)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Run these automated test cases (together with suiteIds and tags: the union)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  testCaseIds?: string[];

  @ApiPropertyOptional({
    example: '@visual',
    description:
      'Run every test with this tag: in the code (also without a test case in Veriqa) or on its test case. Not together with suiteIds, tags or testCaseIds.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/^@/, '') : value,
  )
  @IsString()
  @Length(1, 60)
  @Matches(ONE_TAG, { message: 'Enter one tag, such as @smoke.' })
  codeTag?: string;
}
