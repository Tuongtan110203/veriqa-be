/**
 * Index Veriqa Assistant documentation chunks into `assistant_doc_chunks`.
 * Uses incremental SHA-256 hashing so unchanged chunks are not re-embedded.
 *
 *   npm run assistant:index
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as relations from '../src/db/relations';
import * as schema from '../src/db/schema';
import { reindexAssistantDocs } from '../src/modules/failure-analysis/services/assistant-rag.service';

try {
  process.loadEnvFile();
} catch {
  // no .env file: rely on the real environment
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is required');
  }

  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema: { ...schema, ...relations } });

  try {
    const result = await reindexAssistantDocs(db, (msg) => console.log(msg));
    console.log('Assistant docs indexed:', result);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
