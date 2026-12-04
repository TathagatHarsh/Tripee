import 'server-only';
import { db } from '@/lib/db';
import { IntentRecord } from '@/lib/razorpay';
import { checkoutCustomer, checkoutState, istWindows, refundState, type FollowUpState } from '@/lib/paymentStates';

export type FollowUpRow = FollowUpState & {
  key: string;
  customerName: string | null;
  customerPhone: string | null;
  amountPaise: number | null;
  startedAt: Date;
  orderRef: string | null;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
};

const WEEK_MS = 7 * 86_400_000;

/** Checkouts and refunds that are not finished, with who/how much/links, for /admin/payments. */
export async function paymentFollowUps(now = new Date()) {
  const [recoveries, refunds] = await Promise.all([
    // Unpaid checkouts only from the last week: older ones are history, and letting
    // them in would push the ones that need a human out of the 100.
    db.paymentRecovery.findMany({
      where: { status: { not: 'completed' }, OR: [
        { status: { notIn: ['abandoned', 'pending'] } },
        { status: 'pending', lastError: { not: null } },
        { createdAt: { gte: new Date(now.getTime() - WEEK_MS) } },
      ] },
      orderBy: { createdAt: 'desc' }, take: 100,
    }),
    db.refundOperation.findMany({ where: { status: { not: 'processed' } }, orderBy: { createdAt: 'desc' }, take: 100 }),
  ]);
  const [attempts, refundOrders] = await Promise.all([
    db.checkoutAttempt.findMany({ where: { id: { in: recoveries.map((r) => r.id) } }, select: { id: true, response: true, order: { select: { ref: true } } } }),
    db.order.findMany({
      where: { razorpayPaymentId: { in: refunds.map((r) => r.paymentId) } },
      select: { ref: true, razorpayPaymentId: true, razorpayOrderId: true, customerName: true, customerPhone: true, payablePaise: true },
    }),
  ]);
  const attemptById = new Map(attempts.map((a) => [a.id, a]));
  const orderByPayment = new Map(refundOrders.map((o) => [o.razorpayPaymentId, o]));

  const checkouts: FollowUpRow[] = recoveries.map((r) => {
    const attempt = attemptById.get(r.id);
    const intent = IntentRecord.safeParse(attempt?.response);
    const customer = checkoutCustomer(r.request);
    return {
      ...checkoutState(r, now), key: `checkout:${r.id}`,
      customerName: customer.name, customerPhone: customer.phone,
      amountPaise: intent.success ? intent.data.amountPaise : customer.quotedPaise,
      startedAt: r.createdAt, orderRef: attempt?.order?.ref ?? null,
      razorpayOrderId: intent.success ? intent.data.razorpayOrderId : null, razorpayPaymentId: null,
    };
  });
  const refundRows: FollowUpRow[] = refunds.map((r) => {
    const order = orderByPayment.get(r.paymentId);
    return {
      ...refundState(r), key: `refund:${r.paymentId}`,
      customerName: order?.customerName ?? null, customerPhone: order?.customerPhone ?? null,
      amountPaise: order?.payablePaise ?? null, startedAt: r.createdAt, orderRef: order?.ref ?? null,
      razorpayOrderId: order?.razorpayOrderId ?? null, razorpayPaymentId: r.paymentId,
    };
  });

  return {
    // Oldest problem first; the waiting lists newest first, as they were loaded.
    attention: [...checkouts, ...refundRows].filter((r) => r.group === 'attention').sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime()),
    waiting: checkouts.filter((r) => r.group === 'waiting'),
    refunds: refundRows.filter((r) => r.group === 'waiting'),
    unpaid: checkouts.filter((r) => r.group === 'unpaid'),
  };
}

/** Money in, checkouts and refunds for today / the last 7 days / this month (IST), from Order and PaymentRecovery. */
export async function paymentStats(now = new Date()) {
  const w = istWindows(now);
  // Paid and not cancelled: a cancelled paid order is a refund on its way, not takings.
  const paid = (since: Date) => db.order.aggregate({
    where: { paymentStatus: 'paid', status: { not: 'cancelled' }, createdAt: { gte: since } },
    _sum: { payablePaise: true }, _count: true,
  });
  const [today, week, month, checkouts, refunded] = await Promise.all([
    paid(w.today), paid(w.week), paid(w.month),
    db.paymentRecovery.findMany({ where: { createdAt: { gte: w.month } }, select: { status: true, lastError: true, createdAt: true } }),
    // ponytail: refund time is approximated by the order's last update; join RefundOperation if that ever drifts.
    db.order.aggregate({ where: { paymentStatus: 'refunded', updatedAt: { gte: w.month } }, _sum: { payablePaise: true }, _count: true }),
  ]);
  const money = (a: typeof today) => ({ paise: a._sum.payablePaise ?? 0, orders: a._count });
  const groups = checkouts.map((c) => checkoutState(c, now).group);
  const count = (g: string) => groups.filter((x) => x === g).length;
  return {
    today: money(today), week: money(week), month: money(month),
    checkouts: { started: checkouts.length, paid: count('done'), waiting: count('waiting'), unpaid: count('unpaid') },
    refunded: { paise: refunded._sum.payablePaise ?? 0, orders: refunded._count },
  };
}
