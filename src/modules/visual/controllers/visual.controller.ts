import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { CreateMaskDto, ListSnapshotsQuery } from '../dto/visual.dto';
import { VisualAnalysisService } from '../services/visual-analysis.service';
import { type ImageKind, VisualService } from '../services/visual.service';
import { VisualErrors } from '../visual.errors';
import { RequireFeature } from '../../workspaces/plan-features';

const snapshotId = new ParseUUIDPipe({
  exceptionFactory: () => VisualErrors.snapshotNotFound(),
});
const maskId = new ParseUUIDPipe({
  exceptionFactory: () => VisualErrors.maskNotFound(),
});
const IMAGE = { current: 'current', baseline: 'baseline', diff: 'diff' };

@ApiTags('visual')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({ status: 404, description: 'SNAPSHOT_NOT_FOUND' })
@UseGuards(ProjectAccessGuard)
@RequireFeature('visualRegression')
@Controller('projects/:projectId/visual')
export class VisualController {
  constructor(
    private readonly visual: VisualService,
    private readonly analysis: VisualAnalysisService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Screenshots, newest first, with search and filters (any member). meta.counts = how many match per status, meta.pending = to review in the whole project',
  })
  list(@Param('projectId') projectId: string, @Query() q: ListSnapshotsQuery) {
    return this.visual.list(projectId, q);
  }

  @Get('filters')
  @ApiOperation({
    summary:
      'Runs (the latest 50), browsers and widths to filter screenshots by (any member)',
  })
  filters(@Param('projectId') projectId: string) {
    return this.visual.options(projectId);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One screenshot with its changed and ignored areas',
  })
  get(
    @Param('projectId') projectId: string,
    @Param('id', snapshotId) id: string,
  ) {
    return this.visual.get(projectId, id);
  }

  @Get(':id/image/:which')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'private, max-age=300')
  @ApiOperation({ summary: 'current, baseline or diff PNG (any member)' })
  @ApiResponse({ status: 404, description: 'SNAPSHOT_IMAGE_NOT_FOUND' })
  async image(
    @Param('projectId') projectId: string,
    @Param('id', snapshotId) id: string,
    @Param(
      'which',
      new ParseEnumPipe(IMAGE, {
        exceptionFactory: () => VisualErrors.imageNotFound(),
      }),
    )
    which: ImageKind,
  ) {
    const f = await this.visual.image(projectId, id, which);
    return new StreamableFile(f.body, { type: 'image/png' });
  }

  @Post(':id/approve')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Make it the baseline (member+)' })
  @ApiResponse({ status: 409, description: 'SNAPSHOT_ALREADY_PASSED' })
  approve(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', snapshotId) id: string,
  ) {
    return this.visual.approve(m, projectId, id);
  }

  @Post(':id/reject')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'It shows a defect; keep the baseline (member+)' })
  reject(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', snapshotId) id: string,
  ) {
    return this.visual.reject(m, projectId, id);
  }

  @Post(':id/analyze')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'AI classifies the changed areas (member+)' })
  @ApiResponse({ status: 409, description: 'SNAPSHOT_NO_DIFFERENCE' })
  @ApiResponse({ status: 502, description: 'VISUAL_AI_FAILED' })
  analyze(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', snapshotId) id: string,
  ) {
    return this.analysis.analyze(m, projectId, id);
  }

  @Post(':id/masks')
  @RequireRole('member')
  @ApiOperation({ summary: 'Ignore an area of this page (member+)' })
  addMask(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', snapshotId) id: string,
    @Body() dto: CreateMaskDto,
  ) {
    return this.visual.addMask(m, projectId, id, dto);
  }

  @Delete(':id/masks/:maskId')
  @RequireRole('member')
  @ApiOperation({ summary: 'Stop ignoring an area (member+)' })
  @ApiResponse({ status: 404, description: 'VISUAL_MASK_NOT_FOUND' })
  deleteMask(
    @Param('projectId') projectId: string,
    @Param('id', snapshotId) id: string,
    @Param('maskId', maskId) mask: string,
  ) {
    return this.visual.deleteMask(projectId, id, mask);
  }
}
