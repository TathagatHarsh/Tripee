import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: () => {}, revalidatePath: () => {} }));
import { db } from '../lib/db';
import { financialYear, issueInvoice } from '../lib/invoiceNumber';
import { applyStatusTransition } from '../lib/orderTransition';
import { loadInvoicePdf } from '../lib/invoiceLoad';

/** Invoice numbering against an isolated PostgreSQL: the counter, the idempotence, the confirm hook. */
const url = process.env.ASSIGNMENT_TEST_DATABASE_URL;
const run = randomUUID().replaceAll('-', '').slice(0, 6).toUpperCase();
let n = 0;

describe.skipIf(!url)('invoice numbering on isolated PostgreSQL', () => {
  const ids: string[] = [];
  beforeAll(() => { process.env.DATABASE_URL = url!; });
  afterAll(async () => { await db.order.deleteMany({ where: { id: { in: ids } } }); });

  async function order(over: object = {}) {
    const o = await db.order.create({
      data: {
        ref: `MC-INV${run}${n++}`, priceBreakdown: { subtotal: 100000, gstRate: 0.05, gst: 5000, total: 105000 },
        totalPaise: 105000, payablePaise: 105000, productSubtotalPaise: 100000,
        deliverySlot: 'asap', leadHours: 4, status: 'confirmed', ...over,
      },
    });
    ids.push(o.id);
    return o;
  }
  // A far-off FY nothing else writes, so serials are predictable within this run.
  const now = new Date(`20${40 + (parseInt(run, 16) % 50)}-07-01T06:00:00Z`);
  const fy = financialYear(now);

  it('issues consecutive numbers', async () => {
    await db.invoiceCounter.deleteMany({ where: { fy } });
    const [a, b] = [await order(), await order()];
    const first = await db.$transaction((tx) => issueInvoice(tx, a.id, now));
    const second = await db.$transaction((tx) => issueInvoice(tx, b.id, now));
    expect(first).toBe(`INV/${fy}/00001`);
    expect(second).toBe(`INV/${fy}/00002`);
  });

  it('is idempotent and sets invoicedAt', async () => {
    const o = await order();
    const before = (await db.invoiceCounter.findUnique({ where: { fy } }))?.last ?? 0;
    const x = await db.$transaction((tx) => issueInvoice(tx, o.id, now));
    const y = await db.$transaction((tx) => issueInvoice(tx, o.id, now));
    expect(y).toBe(x);
    expect((await db.invoiceCounter.findUniqueOrThrow({ where: { fy } })).last).toBe(before + 1);
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).invoicedAt).toEqual(now);
  });

  it('numbers a pickup order when staff confirm it', async () => {
    const o = await order({ status: 'draft', fulfillmentMethod: 'pickup', deliverySlot: 'pickup' });
    expect(o.invoiceNo).toBeNull();
    expect(await applyStatusTransition(o.ref, 'confirmed', null)).toBe(true);
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).invoiceNo).toMatch(/^INV\/\d{4}\/\d{5,}$/);
  });
  it('keeps InvoiceCounter closed to the public Supabase API (RLS on)', async () => {
    const [row] = await db.$queryRaw<{ relrowsecurity: boolean }[]>`select relrowsecurity from pg_class where relname = 'InvoiceCounter'`;
    expect(row.relrowsecurity).toBe(true);
  });

  it('loadInvoicePdf honours the reader', async () => {
    const user = await db.userProfile.create({ data: { id: `inv-user-${run}`, role: 'CUSTOMER' } });
    const o = await order({ userId: user.id });
    const plain = await order();
    await db.$transaction((tx) => issueInvoice(tx, o.id, now));
    try {
      const sys = await loadInvoicePdf({ id: o.id }, 'system');
      expect(sys?.filename).toMatch(/^INV-\d{4}-\d{5,}\.pdf$/);
      expect(Buffer.from(sys!.bytes.slice(0, 5)).toString()).toBe('%PDF-');
      expect(await loadInvoicePdf({ ref: o.ref }, { userId: user.id })).not.toBeNull();
      // An account's order is not opened by the guest cookie, even one naming it (shared browser after sign-out).
      expect(await loadInvoicePdf({ ref: o.ref }, { guestRefs: [o.ref] })).toBeNull();
      expect(await loadInvoicePdf({ ref: o.ref }, { userId: 'someone-else' })).toBeNull();
      expect(await loadInvoicePdf({ ref: o.ref }, { guestRefs: ['MC-OTHER'] })).toBeNull();
      expect(await loadInvoicePdf({ id: plain.id }, 'admin')).toBeNull(); // never invoiced
    } finally {
      await db.order.deleteMany({ where: { userId: user.id } });
      await db.userProfile.delete({ where: { id: user.id } });
    }
  });
});
