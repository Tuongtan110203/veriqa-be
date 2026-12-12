import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ConnectGithubTokenDto {
  @ApiProperty({
    description: 'GitHub Personal Access Token (repo + workflow scope)',
    example: 'ghp_xxxxxxxxxxxxxxxxxxxx',
  })
  @IsString()
  @MinLength(10)
  @MaxLength(300)
  token!: string;
}

export class GithubOAuthStartQueryDto {
  @ApiPropertyOptional({
    description: 'Relative frontend path to redirect back to after OAuth',
    example: '/executions',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  returnTo?: string;
}
