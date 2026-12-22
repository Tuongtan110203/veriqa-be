-- RAG document chunks + embeddings for Veriqa Assistant (Stage 2).
-- Uses jsonb float arrays so pure-Node cosine similarity works without requiring pgvector on the server.
CREATE TABLE IF NOT EXISTS assistant_doc_chunks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  source text NOT NULL UNIQUE,
  title text NOT NULL,
  lang text NOT NULL DEFAULT 'all',
  content text NOT NULL,
  content_hash text NOT NULL,
  embedding jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
