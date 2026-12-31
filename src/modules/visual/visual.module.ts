import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ProjectsModule } from '../projects/projects.module';
import { SecurityModule } from '../security/security.module';
import { StorageModule } from '../storage/storage.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { VisualSiteController } from './controllers/visual-site.controller';
import { VisualController } from './controllers/visual.controller';
import { PageCapturer } from './page-capturer';
import { PlaywrightPageCapturer } from './playwright-page-capturer';
import { VisualSiteRepository } from './repositories/visual-site.repository';
import { VisualRepository } from './repositories/visual.repository';
import { VisualAnalysisService } from './services/visual-analysis.service';
import { VisualCaptureService } from './services/visual-capture.service';
import { VisualCheckService } from './services/visual-check.service';
import { VisualScheduleService } from './services/visual-schedule.service';
import { VisualSiteService } from './services/visual-site.service';
import { VisualService } from './services/visual.service';

/**
 * Phase 9 — visual regression under /projects/:projectId/visual.
 * Screenshots come from CI (ingest) or from Veriqa visiting the website itself (checks).
 */
@Module({
  imports: [
    ProjectsModule,
    WorkspacesModule,
    StorageModule,
    AiModule,
    SecurityModule,
  ],
  // the site routes first: `/visual/site` would otherwise match `/visual/:id`
  controllers: [VisualSiteController, VisualController],
  providers: [
    VisualRepository,
    VisualSiteRepository,
    VisualService,
    VisualCaptureService,
    VisualAnalysisService,
    VisualSiteService,
    VisualCheckService,
    VisualScheduleService,
    // Port → adapter. e2e tests override PageCapturer with a fake browser.
    { provide: PageCapturer, useClass: PlaywrightPageCapturer },
  ],
  exports: [
    VisualCaptureService,
    VisualService,
    VisualAnalysisService,
    VisualSiteService,
    VisualCheckService,
    VisualScheduleService,
  ],
})
export class VisualModule {}
