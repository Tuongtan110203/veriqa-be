import {
  CUT_OFF,
  httpError,
  LlmError,
  type LlmRequest,
  type LlmResult,
  parseJsonReply,
  shortText,
} from '../llm-client';

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const TIMEOUT_MS = 5 * 60_000;

type ChatCompletion = {
  model?: string;
  choices?: {
    finish_reason?: string;
    message?: { content?: string | null; refusal?: string | null };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

/**
 * OpenAI Chat Completions over REST (also supports custom OpenAI-compatible gateways via OPENAI_BASE_URL).
 */
export async function callOpenAi(req: LlmRequest): Promise<LlmResult> {
  const baseUrl = (
    process.env.OPENAI_BASE_URL?.trim() || DEFAULT_BASE_URL
  ).replace(/\/+$/, '');
  const isCustomGateway = !baseUrl.includes('api.openai.com');
  const url = `${baseUrl}/chat/completions`;
  const systemContent = isCustomGateway
    ? `${req.system}\n\nRespond strictly with a single valid JSON object matching this JSON Schema (no markdown fences, no extra prose):\n${JSON.stringify(req.schema)}`
    : req.system;

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${req.apiKey}`,
      },
      body: JSON.stringify({
        model: req.model,
        messages: [
          { role: 'system', content: systemContent },
          {
            role: 'user',
            content: req.images?.length
              ? [
                  ...req.images.flatMap((i) => [
                    { type: 'text', text: i.label },
                    {
                      type: 'image_url',
                      image_url: { url: `data:image/png;base64,${i.data}` },
                    },
                  ]),
                  { type: 'text', text: req.user },
                ]
              : req.user,
          },
        ],
        response_format: isCustomGateway
          ? { type: 'json_object' }
          : {
              type: 'json_schema',
              json_schema: {
                name: 'veriqa_result',
                strict: true,
                schema: req.schema,
              },
            },
        ...(isCustomGateway
          ? { max_tokens: req.maxTokens, ...gatewayThinking(req.effort) }
          : { max_completion_tokens: req.maxTokens }),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError('OpenAI', e);
  }
  const body = await res.text();
  if (!res.ok) throw httpError('OpenAI', res.status, body);

  let data: ChatCompletion;
  try {
    data = JSON.parse(body) as ChatCompletion;
  } catch {
    throw new LlmError(
      `OpenAI returned an unreadable response: ${shortText(body)}`,
    );
  }
  const choice = data.choices?.[0];
  if (choice?.message?.refusal)
    throw new LlmError('The AI declined to process this document.');
  if (choice?.finish_reason === 'length') throw new LlmError(CUT_OFF);
  return {
    json: parseJsonReply(choice?.message?.content ?? ''),
    model: data.model ?? req.model,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  };
}

/**
 * Thinking on a gateway (vcodex): Qwen thinks before it answers, unseen but billed and slow — a PR analysis
 * spent ~8,700 of 9,500 output tokens (93 s) thinking, 7 s without. Only `thinking: {type: 'disabled'}` turns it
 * off there (`enable_thinking`, `chat_template_kwargs` and `reasoning_effort` changed nothing, measured
 * 2026-12-23). Kept for the calls that ask for high effort (deep test generation).
 */
export function gatewayThinking(effort: LlmRequest['effort']) {
  return effort === 'high' ? {} : { thinking: { type: 'disabled' } };
}

export function networkError(who: string, e: unknown): LlmError {
  if (
    e instanceof Error &&
    (e.name === 'TimeoutError' || e.name === 'AbortError')
  )
    return new LlmError(
      `${who} took longer than 5 minutes to answer. Try again, or ask for fewer test cases.`,
    );
  return new LlmError(
    `Could not reach ${who}. Check the network and try again.`,
  );
}
