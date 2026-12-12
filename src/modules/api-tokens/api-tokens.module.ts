import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { SecurityModule } from '../security/security.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ApiTokensController } from './controllers/api-tokens.controller';
import { ApiTokenGuard } from './guards/api-token.guard';
import { ApiTokensRepository } from './repositories/api-tokens.repository';
import { ApiTokensService } from './services/api-tokens.service';

/** Phase 3b — workspace/project API tokens for CI reporters. */
@Module({
  imports: [WorkspacesModule, ProjectsModule, SecurityModule],
  controllers: [ApiTokensController],
  providers: [ApiTokensRepository, ApiTokensService, ApiTokenGuard],
  exports: [ApiTokensService, ApiTokenGuard],
})
export class ApiTokensModule {}
