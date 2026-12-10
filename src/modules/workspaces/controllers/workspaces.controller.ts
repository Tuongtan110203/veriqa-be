import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { type AuthUser, CurrentUser } from '../../../common/auth.decorators';
import { CreateWorkspaceDto, UpdateWorkspaceDto } from '../dto/workspaces.dto';
import { CurrentMembership, type Membership, RequireRole } from '../roles';
import {
  MAX_LOGO_BYTES,
  WorkspaceLogoService,
} from '../services/workspace-logo.service';
import { WorkspacesService } from '../services/workspaces.service';
import { WorkspaceRoleGuard } from '../guards/workspace-role.guard';

@ApiTags('workspaces')
@ApiCookieAuth()
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces')
export class WorkspacesController {
  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly logos: WorkspaceLogoService,
  ) {}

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

  @Put(':workspaceId/logo')
  @RequireRole('admin')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_LOGO_BYTES, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'PNG, JPEG or WebP — max 1 MB',
        },
      },
    },
  })
  @ApiParam({ name: 'workspaceId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Upload / replace the workspace logo (admin+). Returns the workspace with logoUrl.',
  })
  @ApiResponse({
    status: 400,
    description: 'FILE_REQUIRED · UNSUPPORTED_IMAGE',
  })
  @ApiResponse({ status: 403, description: 'INSUFFICIENT_ROLE' })
  @ApiResponse({ status: 413, description: 'PAYLOAD_TOO_LARGE (over 1 MB)' })
  uploadLogo(
    @CurrentMembership() membership: Membership,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
  ) {
    return this.logos.upload(membership, file);
  }

  @Delete(':workspaceId/logo')
  @RequireRole('admin')
  @ApiParam({ name: 'workspaceId', format: 'uuid' })
  @ApiOperation({
    summary: 'Remove the logo — back to coloured initials (admin+)',
  })
  removeLogo(@CurrentMembership() membership: Membership) {
    return this.logos.remove(membership);
  }

  @Get(':workspaceId/logo')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  @ApiParam({ name: 'workspaceId', format: 'uuid' })
  @ApiOperation({
    summary:
      'The logo image (any member). The URL in logoUrl changes when the logo does.',
  })
  @ApiResponse({ status: 404, description: 'LOGO_NOT_FOUND' })
  async logo(@CurrentMembership() membership: Membership) {
    const f = await this.logos.get(membership);
    return new StreamableFile(f.stream, { type: f.type });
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
