import { Module } from '@nestjs/common';
import { ApiTokensModule } from '../api-tokens/api-tokens.module';
import { ExecutionsModule } from '../executions/executions.module';
import { FailureAnalysisModule } from '../failure-analysis/failure-analysis.module';
import { ProjectsModule } from '../projects/projects.module';
import { TestManagementModule } from '../test-management/test-management.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { McpSettingsController } from './controllers/mcp-settings.controller';
import { McpController } from './controllers/mcp.controller';
import { McpRepository } from './repositories/mcp.repository';
import { McpSettingsService } from './services/mcp-settings.service';
import { McpToolsService } from './services/mcp-tools.service';
import { McpService } from './services/mcp.service';

/** Phase 5 — Veriqa as an MCP server for AI coding assistants, plus its workspace settings. */
@Module({
  imports: [
    ApiTokensModule,
    WorkspacesModule,
    ProjectsModule,
    TestManagementModule,
    ExecutionsModule,
    FailureAnalysisModule,
  ],
  controllers: [McpController, McpSettingsController],
  providers: [McpRepository, McpSettingsService, McpToolsService, McpService],
})
export class McpModule {}
