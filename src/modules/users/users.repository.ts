import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../db/database.module';
import { users } from '../../db/schema';

export type User = typeof users.$inferSelect;
/** Minimal identity attached to authenticated requests. */
export type UserIdentity = Pick<User, 'id' | 'email' | 'name'>;

const identity = { id: users.id, email: users.email, name: users.name };

/** Fields a user may change about themselves. */
export type ProfilePatch = Partial<
  Pick<User, 'name' | 'avatarUrl' | 'color' | 'locale' | 'theme'>
>;

/** What the API returns about the signed-in user (never the password hash). */
const profile = {
  id: users.id,
  email: users.email,
  name: users.name,
  avatarUrl: users.avatarUrl,
  color: users.color,
  locale: users.locale,
  theme: users.theme,
  emailVerifiedAt: users.emailVerifiedAt,
  hasPassword: sql<boolean>`${users.passwordHash} is not null`,
  createdAt: users.createdAt,
};

/** Data access for `users`. The only place that queries this table. */
@Injectable()
export class UsersRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async findByEmail(
    email: string,
    db: Executor = this.db,
  ): Promise<User | undefined> {
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return row;
  }

  async existsByEmail(email: string, db: Executor = this.db): Promise<boolean> {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return Boolean(row);
  }

  async findById(
    id: string,
    db: Executor = this.db,
  ): Promise<User | undefined> {
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row;
  }

  async findProfile(id: string, db: Executor = this.db) {
    const [row] = await db
      .select(profile)
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row;
  }

  async updateProfile(id: string, patch: ProfilePatch, db: Executor = this.db) {
    const [row] = await db
      .update(users)
      .set(patch)
      .where(eq(users.id, id))
      .returning(profile);
    return row;
  }

  async updatePasswordHashById(
    id: string,
    passwordHash: string,
    db: Executor = this.db,
  ) {
    await db.update(users).set({ passwordHash }).where(eq(users.id, id));
  }

  async create(
    data: { email: string; name: string; passwordHash: string },
    db: Executor = this.db,
  ): Promise<UserIdentity> {
    const [row] = await db.insert(users).values(data).returning(identity);
    return row;
  }

  /** Sets email_verified_at once (keeps the first verification time). */
  async markEmailVerified(
    email: string,
    db: Executor = this.db,
  ): Promise<UserIdentity | undefined> {
    const [row] = await db
      .update(users)
      .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(eq(users.email, email))
      .returning(identity);
    return row;
  }

  async updatePasswordHash(
    email: string,
    passwordHash: string,
    db: Executor = this.db,
  ): Promise<UserIdentity | undefined> {
    const [row] = await db
      .update(users)
      .set({ passwordHash })
      .where(eq(users.email, email))
      .returning(identity);
    return row;
  }
}
