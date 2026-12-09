import "server-only";
import { db } from "@/lib/db";
import { type CouponTerms, normalizeCode } from "@/lib/coupons";

export type CouponLookup =
  | { ok: true; coupon: CouponTerms | null }
  | { ok: false; message: string };

/**
 * The coupon a customer typed, checked against the database.
 *
 * `paid`: the customer already paid the discounted total, so a coupon that
 * expired or ran out since is still honoured — only a deleted one is refused.
 */
export async function lookupCoupon(raw: string | undefined, { paid = false } = {}): Promise<CouponLookup> {
  const code = raw ? normalizeCode(raw) : "";
  if (!code) return { ok: true, coupon: null };

  const row = await db.coupon.findUnique({ where: { code } });
  if (!row) return { ok: false, message: "That coupon code isn't valid." };
  if (!paid) {
    if (!row.isActive) return { ok: false, message: "That coupon is no longer active." };
    if (row.expiresAt && row.expiresAt.getTime() < Date.now()) return { ok: false, message: "That coupon has expired." };
    if (row.usageLimit != null && row.usedCount >= row.usageLimit) return { ok: false, message: "That coupon has been fully used." };
  }
  return {
    ok: true,
    coupon: {
      code: row.code,
      kind: row.kind === "flat" ? "flat" : "percent",
      value: row.value,
      minOrderPaise: row.minOrderPaise,
      maxDiscountPaise: row.maxDiscountPaise,
    },
  };
}

export function couponProblem(message: string) {
  return Response.json({ error: message, code: "coupon_invalid", field: "couponCode" }, { status: 422 });
}
