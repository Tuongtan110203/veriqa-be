import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { resultComments, users } from '../../../db/schema';

const c = resultComments;

/** Data access for `result_comments`. */
@Injectable()
export class CommentsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private columns() {
    return {
      id: c.id,
      body: c.body,
      author: { id: users.id, name: users.name, color: users.color },
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }

  list(resultId: string, db: Executor = this.db) {
    return db
      .select(this.columns())
      .from(c)
      .leftJoin(users, eq(users.id, c.authorId))
      .where(eq(c.resultId, resultId))
      .orderBy(asc(c.createdAt), asc(c.id));
  }

  async get(id: string, db: Executor = this.db) {
    const [row] = await db
      .select(this.columns())
      .from(c)
      .leftJoin(users, eq(users.id, c.authorId))
      .where(eq(c.id, id))
      .limit(1);
    return row;
  }

  async findRow(resultId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(c)
      .where(and(eq(c.resultId, resultId), eq(c.id, id)))
      .limit(1);
    return row;
  }

  async insert(
    resultId: string,
    authorId: string,
    body: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(c)
      .values({ resultId, authorId, body })
      .returning({ id: c.id });
    return row.id;
  }

  async update(id: string, body: string, db: Executor = this.db) {
    await db.update(c).set({ body }).where(eq(c.id, id));
  }

  async delete(id: string, db: Executor = this.db) {
    await db.delete(c).where(eq(c.id, id));
  }
}
