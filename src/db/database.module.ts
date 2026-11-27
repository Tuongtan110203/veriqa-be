import {
  Global,
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as relations from './relations';
import * as tables from './schema';

export const schema = { ...tables, ...relations };
export type Database = NodePgDatabase<typeof schema>;
/** A transaction handle — same query API as Database. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** What repositories accept: the shared client, or the current transaction. */
export type Executor = Database | Transaction;

export const PG_POOL = Symbol('PG_POOL');
export const DB = Symbol('DB');

/** Inject the typed Drizzle client (repositories only). */
export const InjectDb = () => Inject(DB);

/**
 * Unit of Work: services group several repository calls into one transaction
 * without touching Drizzle themselves —
 *   await this.uow.run(async (tx) => { await repoA.x(…, tx); await repoB.y(…, tx); });
 */
@Injectable()
export class UnitOfWork {
  constructor(@InjectDb() private readonly db: Database) {}
  run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }
}

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}
  async onApplicationShutdown() {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Pool({
          connectionString: config.getOrThrow<string>('DATABASE_URL'),
          max: 10,
        }),
    },
    {
      provide: DB,
      inject: [PG_POOL],
      useFactory: (pool: Pool): Database => drizzle(pool, { schema }),
    },
    UnitOfWork,
    PoolCloser,
  ],
  exports: [DB, PG_POOL, UnitOfWork],
})
export class DatabaseModule {}
