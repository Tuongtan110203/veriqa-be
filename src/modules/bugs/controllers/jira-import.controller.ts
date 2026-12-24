import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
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
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import { RequireFeature } from '../../workspaces/plan-features';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { BugErrors } from '../bugs.errors';
import {
  ImportJiraIssuesDto,
  ListJiraIssuesQuery,
} from '../dto/jira-import.dto';
import { JiraImportService } from '../services/jira-import.service';

const bugId = new ParseUUIDPipe({
  exceptionFactory: () => BugErrors.notFound(),
});

/** Jira issues → Veriqa bugs, through the project's Jira connection (Settings → Jira & Linear). */
@ApiTags('bugs')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@RequireFeature('integrations')
@Controller('projects/:projectId')
export class JiraImportController {
  constructor(private readonly jira: JiraImportService) {}

  @Get('jira/issues')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'List issues of the connected Jira project to import (25 a page, newest change first); each says whether it is already a bug',
  })
  @ApiResponse({ status: 400, description: 'JIRA_NOT_CONNECTED' })
  @ApiResponse({
    status: 502,
    description: 'JIRA_FAILED (Jira refused or could not be reached)',
  })
  list(@Param('projectId') projectId: string, @Query() q: ListJiraIssuesQuery) {
    return this.jira.list(projectId, q);
  }

  @Post('jira/import')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Import Jira issues as bugs, with their comments and files (≤ 25 keys); an issue already imported is updated',
  })
  @ApiResponse({
    status: 400,
    description: 'JIRA_NOT_CONNECTED · JIRA_WRONG_PROJECT · VALIDATION_FAILED',
  })
  import(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: ImportJiraIssuesDto,
  ) {
    return this.jira.import(m, projectId, dto);
  }

  @Post('bugs/:bugId/jira-sync')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Pull the latest from Jira into a bug linked to a Jira issue (fields, new comments and files)',
  })
  @ApiResponse({ status: 404, description: 'BUG_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'BUG_NOT_FROM_JIRA' })
  @ApiResponse({ status: 502, description: 'JIRA_FAILED' })
  sync(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('bugId', bugId) id: string,
  ) {
    return this.jira.sync(m, projectId, id);
  }
}
