import { Module } from '@nestjs/common';
import { ApiTokensModule } from '../api-tokens/api-tokens.module';
import { AutomationModule } from '../automation/automation.module';
import { BugsModule } from '../bugs/bugs.module';
import { ExecutionsModule } from '../executions/executions.module';
import { ExplorerModule } from '../explorer/explorer.module';
import { FailureAnalysisModule } from '../failure-analysis/failure-analysis.module';
import { HealingModule } from '../healing/healing.module';
import { PrImpactModule } from '../pr-impact/pr-impact.module';
import { ProjectsModule } from '../projects/projects.module';
import { RequirementsModule } from '../requirements/requirements.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { VisualModule } from '../visual/visual.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { McpSettingsController } from './controllers/mcp-settings.controller';
import { McpController } from './controllers/mcp.controller';
import { McpRepository } from './repositories/mcp.repository';
import { McpInsightTools } from './services/mcp-insight-tools.service';
import { McpLookupService } from './services/mcp-lookup.service';
import { McpRunTools } from './services/mcp-run-tools.service';
import { McpSettingsService } from './services/mcp-settings.service';
import { McpTestTools } from './services/mcp-test-tools.service';
import { McpTrackingTools } from './services/mcp-tracking-tools.service';
import { McpToolsService } from './services/mcp-tools.service';
import { McpService } from './services/mcp.service';

/** Phase 5 — Veriqa as an MCP server for AI coding assistants, plus its workspace settings. */
@Module({
  imports: [
    ApiTokensModule,
    WorkspacesModule,
    ProjectsModule,
    TestManagementModule,
    RequirementsModule,
    BugsModule,
    AutomationModule,
    HealingModule,
    VisualModule,
    PrImpactModule,
    ExplorerModule,
    ExecutionsModule,
    FailureAnalysisModule,
  ],
  controllers: [McpController, McpSettingsController],
  providers: [
    McpRepository,
    McpSettingsService,
    McpLookupService,
    McpTestTools,
    McpRunTools,
    McpTrackingTools,
    McpInsightTools,
    McpToolsService,
    McpService,
  ],
  exports: [McpSettingsService],
})
export class McpModule {}
