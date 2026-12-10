import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
import {
  type AuthUser,
  CurrentUser,
  Public,
} from '../../../common/auth.decorators';
import { InvitationTokenDto, InviteMemberDto } from '../dto/workspaces.dto';
import { CurrentMembership, type Membership, RequireRole } from '../roles';
import { InvitationsService } from '../services/invitations.service';
import { WorkspaceRoleGuard } from '../guards/workspace-role.guard';

/** Managing invitations of a workspace (admin+). */
@ApiTags('workspace invitations')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)
@RequireRole('admin')
@Controller('workspaces/:workspaceId/invitations')
export class WorkspaceInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  @ApiOperation({ summary: 'Open (pending) invitations' })
  list(@CurrentMembership() membership: Membership) {
    return this.invitations.listOpen(membership);
  }

  @Post()
  @ApiOperation({
    summary:
      'Invite by email (admins: member/viewer; owner: also admin). Inviting again resends.',
  })
  @ApiResponse({ status: 409, description: 'ALREADY_MEMBER' })
  @ApiResponse({
    status: 403,
    description: 'CANNOT_MANAGE_MEMBER (role too high to invite)',
  })
  invite(
    @CurrentMembership() membership: Membership,
    @CurrentUser() user: AuthUser,
    @Body() dto: InviteMemberDto,
  ) {
    return this.invitations.invite(membership, user, dto.email, dto.role);
  }

  @Delete(':invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke an open invitation' })
  async revoke(
    @CurrentMembership() membership: Membership,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ) {
    await this.invitations.revoke(membership, invitationId);
  }
}

/** The invited person's side: preview and accept. */
@ApiTags('workspace invitations')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Public()
  @Post('check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Preview an invitation link (public): workspace, inviter, email, role',
  })
  @ApiResponse({ status: 400, description: 'INVITATION_INVALID' })
  check(@Body() dto: InvitationTokenDto) {
    return this.invitations.check(dto.token);
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth()
  @ApiOperation({
    summary: 'Accept as the signed-in user (must be the invited email)',
  })
  @ApiResponse({ status: 403, description: 'INVITATION_EMAIL_MISMATCH' })
  accept(@CurrentUser() user: AuthUser, @Body() dto: InvitationTokenDto) {
    return this.invitations.accept(dto.token, user);
  }
}
