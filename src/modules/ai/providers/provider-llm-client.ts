import { Injectable } from '@nestjs/common';
import {
  LlmClient,
  LlmError,
  type LlmRequest,
  type LlmResult,
} from '../llm-client';
import { callAnthropic } from './anthropic.provider';
import { callGemini } from './gemini.provider';
import { callOpenAi } from './openai.provider';

/** Waits between retries of a rate-limited call; tests replace it. */
export const retryWait = {
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

/** Retries of one call after a rate limit / provider overload (the Anthropic SDK retries on its own). */
const RETRIES = 4;

/**
 * The app's LlmClient: sends each request to its provider's adapter. A large generation sends many calls at
 * once, which free tiers answer with 429 — those calls wait as the provider asks and try again.
 */
@Injectable()
export class ProviderLlmClient extends LlmClient {
  async generate(req: LlmRequest): Promise<LlmResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(req);
      } catch (e) {
        if (
          !(e instanceof LlmError) ||
          e.retryAfterMs === null ||
          attempt >= RETRIES
        )
          throw e;
        await retryWait.sleep(e.retryAfterMs);
      }
    }
  }

  private once(req: LlmRequest): Promise<LlmResult> {
    switch (req.provider) {
      case 'anthropic':
        return callAnthropic(req);
      case 'openai':
        return callOpenAi(req);
      case 'gemini':
        return callGemini(req);
    }
  }
}
