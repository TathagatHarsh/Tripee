import { callerKey, CROSS_SITE_MESSAGE, crossSite, LIMITS, rateLimit, tooMany } from "@/lib/apiGuard";
import { openPaymentIntent } from "@/lib/checkoutPayment";
import { db } from "@/lib/db";
import { log } from "@/lib/log";
import { keyId, paymentCheckoutAvailable } from "@/lib/razorpay";

const fail = (error: string, status: number) => Response.json({ error }, { status });
const GONE = "This quote is no longer available";
const PRICE_CHANGED = "The price was updated — please review it before paying.";
/** Payment isn't opened this close to expiry: a UPI payment landing after it would be charged, then refunded. */
const LAST_PAY_MINUTES = 10;

/** Binds a Razorpay order to a live quote. Nothing is charged here. */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  if (crossSite(req)) return fail(CROSS_SITE_MESSAGE, 403);
  const limit = rateLimit("custom-payment", callerKey(req), LIMITS.orders);
  if (!limit.ok) return tooMany(limit, "payment attempts");
  if (!paymentCheckoutAvailable()) return fail("Payments are unavailable right now. Nothing was charged. Please try again.", 502);

  const { token } = await ctx.params;
  const r = await db.customRequest.findUnique({ where: { token }, select: { id: true, status: true, quotePaise: true, quoteExpiresAt: true } });
  if (!r) return fail("Not found", 404);
  if (r.status !== "quoted" || !r.quotePaise || !r.quoteExpiresAt || r.quoteExpiresAt <= new Date()) return fail(GONE, 409);
  if (r.quoteExpiresAt.getTime() - Date.now() < LAST_PAY_MINUTES * 60_000)
    return fail("This quote expires in a few minutes, too soon to pay safely. Nothing was charged. Message us on WhatsApp for a fresh quote.", 409);

  const key = `custom:${r.id}`;
  try {
    const intent = await openPaymentIntent(key, key, r.quotePaise);
    if (intent.kind === "ok") {
      // Read again now the Razorpay order is bound: adminQuote can't re-price past this point (it checks for the
      // binding under the same lock), so a price changed before it shows here. The next press binds the new price.
      const fresh = await db.customRequest.findUnique({ where: { id: r.id }, select: { status: true, quotePaise: true } });
      if (fresh?.status !== "quoted") return fail(GONE, 409);
      if (fresh.quotePaise !== intent.record.amountPaise) return fail(PRICE_CHANGED, 409);
      return Response.json({ razorpayOrderId: intent.record.razorpayOrderId, amountPaise: intent.record.amountPaise, keyId: keyId() });
    }
    if (intent.kind !== "unavailable") return fail(GONE, 409);
  } catch (error) {
    log("error", "custom_payment_intent_failed", { id: r.id, error: String(error) });
  }
  return fail("Payments are unavailable right now. Nothing was charged. Please try again.", 502);
}
