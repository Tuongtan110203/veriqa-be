import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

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
  @MaxLength(100)
  branch?: string;
}
