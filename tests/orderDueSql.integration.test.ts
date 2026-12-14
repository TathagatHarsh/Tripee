import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { Prisma } from '@prisma/client';
import { db } from '../lib/db';
import { dueAt } from '../lib/orders';
import { overdueOrderCount, overdueWhere } from '../lib/orderDueSql';

const url = process.env.ASSIGNMENT_TEST_DATABASE_URL;
const tag = `OD-${Date.now()}`;
const H = 3600_000;

type Shape = { status: 'draft' | 'confirmed' | 'out_for_delivery' | 'delivered'; createdAt: Date; leadHours: number; confirmedAt?: Date; dueAt?: Date; requestedFor?: Date };

describe.skipIf(!url)('overdue rule on isolated PostgreSQL', () => {
  beforeAll(() => { process.env.DATABASE_URL = url!; });
  afterAll(async () => {
    await db.order.deleteMany({ where: { ref: { startsWith: tag } } });
    await db.$disconnect();
  });

  it('flags only open orders past the time the customer was promised, the same as lib/orders dueAt', async () => {
    const now = new Date();
    const ago = (h: number) => new Date(now.getTime() - h * H);
    const ahead = (h: number) => new Date(now.getTime() + h * H);
    const cases: Record<string, { shape: Shape; late: boolean }> = {
      // The bell's bug: placed 5h ago with a 2h lead, but booked for tomorrow.
      scheduledForTomorrow: { shape: { status: 'confirmed', createdAt: ago(5), leadHours: 2, dueAt: ahead(24) }, late: false },
      requestedTomorrowNoDueAt: { shape: { status: 'confirmed', createdAt: ago(5), leadHours: 2, requestedFor: ahead(24) }, late: false },
      dueAnHourAgo: { shape: { status: 'out_for_delivery', createdAt: ago(5), leadHours: 2, dueAt: ago(1) }, late: true },
      requestedAnHourAgo: { shape: { status: 'confirmed', createdAt: ago(5), leadHours: 2, requestedFor: ago(1) }, late: true },
      leadFromConfirmation: { shape: { status: 'confirmed', createdAt: ago(5), leadHours: 2, confirmedAt: ago(1) }, late: false },
      leadFromCreation: { shape: { status: 'draft', createdAt: ago(3), leadHours: 2 }, late: true },
      deliveredLongAgo: { shape: { status: 'delivered', createdAt: ago(48), leadHours: 2, dueAt: ago(40) }, late: false },
    };

    const product = await db.cakeProduct.findFirstOrThrow();
    for (const [name, { shape }] of Object.entries(cases)) {
      await db.order.create({ data: { ref: `${tag}-${name}`, cakeProductId: product.id, config: {}, cakeName: 'Test cake', totalPaise: 100000, productSubtotalPaise: 100000, payablePaise: 100000, priceBreakdown: {}, deliverySlot: 'scheduled', deliveryLocation: {}, customerPhone: '+919876543210', ...shape } });
    }

    const rows = await db.$queryRaw<{ ref: string }[]>`SELECT ref FROM "Order" WHERE ${overdueWhere(now)} AND ref LIKE ${`${tag}-%`}`;
    const flagged = new Set(rows.map((r) => r.ref.slice(tag.length + 1)));

    for (const [name, { shape, late }] of Object.entries(cases)) {
      expect({ name, late: flagged.has(name) }).toEqual({ name, late });
      // SQL and the JS rule the order pages display must never disagree.
      const open = shape.status !== 'delivered';
      expect({ name, late: open && dueAt(shape) < now }).toEqual({ name, late });
    }
  });

  it('overdueOrderCount counts exactly the rows overdueWhere selects', async () => {
    const now = new Date();
    const [{ n }] = await db.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM "Order" WHERE ${overdueWhere(now)}`);
    expect(await overdueOrderCount(now)).toBe(Number(n));
  });
});
