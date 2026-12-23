import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** A message to show customers inside the product. */
export class CreateAnnouncementDto {
  @ApiProperty({ example: 'Maintenance tonight 22:00–22:30' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  title!: string;

  @ApiPropertyOptional({
    example: 'Veriqa will be unavailable for about 30 minutes.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  body?: string;

  @ApiPropertyOptional({ enum: ['info', 'warning', 'success'] })
  @IsOptional()
  @IsIn(['info', 'warning', 'success'])
  tone?: 'info' | 'warning' | 'success';

  @ApiPropertyOptional({
    description:
      'https:// link or a path in the product, such as /settings?tab=billing',
  })
  @IsOptional()
  @Transform(trim)
  @Matches(/^(https:\/\/[^\s]+|\/[^\s]*)$/, {
    message: 'linkUrl must be an https:// address or a path starting with /',
  })
  @MaxLength(500)
  linkUrl?: string;

  @ApiPropertyOptional({ example: 'Read more' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  linkLabel?: string;

  @ApiPropertyOptional({
    description: 'Only this workspace; none = everyone',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  workspaceId?: string;

  @ApiPropertyOptional({ description: 'Show from (default now)' })
  @IsOptional()
  @IsISO8601()
  startsAt?: string;

  @ApiPropertyOptional({
    description: 'Show until (default: until ended by hand)',
  })
  @IsOptional()
  @IsISO8601()
  endsAt?: string;
}
