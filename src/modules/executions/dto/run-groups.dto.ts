import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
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
  Min,
  ValidateIf,
} from 'class-validator';
import { RUN_KINDS, trim } from './runs.dto';

export class CreateRunGroupDto {
  @ApiProperty({ example: 'Release: BC' })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiPropertyOptional({ enum: RUN_KINDS, default: 'manual' })
  @IsOptional()
  @IsIn(RUN_KINDS)
  kind?: (typeof RUN_KINDS)[number];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  position?: number;
}

export class UpdateRunGroupDto extends PartialType(CreateRunGroupDto) {}

export const MAX_GROUP_SUITES = 1000;

export class RunGroupsFromSuitesDto {
  @ApiProperty({ enum: RUN_KINDS })
  @IsIn(RUN_KINDS)
  kind!: (typeof RUN_KINDS)[number];

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description:
      'Suites and folders that get a group. Exactly these: a folder left out is skipped, and what is in it moves up.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_GROUP_SUITES)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  suiteIds!: string[];

  @ApiPropertyOptional({
    default: false,
    description:
      'Also put the finished CI runs that are in no group where their tests belong (kind automated only)',
  })
  @IsOptional()
  @IsBoolean()
  sortRuns?: boolean;
}
