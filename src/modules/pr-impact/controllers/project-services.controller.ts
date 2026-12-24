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
import {
  CreateDependencyDto,
  CreateProjectServiceDto,
  UpdateProjectServiceDto,
} from '../dto/project-service.dto';
import { PrErrors } from '../pr-impact.errors';
import { ProjectServicesService } from '../services/project-services.service';
import { RequireFeature } from '../../workspaces/plan-features';

const serviceId = new ParseUUIDPipe({
  exceptionFactory: () => PrErrors.serviceNotFound(),
});
const dependencyId = new ParseUUIDPipe({
  exceptionFactory: () => PrErrors.dependencyNotFound(),
});

@ApiTags('services')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@UseGuards(ProjectAccessGuard)
@RequireFeature('prImpact')
@Controller('projects/:projectId/services')
export class ProjectServicesController {
  constructor(private readonly services: ProjectServicesService) {}

  @Get()
  @ApiOperation({
    summary:
      'Services of the application, their repositories and the dependency graph (any member)',
  })
  graph(@Param('projectId') projectId: string) {
    return this.services.graph(projectId);
  }

  @Post()
  @RequireRole('admin')
  @ApiOperation({ summary: 'Add a service (repository or folder) (admin+)' })
  @ApiResponse({ status: 400, description: 'SERVICE_TOKEN_REQUIRED' })
  @ApiResponse({
    status: 409,
    description: 'SERVICE_NAME_TAKEN · SERVICE_PLACE_TAKEN',
  })
  @ApiResponse({ status: 502, description: 'PR_GITHUB_FAILED' })
  create(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CreateProjectServiceDto,
  ) {
    return this.services.create(m, projectId, dto);
  }

  @Get('suggestions')
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Dependencies read from the services’ package.json that are not declared yet (admin+)',
  })
  suggestions(@Param('projectId') projectId: string) {
    return this.services.suggestions(projectId);
  }

  @Post('dependencies')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Declare that one service depends on another (admin+)',
  })
  @ApiResponse({ status: 400, description: 'DEPENDENCY_SELF' })
  @ApiResponse({ status: 404, description: 'SERVICE_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'DEPENDENCY_EXISTS' })
  addDependency(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: CreateDependencyDto,
  ) {
    return this.services.addDependency(m, projectId, dto);
  }

  @Delete('dependencies/:dependencyId')
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a dependency (admin+)' })
  @ApiResponse({ status: 404, description: 'DEPENDENCY_NOT_FOUND' })
  removeDependency(
    @Param('projectId') projectId: string,
    @Param('dependencyId', dependencyId) id: string,
  ) {
    return this.services.removeDependency(projectId, id);
  }

  @Patch(':serviceId')
  @RequireRole('admin')
  @ApiOperation({ summary: 'Change a service (admin+)' })
  @ApiResponse({ status: 404, description: 'SERVICE_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'SERVICE_NAME_TAKEN' })
  @ApiResponse({ status: 502, description: 'PR_GITHUB_FAILED' })
  update(
    @Param('projectId') projectId: string,
    @Param('serviceId', serviceId) id: string,
    @Body() dto: UpdateProjectServiceDto,
  ) {
    return this.services.update(projectId, id, dto);
  }

  @Delete(':serviceId')
  @RequireRole('admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove a service and its dependencies (admin+)',
  })
  @ApiResponse({ status: 404, description: 'SERVICE_NOT_FOUND' })
  remove(
    @Param('projectId') projectId: string,
    @Param('serviceId', serviceId) id: string,
  ) {
    return this.services.remove(projectId, id);
  }
}
