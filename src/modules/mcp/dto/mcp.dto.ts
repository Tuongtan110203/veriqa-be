import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { mcpPermission } from '../../../db/schema';
import {
  MCP_TOOL_NAMES,
  type McpPermission,
  type McpToolName,
} from '../mcp.catalog';

/** Fields may be omitted, but not null. */
const provided = (_: unknown, v: unknown) => v !== undefined;

export class UpdateMcpSettingsDto {
  @ApiPropertyOptional({ example: true })
  @ValidateIf(provided)
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ enum: mcpPermission.enumValues })
  @ValidateIf(provided)
  @IsIn(mcpPermission.enumValues)
  permission?: McpPermission;

  @ApiPropertyOptional({
    enum: MCP_TOOL_NAMES,
    isArray: true,
    example: ['run_tests'],
  })
  @ValidateIf(provided)
  @IsArray()
  @ArrayUnique()
  @IsIn(MCP_TOOL_NAMES, { each: true })
  disabledTools?: McpToolName[];
}

export class ListMcpActivityQuery {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
