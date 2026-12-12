import {
  CUT_OFF,
  httpError,
  jsonInstruction,
  LlmError,
  type LlmRequest,
  type LlmResult,
  parseJsonReply,
  shortText,
} from '../llm-client';
import { networkError } from './openai.provider';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT_MS = 5 * 60_000;

type GenerateContent = {
  modelVersion?: string;
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
};

/**
 * Gemini generateContent over REST in JSON mode. Gemini's response schema supports only part of JSON Schema
 * (not our anyOf/additionalProperties), so the schema goes in the prompt and the caller validates the reply.
 */
export async function callGemini(req: LlmRequest): Promise<LlmResult> {
  let res: Response;
  try {
    res = await fetch(
      `${BASE}/${encodeURIComponent(req.model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': req.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: req.system + jsonInstruction(req.schema) }],
          },
          contents: [
            {
              role: 'user',
              parts: [
                ...(req.images ?? []).flatMap((i) => [
                  { text: i.label },
                  { inlineData: { mimeType: 'image/png', data: i.data } },
                ]),
                { text: req.user },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            maxOutputTokens: req.maxTokens,
          },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
  } catch (e) {
    throw networkError('Gemini', e);
  }
  const body = await res.text();
  if (!res.ok) throw httpError('Gemini', res.status, body);

  let data: GenerateContent;
  try {
    data = JSON.parse(body) as GenerateContent;
  } catch {
    throw new LlmError(
      `Gemini returned an unreadable response: ${shortText(body)}`,
    );
  }
  if (data.promptFeedback?.blockReason)
    throw new LlmError('The AI declined to process this document.');
  const candidate = data.candidates?.[0];
  if (candidate?.finishReason === 'MAX_TOKENS') throw new LlmError(CUT_OFF);
  if (candidate?.finishReason === 'SAFETY')
    throw new LlmError('The AI declined to process this document.');
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('');
  const u = data.usageMetadata;
  return {
    json: parseJsonReply(text),
    model: data.modelVersion ?? req.model,
    inputTokens: u?.promptTokenCount ?? 0,
    outputTokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
  };
}
