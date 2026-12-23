import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { eq, notInArray, sql } from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';
import { assistantDocChunks } from '../../../db/schema';
import { buildDocChunks } from '../assistant-docs-source';

export interface RagSearchHit {
  source: string;
  title: string;
  lang: string;
  score: number;
  content: string;
}

export interface ReindexResult {
  total: number;
  embedded: number;
  skipped: number;
  removed: number;
  model: string;
  dimensions: number | null;
}

interface CachedChunk {
  source: string;
  title: string;
  lang: string;
  content: string;
  embedding: number[];
}

const DEFAULT_EMBEDDING_MODEL = 'qwen/text-embedding-v4';
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const CACHE_TTL_MS = 5 * 60 * 1000;
const EMBED_BATCH_SIZE = 10;

export function hashChunkContent(title: string, content: string): string {
  return createHash('sha256')
    .update(`${title}\n\n${content}`, 'utf8')
    .digest('hex');
}

export function getEmbeddingConfig() {
  const baseUrl = (
    process.env.OPENAI_BASE_URL?.trim() || DEFAULT_OPENAI_BASE_URL
  ).replace(/\/+$/, '');
  const apiKey = process.env.OPENAI_API_KEY?.trim() || '';
  const model =
    process.env.AI_EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL;
  return { baseUrl, apiKey, model };
}

