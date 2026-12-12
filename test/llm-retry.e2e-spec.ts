import { LlmError, type LlmRequest } from '../src/modules/ai/llm-client';
import {
  ProviderLlmClient,
  retryWait,
} from '../src/modules/ai/providers/provider-llm-client';

/** Rate limits on the REST providers: wait as told and retry, but never for a quota that can't recover. */
describe('LLM calls under rate limits (Gemini REST, fetch mocked)', () => {
  const client = new ProviderLlmClient();
  const realFetch = global.fetch;
  const realSleep = retryWait.sleep;
  let replies: { status: number; body: unknown }[];
  let calls: number;
  let waits: number[];

  beforeEach(() => {
    calls = 0;
    waits = [];
    retryWait.sleep = (ms) => {
      waits.push(ms);
      return Promise.resolve();
    };
    global.fetch = () => {
      const r = replies[Math.min(calls++, replies.length - 1)];
      return Promise.resolve(
        new Response(JSON.stringify(r.body), { status: r.status }),
      );
    };
  });
  afterAll(() => {
    global.fetch = realFetch;
    retryWait.sleep = realSleep;
  });

  const req: LlmRequest = {
    provider: 'gemini',
    apiKey: 'k',
    model: 'gemini-3-flash-preview',
    system: 's',
    user: 'u',
    schema: { type: 'object' },
    effort: 'medium',
    maxTokens: 1000,
  };
  const ok = {
    status: 200,
    body: {
      candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
    },
  };
  const rateLimited = (details: string) => ({
    status: 429,
    body: {
      error: { code: 429, message: details, details: [{ retryDelay: '23s' }] },
    },
  });

  it('waits the retryDelay Gemini asks for, then succeeds', async () => {
    replies = [rateLimited('Resource exhausted, limit: 10'), ok];
    expect(await client.generate(req)).toMatchObject({ json: { ok: true } });
    expect(calls).toBe(2);
    expect(waits).toEqual([23_500]);
  });

  it('a model with no quota on this key ("limit: 0") fails at once with a clear message', async () => {
    replies = [
      rateLimited(
        'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0',
      ),
    ];
    await expect(client.generate(req)).rejects.toThrow(
      /no quota on the server’s Gemini key/,
    );
    expect(calls).toBe(3);
  });

  it('falls back to the next Gemini model when the current model hits daily quota', async () => {
    replies = [
      rateLimited(
        'Quota exceeded for metric: generate_content_free_tier_requests, limit: 20. Generate content requests per day limit exceeded on Free Tier.',
      ),
      ok,
    ];
    expect(await client.generate(req)).toMatchObject({ json: { ok: true } });
    expect(calls).toBe(2);
    expect(waits).toEqual([]);
  });

  it('a used-up daily quota or a wait longer than a minute is not retried and says so', async () => {
    replies = [
      rateLimited(
        'Quota exceeded for metric: generate_content_free_tier_requests, limit: 20. Generate content requests per day limit exceeded on Free Tier. Please retry in 21h3m49s.',
      ),
    ];
    await expect(client.generate(req)).rejects.toThrow(/used up its quota/);
    expect(calls).toBe(3);

    calls = 0;
    replies = [
      { status: 429, body: { error: { details: [{ retryDelay: '3600s' }] } } },
    ];
    await expect(client.generate(req)).rejects.toThrow(/used up its quota/);
    expect(calls).toBe(3);
  });
  it('server errors are retried 4 times, then reported', async () => {
    replies = [{ status: 503, body: { error: 'overloaded' } }];
    const err = await client.generate(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as Error).message).toMatch(/HTTP 503/);
    expect(calls).toBe(5);
    expect(waits).toEqual([5000, 5000, 5000, 5000]);
  });

  it('a rejected key is not retried', async () => {
    replies = [{ status: 401, body: {} }];
    await expect(client.generate(req)).rejects.toThrow(
      /rejected the server’s API key/,
    );
    expect(calls).toBe(1);
  });
});
