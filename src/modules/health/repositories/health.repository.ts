import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { type Database, InjectDb } from '../../../db/database.module';

/** The only DB access of the health check: a round-trip. */
@Injectable()
export class HealthRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async ping(): Promise<void> {
    await this.db.execute(sql`select 1`);
  }
}
