import Anthropic from '@anthropic-ai/sdk';
import {
  CUT_OFF,
  LlmError,
  type LlmRequest,
  type LlmResult,
  parseJsonReply,
  shortText,
} from '../llm-client';

/** Models with server-side refusal fallback (Haiku has none). */
const hasServerFallback = (model: string) => !model.startsWith('claude-haiku');
/** One call may take a while; never retry a timed-out call (it would multiply the wait). */
const TIMEOUT_MS = 5 * 60_000;

/** Anthropic Messages API: adaptive thinking + structured JSON output, streamed (long replies). */
export async function callAnthropic(req: LlmRequest): Promise<LlmResult> {
  const client = new Anthropic({
    apiKey: req.apiKey,
    maxRetries: 1,
    timeout: TIMEOUT_MS,
  });
  let message: Anthropic.Beta.BetaMessage;
  try {
    const stream = client.beta.messages.stream({
      model: req.model,
      max_tokens: req.maxTokens,
      thinking: { type: 'adaptive' },
      output_config: {
        effort: req.effort,
        format: { type: 'json_schema', schema: req.schema },
      },
      system: req.system,
      messages: [
        {
          role: 'user',
          content: req.images?.length
            ? [
                ...req.images.flatMap((i) => [
                  { type: 'text' as const, text: i.label },
                  {
                    type: 'image' as const,
                    source: {
                      type: 'base64' as const,
                      media_type: 'image/png' as const,
                      data: i.data,
                    },
                  },
                ]),
                { type: 'text' as const, text: req.user },
              ]
            : req.user,
        },
      ],
      // On a policy decline the API re-runs the request on a suitable model inside the same call.
      ...(hasServerFallback(req.model)
        ? {
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default' as const,
          }
        : {}),
    });
    message = await stream.finalMessage();
  } catch (e) {
    throw describe('Anthropic', e);
  }
  if (message.stop_reason === 'refusal')
    throw new LlmError('The AI declined to process this document.');
  if (message.stop_reason === 'max_tokens') throw new LlmError(CUT_OFF);
  const text = message.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  const u = message.usage;
  return {
    json: parseJsonReply(text),
    model: message.model,
    inputTokens:
      u.input_tokens +
      (u.cache_creation_input_tokens ?? 0) +
      (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens,
  };
}

function describe(who: string, e: unknown): LlmError {
  if (
    e instanceof Anthropic.AuthenticationError ||
    e instanceof Anthropic.PermissionDeniedError
  )
    return new LlmError(
      `${who} rejected the server’s API key. Ask the Veriqa operator to check it.`,
    );
  if (e instanceof Anthropic.NotFoundError)
    return new LlmError(
      `${who} doesn’t know this model. Pick another model in Settings → AI.`,
    );
  if (e instanceof Anthropic.RateLimitError)
    return new LlmError(
      `${who} is rate-limiting requests. Try again in a minute.`,
    );
  if (e instanceof Anthropic.APIConnectionTimeoutError)
    return new LlmError(
      `${who} took longer than 5 minutes to answer. Try again, or ask for fewer test cases.`,
    );
  if (e instanceof Anthropic.APIConnectionError)
    return new LlmError(
      `Could not reach ${who}. Check the network and try again.`,
    );
  if (e instanceof Anthropic.APIError)
    return new LlmError(
      `${who} returned an error (HTTP ${e.status ?? '?'}): ${shortText(e.message)}`,
    );
  return new LlmError(
    `Unexpected reply from ${who}: ${shortText(e instanceof Error ? e.message : String(e))}`,
  );
}
