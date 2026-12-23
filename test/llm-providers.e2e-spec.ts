import { callOpenAi } from '../src/modules/ai/providers/openai.provider';
import type { LlmRequest } from '../src/modules/ai/llm-client';

/** What the OpenAI adapter sends: a gateway (vcodex) is told not to think unless the call asks for high effort. */
describe('OpenAI-compatible adapter (unit)', () => {
  const realFetch = globalThis.fetch;
  const realBase = process.env.OPENAI_BASE_URL;
  let sent: Record<string, unknown>[] = [];

  beforeEach(() => {
    sent = [];
    globalThis.fetch = (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body) as Record<string, unknown>);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            model: 'm',
            choices: [
              { finish_reason: 'stop', message: { content: '{"ok":true}' } },
            ],
            usage: { prompt_tokens: 3, completion_tokens: 2 },
          }),
          { status: 200 },
        ),
      );
    };
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
    process.env.OPENAI_BASE_URL = realBase;
  });

  const req = (effort: LlmRequest['effort']): LlmRequest => ({
    provider: 'openai',
    apiKey: 'k',
    model: 'qwen/qwen3.8-flash',
    system: 's',
    user: 'u',
    schema: { type: 'object' },
    effort,
    maxTokens: 100,
  });

  it('turns thinking off on a gateway below high effort, and never sends it to OpenAI itself', async () => {
    process.env.OPENAI_BASE_URL = 'https://api.vcodex.ai/v1';
    for (const effort of ['low', 'medium', 'high'] as const)
      await expect(callOpenAi(req(effort))).resolves.toMatchObject({
        json: { ok: true },
        outputTokens: 2,
      });
    expect(sent.map((b) => b.thinking ?? null)).toEqual([
      { type: 'disabled' },
      { type: 'disabled' },
      null,
    ]);
    expect(sent[0]).toMatchObject({
      max_tokens: 100,
      response_format: { type: 'json_object' },
    });

    process.env.OPENAI_BASE_URL = '';
    await callOpenAi(req('low'));
    expect(sent[3].thinking).toBeUndefined();
    expect(sent[3].max_completion_tokens).toBe(100);
  });
});
