import { defineConfig } from 'drizzle-kit';

try {
  process.loadEnvFile();
} catch {
  // no .env file: rely on the real environment
}

// Database-first: SQL migrations in db/migrations are the source of truth.
// `npm run db:pull` introspects the live DB and regenerates src/db/schema.ts.
export default defineConfig({
  dialect: 'postgresql',
  out: './src/db',
  dbCredentials: { url: process.env.DATABASE_URL! },
  tablesFilter: ['!schema_migrations'],
  introspect: { casing: 'camel' },
});
