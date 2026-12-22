import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiPropertyOptional,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import { RequireRole } from '../../workspaces/roles';
import { AiSettingsService } from '../services/ai-settings.service';

export class UpdateWorkspaceAiModelDto {
  @ApiPropertyOptional({
    example: 'openai:qwen/qwen3.8-flash',
    nullable: true,
    description: 'Selected model ID from ai-status.models, or null for default',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  model!: string | null;
}

@ApiTags('ai')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId')
export class AiStatusController {
  constructor(private readonly settings: AiSettingsService) {}

  @Get('ai-status')
  @ApiOperation({
    summary:
      'AI readiness, active workspace model, and plan-gated model catalog (any member).',
  })
  get(@Param('workspaceId') workspaceId: string) {
    return this.settings.status(workspaceId);
  }

  @Patch('ai-model')
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Change the workspace AI model (admin+; gated by plan, Enterprise unlocks all models).',
  })
  @ApiResponse({ status: 400, description: 'AI_MODEL_NOT_AVAILABLE' })
  @ApiResponse({ status: 403, description: 'AI_MODEL_PLAN_LOCKED' })
  updateModel(
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkspaceAiModelDto,
  ) {
    return this.settings.setWorkspaceModel(workspaceId, dto.model ?? null);
  }
}
