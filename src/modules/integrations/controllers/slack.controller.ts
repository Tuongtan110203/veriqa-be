import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { ConnectSlackDto, SlackSettingsDto } from '../dto/slack.dto';
import { SlackService } from '../services/slack.service';
import { RequireFeature } from '../../workspaces/plan-features';

@ApiTags('integrations')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/slack')
export class SlackController {
  constructor(private readonly slack: SlackService) {}

  @Get()
  @ApiOperation({ summary: 'Slack connection status (any member)' })
  get(@CurrentMembership() m: Membership) {
    return this.slack.get(m.workspaceId);
  }

  @Put()
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Connect an Incoming Webhook (admin+)' })
  @ApiResponse({ status: 502, description: 'SLACK_DELIVERY_FAILED' })
  connect(@CurrentMembership() m: Membership, @Body() dto: ConnectSlackDto) {
    return this.slack.connect(m, dto);
  }

  @Patch()
  @RequireFeature('integrations')
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Choose what is posted: all or only failed runs, scheduled runs that start (admin+)',
  })
  @ApiResponse({ status: 404, description: 'SLACK_NOT_CONNECTED' })
  update(@CurrentMembership() m: Membership, @Body() dto: SlackSettingsDto) {
    return this.slack.update(m.workspaceId, dto);
  }

  @Post('test')
  @RequireFeature('integrations')
  @HttpCode(HttpStatus.OK)
  @RequireRole('admin')
  @ApiOperation({ summary: 'Send a test message (admin+)' })
  @ApiResponse({ status: 404, description: 'SLACK_NOT_CONNECTED' })
  @ApiResponse({ status: 502, description: 'SLACK_DELIVERY_FAILED' })
  test(@CurrentMembership() m: Membership) {
    return this.slack.test(m.workspaceId);
  }

  @Delete()
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disconnect Slack (admin+)' })
  @ApiResponse({ status: 404, description: 'SLACK_NOT_CONNECTED' })
  disconnect(@CurrentMembership() m: Membership) {
    return this.slack.disconnect(m.workspaceId);
  }
}
