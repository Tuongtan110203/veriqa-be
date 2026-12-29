import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsTimeZone } from '../../../common/time-zone';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** An emptied field means "not set". */
const trimOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

class WhenDto {
  @ApiProperty({ example: '01:00', description: 'Local time, HH:MM' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'atTime must be a time such as 01:00 or 18:30',
  })
  atTime!: string;

  @ApiProperty({ example: 'Asia/Ho_Chi_Minh' })
  @IsTimeZone()
  timezone!: string;

  @ApiProperty({
    example: [1, 2, 3, 4, 5],
    description: '1 = Monday … 7 = Sunday',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one day' })
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  days!: number[];
}

export class CreateTestScheduleDto extends WhenDto {
  @ApiProperty({ example: 'Nightly regression' })
  @Transform(trim)
  @IsString()
  @Length(1, 80)
  name!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    example: 'main',
    description: 'null = the default branch of the CI connection',
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(200)
  branch?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '@smoke',
    description:
      'One tag ("@smoke"): the tests that have it in the code or on their test case. Anything else: tests whose title or tag matches the pattern. null = all',
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(200)
  grep?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Only the automated tests of these suites and folders, with everything below them, as they are when the run starts. Not together with grep; empty = not limited to suites',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  suiteIds?: string[];
}

export class UpdateTestScheduleDto extends PartialType(CreateTestScheduleDto) {}

export class SaveTestReportDto extends WhenDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({
    nullable: true,
    example: 'main',
    description: 'Only runs of this branch; null = every branch',
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(200)
  branch?: string | null;

  @ApiProperty({ description: 'User ids', type: [String] })
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  recipients!: string[];

  @ApiProperty({ description: 'Also post it to the Slack channel' })
  @IsBoolean()
  slack!: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      'true = sent only when a test fails or a scheduled run did not work; false = also when everything passed',
  })
  @IsOptional()
  @IsBoolean()
  onlyFailures?: boolean;
}
