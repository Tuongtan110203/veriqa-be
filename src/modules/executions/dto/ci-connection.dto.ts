import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** The repository with the application code, when it is not the tests repository. */
export class SourceRepoDto {
  @ApiProperty({ example: 'acme' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  @Matches(/^[A-Za-z0-9_.-]+$/, { message: 'Invalid GitHub repository owner.' })
  repoOwner!: string;

  @ApiProperty({ example: 'shop-app' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  @Matches(/^[A-Za-z0-9_.-]+$/, { message: 'Invalid GitHub repository name.' })
  repoName!: string;

  @ApiPropertyOptional({ example: 'main', default: 'main' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  defaultBranch?: string;

  @ApiPropertyOptional({
    description:
      'Token that can read this repository. Omit it to use the same token as the tests repository.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(10, 500)
  token?: string;
}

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

  @ApiPropertyOptional({
    type: SourceRepoDto,
    nullable: true,
    description:
      'Repository with the application code, which PR Impact reads. Omit to keep the current setting; null = the same repository as the tests.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SourceRepoDto)
  source?: SourceRepoDto | null;
}

export class TriggerCiDto {
  @ApiPropertyOptional({ example: 'main' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  branch?: string;
}
