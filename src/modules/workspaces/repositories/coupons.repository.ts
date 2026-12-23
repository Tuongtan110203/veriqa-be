import { Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';

export interface CouponRow {
  id: string;
  code: string;
  percentOff: number | null;
  amountOffVnd: number | null;
  plans: string[] | null;
  cycles: string[] | null;
  maxRedemptions: number | null;
  redemptions: number;
  expiresAt: string | null;
  active: boolean;
  note: string;
  createdAt: string;
  createdBy: string | null;
}

const COLUMNS = sql`c.id, c.code, c.percent_off as "percentOff", c.amount_off_vnd as "amountOffVnd", c.plans, c.cycles,
  c.max_redemptions as "maxRedemptions", c.redemptions, c.expires_at as "expiresAt", c.active, c.note,
  c.created_at as "createdAt", u.email as "createdBy"`;

/** Discount codes for paid plans (created in the admin site, typed at checkout). */
@Injectable()
export class CouponsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private async rows<T>(q: SQL, db: Executor = this.db) {
    return (await db.execute(q)).rows as T[];
  }

  async byCode(code: string) {
    const [row] = await this.rows<CouponRow>(sql`
      select ${COLUMNS} from coupons c left join users u on u.id = c.created_by
      where c.code = ${code.trim().toUpperCase()}`);
    return row;
  }

  async byId(id: string) {
    const [row] = await this.rows<CouponRow>(sql`
      select ${COLUMNS} from coupons c left join users u on u.id = c.created_by where c.id = ${id}`);
    return row;
  }

  async list(q: string, p: { page: number; pageSize: number }) {
    const l = `%${q
      .trim()
      .toUpperCase()
      .replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const filter = q.trim()
      ? sql`where c.code like ${l} or c.note ilike ${l}`
      : sql``;
    const [items, total] = await Promise.all([
      this.rows<CouponRow & { revenueVnd: number; discountVnd: number }>(sql`
        select ${COLUMNS},
          coalesce((select sum(o.amount_vnd) from billing_orders o where o.coupon_id = c.id and o.status = 'paid'), 0)::float as "revenueVnd",
          coalesce((select sum(o.discount_vnd) from billing_orders o where o.coupon_id = c.id and o.status = 'paid'), 0)::float as "discountVnd"
        from coupons c left join users u on u.id = c.created_by ${filter}
        order by c.active desc, c.created_at desc
        limit ${p.pageSize} offset ${(p.page - 1) * p.pageSize}`),
      this.rows<{ n: number }>(
        sql`select count(*)::int as n from coupons c ${filter}`,
      ),
    ]);
    return { items, total: total[0]?.n ?? 0 };
  }

  async create(c: {
    code: string;
    percentOff: number | null;
    amountOffVnd: number | null;
    plans: string[] | null;
    cycles: string[] | null;
    maxRedemptions: number | null;
    expiresAt: string | null;
    note: string;
    createdBy: string;
  }) {
    const [row] = await this.rows<{ id: string }>(sql`
      insert into coupons (code, percent_off, amount_off_vnd, plans, cycles, max_redemptions, expires_at, note, created_by)
      values (${c.code}, ${c.percentOff}, ${c.amountOffVnd},
        ${
          c.plans
            ? sql`array[${sql.join(
                c.plans.map((x) => sql`${x}`),
                sql`, `,
              )}]::text[]`
            : sql`null`
        },
        ${
          c.cycles
            ? sql`array[${sql.join(
                c.cycles.map((x) => sql`${x}`),
                sql`, `,
              )}]::text[]`
            : sql`null`
        },
        ${c.maxRedemptions}, ${c.expiresAt}, ${c.note}, ${c.createdBy})
      on conflict (code) do nothing
      returning id`);
    return row?.id ?? null;
  }

  async setActive(id: string, active: boolean) {
    await this.db.execute(
      sql`update coupons set active = ${active} where id = ${id}`,
    );
  }

  async redeem(id: string, db: Executor = this.db) {
    await db.execute(
      sql`update coupons set redemptions = redemptions + 1 where id = ${id}`,
    );
  }
}
