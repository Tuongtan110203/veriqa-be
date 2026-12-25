import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** localhost and IP addresses are addresses too; which ones may be opened is checked separately. */
const URL_RULES = {
  require_protocol: true,
  require_tld: false,
  protocols: ['http', 'https'],
};

export class ExplorerLoginDto {
  @ApiPropertyOptional({ description: 'Sign-in page; defaults to `url`' })
  @IsOptional()
  @Transform(trim)
  @IsUrl(URL_RULES)
  @MaxLength(500)
  url?: string;

  @ApiProperty({ example: 'qa@example.com' })
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  username!: string;

  @ApiProperty({ description: 'A test account. Used once, never stored.' })
  @IsString()
  @Length(1, 200)
  password!: string;
}

export class CreateExplorationDto {
  @ApiProperty({ example: 'https://staging.example.com' })
  @Transform(trim)
  @IsUrl(URL_RULES)
  @MaxLength(500)
  url!: string;

  @ApiPropertyOptional({ example: 'Try to create an order with wrong data' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  goal?: string;

  @ApiPropertyOptional({ type: ExplorerLoginDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ExplorerLoginDto)
  login?: ExplorerLoginDto;

  @ApiPropertyOptional({ minimum: 3, maximum: 40, default: 15 })
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(40)
  maxSteps?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 15, default: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(15)
  minutes?: number;

  @ApiPropertyOptional({
    type: [String],
    description:
      'More words the explorer must never press, on top of the built-in ones',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(2, 60, { each: true })
  blockedWords?: string[];
}

export class LiveQuery {
  @ApiPropertyOptional({
    default: 0,
    description: '`seq` of the last answer: waits up to 10 s for a newer one',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  after?: number;
}

export class ListExplorationsQuery {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
