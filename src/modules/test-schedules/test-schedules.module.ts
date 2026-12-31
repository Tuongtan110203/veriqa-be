import { Module } from '@nestjs/common';
import { ExecutionsModule } from '../executions/executions.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { MailModule } from '../mail/mail.module';
import { ProjectsModule } from '../projects/projects.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { TestReportController } from './controllers/test-report.controller';
import { TestSchedulesController } from './controllers/test-schedules.controller';
import { TestReportRepository } from './repositories/test-report.repository';
import { TestSchedulesRepository } from './repositories/test-schedules.repository';
import { ScheduleClockService } from './services/schedule-clock.service';
import { TestReportService } from './services/test-report.service';
import { TestSchedulesService } from './services/test-schedules.service';

/** Automated tests that start on their own, and the report of what they found. */
@Module({
  imports: [
    ProjectsModule,
    WorkspacesModule,
    ExecutionsModule,
    IntegrationsModule,
    MailModule,
  ],
  controllers: [TestSchedulesController, TestReportController],
  providers: [
    TestSchedulesRepository,
    TestReportRepository,
    TestSchedulesService,
    TestReportService,
    ScheduleClockService,
  ],
  exports: [TestSchedulesService, TestReportService],
})
export class TestSchedulesModule {}
