import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ChangeRoleDto } from '../dto/workspaces.dto';
import { CurrentMembership, type Membership, RequireRole } from '../roles';
import { MembersService } from '../services/members.service';
import { WorkspaceRoleGuard } from '../guards/workspace-role.guard';

@ApiTags('workspace members')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  @ApiOperation({ summary: 'Members with their role (any member)' })
  list(@CurrentMembership() membership: Membership) {
    return this.members.list(membership);
  }

  @Patch(':userId')
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Change a member’s role (only for members ranked below you, to a role below yours)',
  })
  @ApiResponse({
    status: 403,
    description: 'CANNOT_MANAGE_MEMBER / INSUFFICIENT_ROLE',
  })
  changeRole(
    @CurrentMembership() membership: Membership,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: ChangeRoleDto,
  ) {
    return this.members.changeRole(membership, userId, dto.role);
  }

  @Delete(':userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Remove a member (ranked below you) — or pass your own id to leave',
  })
  @ApiResponse({ status: 400, description: 'OWNER_CANNOT_LEAVE' })
  @ApiResponse({ status: 403, description: 'CANNOT_MANAGE_MEMBER' })
  async remove(
    @CurrentMembership() membership: Membership,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    await this.members.remove(membership, userId);
  }
}
