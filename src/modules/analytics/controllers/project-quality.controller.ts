import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import { LooseTestsQuery, ProjectQualityQuery } from '../dto/analytics.dto';
import { ProjectQualityService } from '../services/project-quality.service';

@ApiTags('analytics')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/quality')
export class ProjectQualityController {
  constructor(private readonly quality: ProjectQualityService) {}

  @Get()
  @ApiOperation({
    summary:
      'Project analytics: test cases, automation and pass rate per suite, and the tests that failed most (any member)',
  })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  @ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
  get(@Param('projectId') projectId: string, @Query() q: ProjectQualityQuery) {
    return this.quality.quality(projectId, q.days);
  }

  @Get('loose-tests')
  @ApiOperation({
    summary:
      'The tests whose results belong to no test case, or the setup steps left out of the pass rate (any member, at most 200)',
  })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  @ApiResponse({ status: 404, description: 'PROJECT_NOT_FOUND' })
  loose(@Param('projectId') projectId: string, @Query() q: LooseTestsQuery) {
    return this.quality.loose(projectId, q.kind, q.days);
  }
}
