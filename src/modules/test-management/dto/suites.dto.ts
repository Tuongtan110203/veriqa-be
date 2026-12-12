import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export const SUITE_KINDS = ['folder', 'suite'] as const;
export type SuiteKind = (typeof SUITE_KINDS)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateSuiteDto {
  @ApiProperty({ example: 'Payments' })
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiPropertyOptional({ example: 'Top-up, QR pay and refunds' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'Parent suite/folder in the same project; omit or null for a top-level node',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({ enum: SUITE_KINDS, default: 'suite' })
  @IsOptional()
  @IsIn(SUITE_KINDS)
  kind?: SuiteKind;
}

export class UpdateSuiteDto {
  @ApiPropertyOptional({ example: 'Payments & refunds' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Move under another suite (null = top level)',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({
    example: 0,
    description: 'Order among siblings (0 = first)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;

  @ApiPropertyOptional({ enum: SUITE_KINDS })
  @IsOptional()
  @IsIn(SUITE_KINDS)
  kind?: SuiteKind;
}
