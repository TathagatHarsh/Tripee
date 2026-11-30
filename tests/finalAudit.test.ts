import { beforeEach, expect, it, vi } from 'vitest';

const gateway = vi.hoisted(() => ({ fetchPayment: vi.fn(), gatewayGet: vi.fn() }));
const db = vi.hoisted(() => ({ paymentRecovery: { findUnique: vi.fn() }, checkoutAttempt: { upsert: vi.fn() } }));
vi.mock('server-only', () => ({}));
vi.mock('../lib/razorpay', () => ({ ...gateway, IntentRecord: { safeParse: () => ({ success: false }) } }));
vi.mock('../lib/db', () => ({ db }));
vi.mock('../lib/placeOrder', () => ({ placeCheckout: vi.fn() }));
vi.mock('../lib/checkoutPayment', () => ({ refundPayment: vi.fn() }));
vi.mock('../lib/refunds', () => ({ refundOperationStatus: vi.fn() }));
vi.mock('../lib/assignment', () => ({ startAssignment: vi.fn() }));
vi.mock('../lib/customRequests', () => ({ payCustomRequest: vi.fn() }));

import { recoverPayment } from '../lib/paymentRecovery';
import { workerAuthorised } from '../lib/workerAuth';

const captured = { id: 'pay_1', status: 'captured', amount_refunded: 0, currency: 'INR', amount: 50000 };
beforeEach(() => { Object.values(gateway).forEach((f) => f.mockReset()); db.paymentRecovery.findUnique.mockReset(); });

it('ignores a captured payment that has no Razorpay order (payment link, QR), instead of failing the webhook', async () => {
  gateway.fetchPayment.mockResolvedValue({ ...captured, order_id: null });
  await expect(recoverPayment('pay_1')).resolves.toBeUndefined();
  expect(gateway.gatewayGet).not.toHaveBeenCalled();
});

it('ignores an order with no receipt, or a receipt no checkout saved', async () => {
  gateway.fetchPayment.mockResolvedValue({ ...captured, order_id: 'order_1' });
  gateway.gatewayGet.mockResolvedValue({ id: 'order_1', receipt: null, amount: 50000, currency: 'INR' });
  await expect(recoverPayment('pay_1')).resolves.toBeUndefined();

  gateway.gatewayGet.mockResolvedValue({ id: 'order_1', receipt: 'not-ours', amount: 50000, currency: 'INR' });
  db.paymentRecovery.findUnique.mockResolvedValue(null);
  await expect(recoverPayment('pay_1')).resolves.toBeUndefined();
  expect(db.checkoutAttempt.upsert).not.toHaveBeenCalled();
});

it('still asks for a retry when Razorpay cannot be reached', async () => {
  gateway.fetchPayment.mockResolvedValue(null);
  await expect(recoverPayment('pay_1')).rejects.toThrow();
});

it('authorises internal workers only with the exact bearer secret', () => {
  const req = (auth?: string) => new Request('http://x', { headers: auth ? { authorization: auth } : {} });
  expect(workerAuthorised(req('Bearer s3cret'), 's3cret')).toBe(true);
  expect(workerAuthorised(req('Bearer s3cre'), 's3cret')).toBe(false);
  expect(workerAuthorised(req(), 's3cret')).toBe(false);
  expect(workerAuthorised(req('Bearer '), '')).toBe(false);
  expect(workerAuthorised(req('Bearer undefined'), undefined)).toBe(false);
});
