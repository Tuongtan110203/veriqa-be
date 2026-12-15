import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsString, Length } from 'class-validator';

const trimStringArray = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? Array.from(
        new Set(
          value
            .map((v) => (typeof v === 'string' ? v.trim() : ''))
            .filter(Boolean),
        ),
      )
    : value;

export class UpdateCustomStatusesDto {
  @ApiProperty({
    type: [String],
    example: ['Expected behaviour', 'Management decision', 'Minor issue'],
  })
  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 60, { each: true })
  passed!: string[];

  @ApiProperty({
    type: [String],
    example: ['Expected error', 'Known issue', 'Dependent defect'],
  })
  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 60, { each: true })
  failed!: string[];

  @ApiProperty({
    type: [String],
    example: [
      'Blocked',
      'Obsolete',
      'Missing implementation',
      'Unexecuted',
      'Not ready',
      'No time',
    ],
  })
  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 60, { each: true })
  skipped!: string[];
}
