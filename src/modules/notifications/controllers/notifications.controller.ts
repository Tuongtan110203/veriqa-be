import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Query,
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
import { CurrentMembership, type Membership } from '../../workspaces/roles';
import {
  InboxQueryDto,
  MarkReadDto,
  SavePreferencesDto,
} from '../dto/notifications.dto';
import { NotificationsService } from '../services/notifications.service';

@ApiTags('notifications')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'WORKSPACE_NOT_FOUND (also when not a member)',
})
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/inbox')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({
    summary:
      'My notifications and the sidebar counts (any member). Pass ?projectId= to scope to one project plus workspace-level notices',
  })
  @ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
  inbox(@CurrentMembership() m: Membership, @Query() query: InboxQueryDto) {
    return this.notifications.inbox(m, query.projectId);
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark my notifications as read (any member)' })
  @ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
  read(@CurrentMembership() m: Membership, @Body() dto: MarkReadDto) {
    return this.notifications.markRead(m, dto.ids, dto.projectId);
  }

  @Get('preferences')
  @ApiOperation({ summary: 'What I want to be told about (any member)' })
  preferences(@CurrentMembership() m: Membership) {
    return this.notifications.preferences(m);
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Change my notification preferences (any member)' })
  setPreferences(
    @CurrentMembership() m: Membership,
    @Body() dto: SavePreferencesDto,
  ) {
    return this.notifications.setPreferences(m, dto.events);
  }
}
