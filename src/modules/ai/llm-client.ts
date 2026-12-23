/**
 * Port for structured LLM calls. Services depend on this abstract class; the app binds ProviderLlmClient
 * (routes to the Anthropic / OpenAI / Gemini adapters), e2e tests bind a scripted fake.
 */
import type { AiProvider } from './catalog';

export interface LlmRequest {
  provider: AiProvider;
  apiKey: string;
  /** The provider's own model name. */
  model: string;
  system: string;
  /** The user turn (document text + instructions). */
  user: string;
  /** PNG screenshots shown to the model before `user`, each with a caption. */
  images?: { label: string; data: string }[];
  /** JSON Schema the reply must follow. */
  schema: Record<string, unknown>;
  effort: 'low' | 'medium' | 'high';
  maxTokens: number;
}

export interface LlmResult {
  /** Parsed JSON reply — validate it before use. */
  json: unknown;
  /** The model that actually answered (may differ after a server-side fallback). */
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** A failure we can show to the user as-is (refusal, cut-off reply, rejected key, provider down…). */
export class LlmError extends Error {
  /** Set when the same call may succeed after waiting this long (rate limit, overloaded provider). */
  constructor(
    message: string,
    readonly retryAfterMs: number | null = null,
    readonly quotaExhausted = false,
  ) {
    super(message);
  }
}

/** The AI answered, but not in the shape asked for (not JSON, or JSON that does not fit). Worth one more try. */
export class LlmShapeError extends LlmError {}

export abstract class LlmClient {
  abstract generate(req: LlmRequest): Promise<LlmResult>;
}

/** Instruction for providers without schema-enforced output: the caller still validates the JSON. */
export const jsonInstruction = (schema: Record<string, unknown>) =>
  `\n\nReply with one JSON object only — no prose, no code fences — that matches this JSON Schema:\n${JSON.stringify(schema)}`;

/** Pulls the JSON object out of a reply that may be wrapped in a fence or a sentence. */
export function parseJsonReply(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new LlmShapeError(
      'The AI returned a reply that could not be read as JSON. Try again or pick a stronger model.',
    );
  }
}

/** Provider error text for the user — one line, bounded (never contains the key). */
export const shortText = (s: string) =>
  s.replace(/\s+/g, ' ').trim().slice(0, 300);

/** Shared HTTP status → user message mapping for the REST adapters. */
export function httpError(
  provider: string,
  status: number,
  body: string,
): LlmError {
  if (status === 401 || status === 403)
    return new LlmError(
      `${provider} rejected the server’s API key. Ask the Veriqa operator to check it.`,
    );
  if (status === 404)
    return new LlmError(
      `${provider} doesn’t know this model. Pick another model in Settings → AI.`,
    );
  if (status === 429) {
    // A model with no quota at all on this key (e.g. a Pro model on Gemini's free tier): waiting won't help.
    if (/limit:\s*0\b/.test(body))
      return new LlmError(
        `This model has no quota on the server’s ${provider} key (free tiers often exclude the larger models). Pick another model in Settings → AI.`,
        null,
        true,
      );
    const delay = retryDelayMs(body);
    if (
      /per ?day|PerDay/i.test(body) ||
      (delay !== null && delay > MAX_RETRY_WAIT_MS)
    )
      return new LlmError(
        `The server’s ${provider} key has used up its quota for this model for now (free tiers allow only a few requests a day). Try again later.`,
        null,
        true,
      );
    return new LlmError(
      `${provider} is rate-limiting requests. Try again in a minute.`,
      delay ?? 15_000,
    );
  }
  return new LlmError(
    `${provider} returned an error (HTTP ${status}): ${shortText(body)}`,
    status >= 500 ? 5_000 : null,
  );
}

/** Longest wait worth retrying for inside a job; longer (e.g. a daily quota) fails the call. */
export const MAX_RETRY_WAIT_MS = 60_000;

/** Gemini's RetryInfo ("retryDelay": "23s") or OpenAI's "try again in 1.5s" → milliseconds. */
function retryDelayMs(body: string): number | null {
  const m =
    /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body) ??
    /try again in (\d+(?:\.\d+)?)\s*s/i.exec(body);
  return m ? Math.ceil(Number(m[1]) * 1000) + 500 : null;
}

export const CUT_OFF =
  'The AI reply was cut off because it was too long. Try a shorter document or ask for fewer test cases.';
