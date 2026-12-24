import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { TokenService } from '../../security/token.service';
import { sealIssueToken } from '../issue-token';
import { ProjectQaRepository } from '../repositories/project-qa.repository';

/** Encrypts Jira / Linear tokens saved before they were encrypted. Runs at every boot; a no-op once done. */
@Injectable()
export class IssueTokensAtRestService implements OnApplicationBootstrap {
  private readonly log = new Logger('IssueTokens');

  constructor(
    private readonly repo: ProjectQaRepository,
    private readonly tokens: TokenService,
  ) {}

  async onApplicationBootstrap() {
    await this.sealPlain();
  }

  /** Returns how many tokens were encrypted. Never throws: a failure must not stop the server. */
  async sealPlain() {
    try {
      const rows = await this.repo.plainIssueTokens();
      for (const r of rows)
        await this.repo.setIssueToken(
          r.id,
          sealIssueToken(this.tokens, r.apiToken),
          r.apiToken,
        );
      if (rows.length)
        this.log.log(`Encrypted ${rows.length} Jira/Linear tokens`);
      return rows.length;
    } catch (e) {
      this.log.warn(`Jira/Linear tokens not encrypted — ${String(e)}`);
      return 0;
    }
  }
}
