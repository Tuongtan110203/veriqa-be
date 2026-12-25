import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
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
import { Throttle } from '@nestjs/throttler';
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  CreateExplorationDto,
  ListExplorationsQuery,
  LiveQuery,
} from '../dto/explorer.dto';
import { WithMeta } from '../../../common/http/api-response';
import { ExplorerErrors } from '../explorer.errors';
import { ExplorerService } from '../services/explorer.service';
import { RequireFeature } from '../../workspaces/plan-features';

const uuid = (error: () => Error) =>
  new ParseUUIDPipe({ exceptionFactory: error });
const sessionId = uuid(ExplorerErrors.notFound);
const stepId = uuid(ExplorerErrors.imageNotFound);
const findingId = uuid(ExplorerErrors.findingNotFound);
const caseId = uuid(ExplorerErrors.caseNotFound);

@ApiTags('explorer')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@RequireFeature('aiExplorer')
@Controller('projects/:projectId/explorer')
export class ExplorerController {
  constructor(private readonly explorer: ExplorerService) {}

  @Get()
  @ApiOperation({ summary: 'Explorations, newest first (any member)' })
  async list(
    @Param('projectId') projectId: string,
    @Query() q: ListExplorationsQuery,
  ) {
    const { items, total } = await this.explorer.list(
      projectId,
      q.page,
      q.pageSize,
    );
    return new WithMeta(items, {
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 50,
      total,
    });
  }

  @Post()
  @RequireRole('member')
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Let the AI explore a website; runs in the background (member+)',
  })
  @ApiResponse({ status: 400, description: 'EXPLORER_URL_NOT_ALLOWED' })
  @ApiResponse({
    status: 409,
    description: 'EXPLORER_BUSY · AI_NOT_CONFIGURED · AI_BUDGET_EXCEEDED',
  })
  start(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CreateExplorationDto,
  ) {
    return this.explorer.start(m, projectId, dto);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Steps, findings and proposed test cases; poll while running (any member)',
  })
  @ApiResponse({ status: 404, description: 'EXPLORER_SESSION_NOT_FOUND' })
  get(
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
  ) {
    return this.explorer.get(projectId, id);
  }

  @Get(':id/live')
  @Header('Cache-Control', 'no-store')
  // one answer per picture, a few a second
  @Throttle({ default: { limit: 900, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'The screen of a running exploration as it is now; waits for a change (any member)',
  })
  @ApiResponse({ status: 409, description: 'EXPLORER_NOT_RUNNING' })
  live(
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
    @Query() q: LiveQuery,
  ) {
    return this.explorer.live(projectId, id, q.after ?? 0);
  }

  @Post(':id/stop')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Stop a running exploration (member+)' })
  @ApiResponse({ status: 409, description: 'EXPLORER_NOT_RUNNING' })
  stop(
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
  ) {
    return this.explorer.stop(projectId, id);
  }

  @Delete(':id')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete an exploration and its screenshots (starter or admin)',
  })
  @ApiResponse({ status: 403, description: 'EXPLORER_DELETE_NOT_ALLOWED' })
  @ApiResponse({ status: 409, description: 'EXPLORER_STILL_RUNNING' })
  delete(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
  ) {
    return this.explorer.delete(m, projectId, id);
  }

  @Get(':id/steps/:stepId/image')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'private, max-age=3600')
  @ApiOperation({ summary: 'Screenshot of a step, PNG (any member)' })
  @ApiResponse({ status: 404, description: 'EXPLORER_IMAGE_NOT_FOUND' })
  async image(
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
    @Param('stepId', stepId) step: string,
  ) {
    const file = await this.explorer.screenshot(projectId, id, step);
    return new StreamableFile(file.body, { type: 'image/png' });
  }

  @Post(':id/findings/:findingId/bug')
  @RequireRole('member')
  @ApiOperation({ summary: 'Report the finding as a bug (member+)' })
  @ApiResponse({ status: 404, description: 'EXPLORER_FINDING_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'EXPLORER_ALREADY_REPORTED' })
  reportBug(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
    @Param('findingId', findingId) finding: string,
  ) {
    return this.explorer.reportBug(m, projectId, id, finding);
  }

  @Post(':id/findings/:findingId/dismiss')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a finding as not a problem (member+)' })
  dismiss(
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
    @Param('findingId', findingId) finding: string,
  ) {
    return this.explorer.dismiss(projectId, id, finding, true);
  }

  @Post(':id/findings/:findingId/restore')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bring a dismissed finding back (member+)' })
  restore(
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
    @Param('findingId', findingId) finding: string,
  ) {
    return this.explorer.dismiss(projectId, id, finding, false);
  }

  @Post(':id/cases/:caseId/accept')
  @RequireRole('member')
  @ApiOperation({ summary: 'Add a proposed test case as a draft (member+)' })
  @ApiResponse({ status: 404, description: 'EXPLORER_CASE_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'EXPLORER_ALREADY_ADDED' })
  addCase(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('id', sessionId) id: string,
    @Param('caseId', caseId) proposal: string,
  ) {
    return this.explorer.addCase(m, projectId, id, proposal);
  }
}
