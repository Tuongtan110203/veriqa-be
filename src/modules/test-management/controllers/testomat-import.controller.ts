import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import { ImportTestomatDto, TestomatConnectionDto } from '../dto/testomat.dto';
import { TestomatImportService } from '../services/testomat-import.service';
import { RequireFeature } from '../../workspaces/plan-features';

@ApiTags('test-cases')
@ApiCookieAuth()
@ApiParam({ name: 'projectId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'PROJECT_NOT_FOUND (also when not a member)',
})
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/testomat')
export class TestomatImportController {
  constructor(private readonly testomat: TestomatImportService) {}

  @Get('connection')
  @RequireFeature('integrations')
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Get saved Testomat.io connection status for this project (member+)',
  })
  getConnection(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.testomat.getConnection(m, projectId);
  }

  @Delete('connection')
  @RequireRole('member')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Disconnect saved Testomat.io credentials for this project (member+)',
  })
  disconnect(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
  ) {
    return this.testomat.disconnect(m, projectId);
  }

  @Post('suites')
  @RequireFeature('integrations')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Fetch Testomat.io project info and suite tree with importedCount per suite (saves credentials for reuse, member+)',
  })
  @ApiResponse({
    status: 400,
    description:
      'TESTOMAT_NOT_CONNECTED | TESTOMAT_AUTH_FAILED | TESTOMAT_INVALID_BASE_URL',
  })
  @ApiResponse({ status: 502, description: 'TESTOMAT_API_ERROR' })
  listSuites(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: TestomatConnectionDto,
  ) {
    return this.testomat.listSuites(m, projectId, dto);
  }

  @Post('import')
  @RequireFeature('integrations')
  @RequireRole('member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Import selected Testomat.io suites and their test cases into this project; tests imported before are skipped (casesSkipped, member+)',
  })
  @ApiResponse({
    status: 400,
    description: 'TESTOMAT_AUTH_FAILED | TESTOMAT_INVALID_BASE_URL',
  })
  @ApiResponse({
    status: 404,
    description: 'SUITE_NOT_FOUND | TESTOMAT_SUITE_NOT_FOUND',
  })
  @ApiResponse({ status: 502, description: 'TESTOMAT_API_ERROR' })
  importSuites(
    @CurrentMembership() m: Membership,
    @Param('projectId') projectId: string,
    @Body() dto: ImportTestomatDto,
  ) {
    return this.testomat.importSuites(m, projectId, dto);
  }
}
