import { Module } from '@nestjs/common';
import { ApiTokensModule } from '../api-tokens/api-tokens.module';
import { McpModule } from '../mcp/mcp.module';
import { SecurityModule } from '../security/security.module';
import { OAuthConsentController } from './controllers/oauth-consent.controller';
import { OAuthController } from './controllers/oauth.controller';
import { OAuthRepository } from './repositories/oauth.repository';
import { OAuthService } from './services/oauth.service';

/** OAuth sign-in for MCP clients, next to API keys. */
@Module({
  imports: [ApiTokensModule, McpModule, SecurityModule],
  controllers: [OAuthController, OAuthConsentController],
  providers: [OAuthRepository, OAuthService],
})
export class OAuthModule {}
