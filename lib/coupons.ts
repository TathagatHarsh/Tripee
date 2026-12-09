/**
 * Coupon arithmetic. Pure, so lib/checkout (which also runs in the browser)
 * can import it; the database lookup is in lib/couponData.
 */

export interface CouponTerms {
  code: string;
  kind: "percent" | "flat";
  /** Percent 1-100, or paise for a flat coupon. */
  value: number;
  minOrderPaise: number;
  maxDiscountPaise: number | null;
}

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Paise off the cakes. Never more than the cakes cost; delivery is never discounted. */
export function couponDiscount(coupon: CouponTerms, cakesPaise: number): number {
  const raw =
    coupon.kind === "percent"
      ? Math.floor((cakesPaise * coupon.value) / 100)
      : coupon.value;
  const capped =
    coupon.maxDiscountPaise != null ? Math.min(raw, coupon.maxDiscountPaise) : raw;
  return Math.max(0, Math.min(capped, cakesPaise));
}

/** What the coupon does, in a line an admin or customer reads. */
export function describeCoupon(c: CouponTerms): string {
  const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN")}`;
  const off = c.kind === "percent" ? `${c.value}% off` : `${rupees(c.value)} off`;
  const cap = c.kind === "percent" && c.maxDiscountPaise != null ? ` (up to ${rupees(c.maxDiscountPaise)})` : "";
  const min = c.minOrderPaise > 0 ? ` on cakes over ${rupees(c.minOrderPaise)}` : "";
  return off + cap + min;
}
