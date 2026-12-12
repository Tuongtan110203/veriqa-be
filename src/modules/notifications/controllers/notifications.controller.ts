import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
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
import { MarkReadDto } from '../dto/notifications.dto';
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
    summary: 'My notifications and the sidebar counts (any member)',
  })
  inbox(@CurrentMembership() m: Membership) {
    return this.notifications.inbox(m);
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark my notifications as read (any member)' })
  read(@CurrentMembership() m: Membership, @Body() dto: MarkReadDto) {
    return this.notifications.markRead(m, dto.ids);
  }
}
