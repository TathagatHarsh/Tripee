/**
 * What a payment-follow-up row means, in the shop owner's words.
 *
 * Pure so it can be tested without a database: lib/paymentFollowUp loads the rows,
 * app/admin/payments renders whatever this returns.
 */

export type FollowUpGroup = "attention" | "waiting" | "unpaid" | "done";
export type FollowUpTone = "bad" | "warn" | "accent" | "plain";
export type FollowUpState = { group: FollowUpGroup; badge: string; tone: FollowUpTone; explain: string };

const DAY_MS = 86_400_000;
/** lib/paymentRecovery marks a checkout nobody paid for as `abandoned` after this long. */
export const UNPAID_AFTER_MS = 3 * DAY_MS;

const IST_OFFSET_MS = 5.5 * 3_600_000;

/** A checkout someone started: one PaymentRecovery row (made when the customer opens the Razorpay screen). */
export function checkoutState(r: { status: string; lastError: string | null; createdAt: Date }, now: Date): FollowUpState {
  if (r.status === "completed") return { group: "done", badge: "Paid", tone: "plain", explain: "Paid and the order was placed." };
  if (r.status === "refund_required") return {
    group: "attention", badge: "Paid, but no order", tone: "bad",
    explain: "The customer paid, but the order could not be placed (for example the price or delivery time changed while they were paying). "
      + "The money is being refunded automatically and shows under Refunds below. Call the customer to explain, and check the refund in Razorpay.",
  };
  const old = now.getTime() - r.createdAt.getTime() >= UNPAID_AFTER_MS;
  if (r.status === "abandoned" || (r.status === "pending" && old)) return {
    group: "unpaid", badge: "Didn't pay", tone: "plain",
    explain: "The customer left the payment screen without paying. No money was taken.",
  };
  if (r.status === "pending" && r.lastError) return {
    group: "attention", badge: "Couldn't check", tone: "warn",
    explain: "Our automatic check could not confirm this payment with Razorpay, and it keeps retrying every few minutes. "
      + "Open it in Razorpay: if no payment shows there, no money was taken. If a payment shows as captured and no order appears within an hour, call the customer.",
  };
  if (r.status === "pending") return {
    group: "waiting", badge: "Not paid yet", tone: "accent",
    explain: "The customer opened the payment screen but has not paid. No money has been taken. If they pay, the order appears in Orders by itself. Nothing to do.",
  };
  return { group: "attention", badge: `Unusual: ${r.status}`, tone: "warn", explain: "This checkout is in a state this page does not know. Check it in Razorpay." };
}

/** A refund the shop owes: one RefundOperation row. `status` is Razorpay's refund status. */
export function refundState(r: { status: string; lastError: string | null }): FollowUpState {
  if (r.status === "processed") return { group: "done", badge: "Refunded", tone: "plain", explain: "The money has been sent back." };
  if (r.status === "failed") return {
    group: "attention", badge: "Refund failed", tone: "bad",
    explain: "Razorpay could not send this refund. Open the payment in Razorpay, refund it from there, then let the customer know.",
  };
  if (r.lastError) return {
    group: "attention", badge: "Refund retrying", tone: "warn",
    explain: "We could not reach Razorpay to send this refund. It retries automatically every few minutes. If it is still here tomorrow, refund it from Razorpay.",
  };
  return {
    group: "waiting", badge: "Refund on its way", tone: "accent",
    explain: "The refund has been sent. Razorpay usually takes 5 to 7 working days to put the money back in the customer's account. Nothing to do.",
  };
}

/** Customer details from a saved checkout request; anything missing comes back null, never throws. */
export function checkoutCustomer(request: unknown): { name: string | null; phone: string | null; quotedPaise: number | null } {
  const r = (request && typeof request === "object" ? request : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return {
    name: str(r.customerName),
    phone: str(r.customerPhone),
    quotedPaise: typeof r.quotedOrderTotalPaise === "number" ? r.quotedOrderTotalPaise : null,
  };
}

/** Start of today, of the last 7 days (today included) and of this calendar month, all in IST. */
export function istWindows(now: Date) {
  const local = new Date(now.getTime() + IST_OFFSET_MS);
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - IST_OFFSET_MS;
  return {
    today: new Date(day),
    week: new Date(day - 6 * DAY_MS),
    month: new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - IST_OFFSET_MS),
  };
}

export const razorpayPaymentUrl = (paymentId: string) => `https://dashboard.razorpay.com/app/payments/${encodeURIComponent(paymentId)}`;
export const razorpayOrderUrl = (orderId: string) => `https://dashboard.razorpay.com/app/orders/${encodeURIComponent(orderId)}`;