export async function fetchEmbeddings(texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  const { baseUrl, apiKey, model } = getEmbeddingConfig();
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not configured for embeddings');
  }

  const res = await fetch(`${baseUrl}/embeddings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, input: texts }),
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(
      `Embeddings API failed (${res.status}): ${body.slice(0, 240)}`,
    );
  }

  const json = (await res.json()) as {
    data?: { index?: number; embedding?: number[] }[];
  };
  const items = json.data ?? [];
  if (items.length !== texts.length) {
    throw new Error(
      `Embeddings count mismatch: expected ${texts.length}, got ${items.length}`,
    );
  }

  return [...items]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((item) => {
      if (!Array.isArray(item.embedding) || !item.embedding.length) {
        throw new Error('Embeddings response contained an empty vector');
      }
      return item.embedding;
    });
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function normalizeForKeyword(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

/**
 * Shared indexing routine used by both `AssistantRagService.reindex()` and
 * the CLI script `scripts/index-assistant-docs.ts`.
 * Only embeds chunks whose title/content hash has changed.
 */
export async function reindexAssistantDocs(
  db: Database,
  log?: (msg: string) => void,
): Promise<ReindexResult> {
  const { model } = getEmbeddingConfig();
  const desired = buildDocChunks().map((c) => ({
    ...c,
    contentHash: hashChunkContent(c.title, c.content),
  }));

  const existing = await db
    .select({
      source: assistantDocChunks.source,
      contentHash: assistantDocChunks.contentHash,
    })
    .from(assistantDocChunks);
  const existingMap = new Map(existing.map((r) => [r.source, r.contentHash]));

  const toEmbed = desired.filter(
    (c) => existingMap.get(c.source) !== c.contentHash,
  );
  const skipped = desired.length - toEmbed.length;

  let dimensions: number | null = null;
  for (let i = 0; i < toEmbed.length; i += EMBED_BATCH_SIZE) {
    const batch = toEmbed.slice(i, i + EMBED_BATCH_SIZE);
    log?.(
      `Embedding batch ${Math.floor(i / EMBED_BATCH_SIZE) + 1} (${batch.length} chunks) with ${model}...`,
    );
    const vectors = await fetchEmbeddings(
      batch.map((c) => `${c.title}\n\n${c.content}`),
    );
    if (vectors[0] && dimensions === null) {
      dimensions = vectors[0].length;
    }

    for (let j = 0; j < batch.length; j++) {
      const chunk = batch[j];
      const embedding = vectors[j];
      await db
        .insert(assistantDocChunks)
        .values({
          source: chunk.source,
          title: chunk.title,
          lang: chunk.lang,
          content: chunk.content,
          contentHash: chunk.contentHash,
          embedding,
          updatedAt: new Date().toISOString(),
        })
        .onConflictDoUpdate({
          target: assistantDocChunks.source,
          set: {
            title: chunk.title,
            lang: chunk.lang,
            content: chunk.content,
            contentHash: chunk.contentHash,
            embedding,
            updatedAt: new Date().toISOString(),
          },
        });
    }
  }

  // Remove stale rows no longer in the corpus.
  const keepSources = desired.map((c) => c.source);
  const stale = existing.filter((r) => !keepSources.includes(r.source));
  let removed = 0;
  if (stale.length && keepSources.length) {
    await db
      .delete(assistantDocChunks)
      .where(notInArray(assistantDocChunks.source, keepSources));
    removed = stale.length;
  } else if (stale.length && !keepSources.length) {
    for (const row of stale) {
      await db
        .delete(assistantDocChunks)
        .where(eq(assistantDocChunks.source, row.source));
      removed++;
    }
  }

  return {
    total: desired.length,
    embedded: toEmbed.length,
    skipped,
    removed,
    model,
    dimensions,
  };
}

/**
 * Pure-Node RAG search over `assistant_doc_chunks` (no pgvector required).
 * Caches vectors in RAM with a 5-minute TTL and falls back cleanly to
 * keyword matching if the embedding API is unavailable or unconfigured.
 */
@Injectable()
export class AssistantRagService {
  private readonly logger = new Logger(AssistantRagService.name);
  private cache: CachedChunk[] = [];
  private cacheLoadedAt = 0;

  constructor(@InjectDb() private readonly db: Database) {}

  invalidateCache() {
    this.cache = [];
    this.cacheLoadedAt = 0;
    this.learnedCache = null;
  }

  private async loadCache(): Promise<CachedChunk[]> {
    const now = Date.now();
    if (this.cache.length && now - this.cacheLoadedAt < CACHE_TTL_MS) {
      return this.cache;
    }

    const rows = await this.db
      .select({
        source: assistantDocChunks.source,
        title: assistantDocChunks.title,
        lang: assistantDocChunks.lang,
        content: assistantDocChunks.content,
        embedding: assistantDocChunks.embedding,
      })
      .from(assistantDocChunks);

    this.cache = rows
      .filter((r) => Array.isArray(r.embedding))
      .map((r) => ({
        source: r.source,
        title: r.title,
        lang: r.lang,
        content: r.content,
        embedding: r.embedding as number[],
      }));
    this.cacheLoadedAt = now;
    return this.cache;
  }

  async reindex(): Promise<ReindexResult> {
    const result = await reindexAssistantDocs(this.db, (msg) =>
      this.logger.log(msg),
    );
    this.invalidateCache();
    return result;
  }

  /**
   * The docs and what admins taught the assistant, best first. A taught answer weighs a little more: it was
   * written for exactly the kind of question the assistant could not answer.
   */
  async search(query: string, topK = 5): Promise<RagSearchHit[]> {
    const k = Math.max(1, Math.min(10, Math.round(topK)));
    const [docs, learned] = await Promise.all([
      this.searchDocs(query, k),
      this.searchLearned(query, k).catch(() => [] as RagSearchHit[]),
    ]);
    return [...learned, ...docs].sort((a, b) => b.score - a.score).slice(0, k);
  }

  private learnedCache: { rows: CachedChunk[]; at: number } | null = null;

  private async loadLearned(): Promise<CachedChunk[]> {
    if (this.learnedCache && Date.now() - this.learnedCache.at < CACHE_TTL_MS)
      return this.learnedCache.rows;
    const res = await this.db.execute(
      sql`select id, question, answer, embedding from assistant_learned_answers`,
    );
    const rows = (
      res.rows as {
        id: string;
        question: string;
        answer: string;
        embedding: number[] | null;
      }[]
    ).map((r) => ({
      source: `learned:${r.id}`,
      title: r.question,
      lang: 'any',
      content: `Question: ${r.question}\nAnswer from the Veriqa team: ${r.answer}`,
      embedding: Array.isArray(r.embedding) ? r.embedding : [],
    }));
    this.learnedCache = { rows, at: Date.now() };
    return rows;
  }

  private async searchLearned(
    query: string,
    k: number,
  ): Promise<RagSearchHit[]> {
    const trimmed = query.trim();
    const rows = await this.loadLearned();
    if (!trimmed || !rows.length) return [];
    const boost = (h: RagSearchHit) => ({
      ...h,
      score: Number(Math.min(1, h.score * 1.15).toFixed(4)),
    });
    const withVec = rows.filter((r) => r.embedding.length);
    if (withVec.length) {
      try {
        const [q] = await fetchEmbeddings([trimmed]);
        const vec = withVec.map((c) => ({
          source: c.source,
          title: c.title,
          lang: c.lang,
          content: c.content,
          score: Number(cosineSimilarity(q, c.embedding).toFixed(4)),
        }));
        const words = this.keywordScore(
          rows.filter((r) => !r.embedding.length),
          trimmed,
          k,
        );
        return [...vec, ...words]
          .sort((a, b) => b.score - a.score)
          .slice(0, k)
          .map(boost);
      } catch {
        // no embedding API: words only
      }
    }
    return this.keywordScore(rows, trimmed, k).map(boost);
  }

  private async searchDocs(query: string, topK = 5): Promise<RagSearchHit[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const k = Math.max(1, Math.min(10, Math.round(topK)));

    let chunks: CachedChunk[];
    try {
      chunks = await this.loadCache();
    } catch (e) {
      this.logger.warn(
        `Failed to load assistant_doc_chunks cache: ${e instanceof Error ? e.message : String(e)}`,
      );
      return this.keywordFallback(trimmed, k);
    }

    if (!chunks.length) {
      return this.keywordFallback(trimmed, k);
    }

    try {
      const [queryVec] = await fetchEmbeddings([trimmed]);
      return chunks
        .map((c) => ({
          source: c.source,
          title: c.title,
          lang: c.lang,
          score: Number(cosineSimilarity(queryVec, c.embedding).toFixed(4)),
          content: c.content,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, k);
    } catch (e) {
      this.logger.warn(
        `Embedding search failed, falling back to keyword scoring: ${e instanceof Error ? e.message : String(e)}`,
      );
      return this.keywordScore(chunks, trimmed, k);
    }
  }

  private keywordFallback(query: string, k: number): RagSearchHit[] {
    const raw = buildDocChunks().map((c) => ({
      ...c,
      embedding: [] as number[],
    }));
    return this.keywordScore(raw, query, k);
  }

  private keywordScore(
    chunks: CachedChunk[],
    query: string,
    k: number,
  ): RagSearchHit[] {
    const qTokens = [...new Set(normalizeForKeyword(query))];
    if (!qTokens.length) return [];

    return chunks
      .map((c) => {
        const titleText = normalizeForKeyword(c.title).join(' ');
        const bodyText = normalizeForKeyword(c.content).join(' ');
        let hits = 0;
        for (const t of qTokens) {
          if (titleText.includes(t)) hits += 2;
          else if (bodyText.includes(t)) hits += 1;
        }
        const score = Number((hits / (qTokens.length * 2)).toFixed(4));
        return {
          source: c.source,
          title: c.title,
          lang: c.lang,
          score,
          content: c.content,
        };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
}
