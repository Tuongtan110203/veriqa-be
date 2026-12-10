import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import { AiSettingsService } from '../services/ai-settings.service';

@ApiTags('ai')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/ai-status')
export class AiStatusController {
  constructor(private readonly settings: AiSettingsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Whether AI features can be used (any member). Models and keys are set by the platform.',
  })
  get() {
    return this.settings.status();
  }
}
