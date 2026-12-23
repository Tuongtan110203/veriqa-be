import { Injectable, Logger } from '@nestjs/common';
import { GEMINI_QUOTA_FALLBACKS } from '../catalog';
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
  private readonly log = new Logger(ProviderLlmClient.name);

  async generate(req: LlmRequest): Promise<LlmResult> {
    const tried = new Set<string>([req.model]);
    let currentReq = req;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(currentReq);
      } catch (e) {
        if (!(e instanceof LlmError)) throw e;
        if (e.quotaExhausted && currentReq.provider === 'gemini') {
          const nextModel = GEMINI_QUOTA_FALLBACKS.find((m) => !tried.has(m));
          if (nextModel) {
            tried.add(nextModel);
            this.log.warn(
              `Gemini quota exhausted for ${currentReq.model}; falling back to ${nextModel}`,
            );
            currentReq = { ...currentReq, model: nextModel };
            attempt = -1;
            continue;
          }
        }
        if (e.retryAfterMs === null || attempt >= RETRIES) throw e;
        await retryWait.sleep(e.retryAfterMs);
      }
    }
  }

  /** One call, logged with its time and size: a slow AI step is traced to the model, the gateway or a retry. */
  private async once(req: LlmRequest): Promise<LlmResult> {
    const started = Date.now();
    const res = await this.route(req);
    const s = (Date.now() - started) / 1000;
    this.log.log(
      `${req.provider}:${res.model} ${s.toFixed(1)} s · ${res.inputTokens} in / ${res.outputTokens} out`,
    );
    return res;
  }

  private route(req: LlmRequest): Promise<LlmResult> {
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
