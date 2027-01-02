import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { FakeDb } from '@/lib/mbowazap/testing/fake-supabase';

const h = vi.hoisted(() => ({ db: null as unknown as FakeDb }));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ supabase: h.db.client(), accountId: 'a1', userId: 'u1' }),
  getCurrentAccount: vi.fn(),
  toErrorResponse: (err: Error) => Response.json({ error: err.message }, { status: 500 }),
}));

import { POST } from './route';

const redeem = () =>
  POST(
    new NextRequest('http://x/api', {
      method: 'POST',
      body: JSON.stringify({ action: 'redeem', coupon_id: 'p1', order_value: 100 }),
    })
  );
const coupon = () => h.db.rows('promo_coupons')[0];

beforeEach(() => {
  h.db = new FakeDb();
  h.db.seed('promo_coupons', [
    {
      id: 'p1', account_id: 'a1', is_active: true, discount_type: 'percent', discount_value: 10,
      max_uses: 1, uses_count: 0, attributed_revenue: 0, min_order_value: 0, expires_at: null,
    },
  ]);
});

it('counts a redemption up to the limit', async () => {
  expect((await redeem()).status).toBe(200);
  expect(coupon()).toMatchObject({ uses_count: 1, attributed_revenue: 90 });
  expect((await redeem()).status).toBe(409);
});

it('does not use up the coupon when the redemption was not recorded', async () => {
  h.db.failNext = { table: 'coupon_redemptions', error: { message: 'down' } };
  expect((await redeem()).status).toBe(500);
  expect(coupon()).toMatchObject({ uses_count: 0, attributed_revenue: 0 });
  expect((await redeem()).status).toBe(200);
});
