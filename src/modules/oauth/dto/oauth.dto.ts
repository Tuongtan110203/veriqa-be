import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export const MCP_SCOPES = ['mcp:read', 'mcp:run', 'mcp:write'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export class ConsentQuery {
  @ApiProperty()
  @IsUUID()
  clientId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  redirectUri!: string;
}

export class ConsentDto extends ConsentQuery {
  @ApiProperty({ description: 'false: refuse the application' })
  @IsBoolean()
  approve!: boolean;

  @ApiPropertyOptional({ format: 'uuid', description: 'Needed to approve' })
  @IsOptional()
  @IsUUID()
  workspaceId?: string;

  @ApiPropertyOptional({ enum: MCP_SCOPES, default: 'mcp:read' })
  @IsOptional()
  @IsIn(MCP_SCOPES)
  scope?: McpScope;

  @ApiProperty({ description: 'PKCE S256 challenge' })
  @Matches(/^[A-Za-z0-9_-]{43,128}$/)
  codeChallenge!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  state?: string;
}
