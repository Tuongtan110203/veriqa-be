import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { SlackController } from './controllers/slack.controller';
import { IntegrationsRepository } from './repositories/integrations.repository';
import { SlackService } from './services/slack.service';
import { FetchSlackClient, SlackClient } from './slack-client';

/** Phase 5 — outgoing integrations of a workspace (Slack run notifications). */
@Module({
  imports: [WorkspacesModule, SecurityModule],
  controllers: [SlackController],
  providers: [
    IntegrationsRepository,
    SlackService,
    { provide: SlackClient, useClass: FetchSlackClient },
  ],
  exports: [SlackService],
})
export class IntegrationsModule {}
