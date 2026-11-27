import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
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
import { type AuthUser, CurrentUser } from '../../../common/auth.decorators';
import { CreateWorkspaceDto, UpdateWorkspaceDto } from '../dto/workspaces.dto';
import { CurrentMembership, type Membership, RequireRole } from '../roles';
import { WorkspacesService } from '../services/workspaces.service';
import { WorkspaceRoleGuard } from './workspace-role.guard';

@ApiTags('workspaces')
@ApiCookieAuth()
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  @ApiOperation({
    summary: 'Workspaces I belong to, with my role (workspace switcher)',
  })
  list(@CurrentUser() user: AuthUser) {
    return this.workspaces.listForUser(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a workspace — I become its owner' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateWorkspaceDto) {
    return this.workspaces.createWithOwner(
      dto.name,
      user.id,
      undefined,
      dto.color,
    );
  }

  @Get(':workspaceId')
  @ApiParam({ name: 'workspaceId', format: 'uuid' })
  @ApiOperation({ summary: 'Workspace details + my role (any member)' })
  @ApiResponse({
    status: 404,
    description: 'WORKSPACE_NOT_FOUND (also when not a member)',
  })
  get(@CurrentMembership() membership: Membership) {
    return this.workspaces.get(membership);
  }

  @Patch(':workspaceId')
  @RequireRole('admin')
  @ApiParam({ name: 'workspaceId', format: 'uuid' })
  @ApiOperation({ summary: 'Rename / recolour (admin+)' })
  @ApiResponse({ status: 403, description: 'INSUFFICIENT_ROLE' })
  update(
    @CurrentMembership() membership: Membership,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    return this.workspaces.update(membership, dto);
  }

  @Delete(':workspaceId')
  @RequireRole('owner')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiParam({ name: 'workspaceId', format: 'uuid' })
  @ApiOperation({
    summary: 'Delete the workspace and all its projects (owner only)',
  })
  async remove(@CurrentMembership() membership: Membership) {
    await this.workspaces.delete(membership);
  }
}
