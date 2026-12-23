import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/app.exception';
import { CouponsRepository } from '../repositories/coupons.repository';

/** Discount codes, managed from the admin site (used at checkout by BillingService). */
@Injectable()
export class CouponsService {
  constructor(private readonly repo: CouponsRepository) {}

  list(q: string, p: { page: number; pageSize: number }) {
    return this.repo.list(q, p);
  }

  async create(
    by: string,
    c: {
      code: string;
      percentOff?: number;
      amountOffVnd?: number;
      plans?: string[];
      cycles?: string[];
      maxRedemptions?: number;
      expiresAt?: string;
      note?: string;
    },
  ) {
    if (!c.percentOff === !c.amountOffVnd)
      throw new AppException(
        400,
        'VALIDATION_FAILED',
        'Give either a percentage or an amount off.',
        { percentOff: ['Give either a percentage or an amount off.'] },
      );
    const id = await this.repo.create({
      code: c.code.trim().toUpperCase(),
      percentOff: c.percentOff ?? null,
      amountOffVnd: c.amountOffVnd ?? null,
      plans: c.plans?.length ? c.plans : null,
      cycles: c.cycles?.length ? c.cycles : null,
      maxRedemptions: c.maxRedemptions ?? null,
      expiresAt: c.expiresAt ?? null,
      note: c.note?.trim() ?? '',
      createdBy: by,
    });
    if (!id)
      throw new AppException(
        409,
        'COUPON_EXISTS',
        'A discount code with this name already exists.',
      );
    return await this.repo.byId(id);
  }

  async setActive(id: string, active: boolean) {
    const c = await this.repo.byId(id);
    if (!c)
      throw new AppException(
        404,
        'COUPON_NOT_FOUND',
        'Discount code not found.',
      );
    await this.repo.setActive(id, active);
    return { ...c, active };
  }
}
