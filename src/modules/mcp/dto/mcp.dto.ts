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
import { MCP_SWITCHES, type McpPermission } from '../mcp.catalog';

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
    enum: MCP_SWITCHES,
    isArray: true,
    example: ['runs.trigger_ci', 'tests.delete'],
    description:
      'A tool name ("tests") switches off the whole tool; "tool.command" ("tests.delete") one command.',
  })
  @ValidateIf(provided)
  @IsArray()
  @ArrayUnique()
  @IsIn(MCP_SWITCHES, { each: true })
  disabledTools?: string[];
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
