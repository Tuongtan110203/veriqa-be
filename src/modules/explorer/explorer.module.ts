import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { BugsModule } from '../bugs/bugs.module';
import { ProjectsModule } from '../projects/projects.module';
import { StorageModule } from '../storage/storage.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ExplorerController } from './controllers/explorer.controller';
import { ExplorerBrowser } from './explorer-browser';
import { LiveScreens } from './live-screens';
import { PlaywrightExplorerBrowser } from './playwright-explorer-browser';
import { ExplorerRepository } from './repositories/explorer.repository';
import { ExplorerRunService } from './services/explorer-run.service';
import { ExplorerService } from './services/explorer.service';

/** Phase 10 — AI explorer under /projects/:projectId/explorer. */
@Module({
  imports: [
    ProjectsModule,
    WorkspacesModule,
    AiModule,
    BugsModule,
    TestManagementModule,
    StorageModule,
  ],
  controllers: [ExplorerController],
  providers: [
    ExplorerRepository,
    ExplorerService,
    ExplorerRunService,
    LiveScreens,
    // Port → adapter. e2e tests override ExplorerBrowser with a fake.
    { provide: ExplorerBrowser, useClass: PlaywrightExplorerBrowser },
  ],
  exports: [ExplorerService],
})
export class ExplorerModule {}
