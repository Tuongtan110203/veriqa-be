import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ExecutionsModule } from '../executions/executions.module';
import { ProjectsModule } from '../projects/projects.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ScriptsController } from './controllers/scripts.controller';
import { FetchGithubRepoClient, GithubRepoClient } from './github-repo-client';
import { ScriptsRepository } from './repositories/scripts.repository';
import { ScriptGenerationService } from './services/script-generation.service';
import { ScriptPrService } from './services/script-pr.service';
import { ScriptsService } from './services/scripts.service';

/** Phase 6 — Playwright scripts under /projects/:projectId/scripts. */
@Module({
  imports: [ProjectsModule, WorkspacesModule, AiModule, ExecutionsModule],
  controllers: [ScriptsController],
  providers: [
    ScriptsRepository,
    ScriptsService,
    ScriptGenerationService,
    ScriptPrService,
    { provide: GithubRepoClient, useClass: FetchGithubRepoClient },
  ],
  // pull request impact analysis reads and comments on pull requests with it
  exports: [
    GithubRepoClient,
    ScriptsService,
    ScriptGenerationService,
    ScriptPrService,
  ],
})
export class AutomationModule {}
