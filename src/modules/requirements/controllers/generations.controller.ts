import {
  Body,
  Controller,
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
import { ProjectAccessGuard } from '../../projects/guards/project-access.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import { ReviewGeneratedDto } from '../dto/requirements.dto';
import { TestGenerationService } from '../services/test-generation.service';

@ApiTags('test generation')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/generations')
export class GenerationsController {
  constructor(private readonly generation: TestGenerationService) {}

  @Get(':generationId')
  @ApiOperation({
    summary: 'Generation status, scenarios and candidate cases (any member)',
  })
  @ApiResponse({ status: 404, description: 'GENERATION_NOT_FOUND' })
  get(
    @Param('projectId') projectId: string,
    @Param('generationId', ParseUUIDPipe) id: string,
  ) {
    return this.generation.get(projectId, id);
  }

  @Post(':generationId/review')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Accept (→ real test cases linked to the requirement), reject or restore generated cases (member+). All or nothing.',
  })
  @ApiResponse({
    status: 404,
    description:
      'GENERATION_NOT_FOUND · GENERATED_CASE_NOT_FOUND · SUITE_NOT_FOUND',
  })
  @ApiResponse({
    status: 409,
    description: 'GENERATION_NOT_READY · GENERATED_CASE_ACCEPTED',
  })
  review(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Param('generationId', ParseUUIDPipe) id: string,
    @Body() dto: ReviewGeneratedDto,
  ) {
    return this.generation.review(m, projectId, id, dto);
  }
}
