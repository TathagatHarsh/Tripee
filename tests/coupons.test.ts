import { describe, expect, it } from "vitest";
import { reviewBasket } from "@/lib/checkout";
import { DEFAULT_SNAPSHOT } from "@/lib/catalogDefaults";
import { couponDiscount, type CouponTerms } from "@/lib/coupons";
import { DEFAULT_CAKE } from "@/lib/schema";

const terms = (t: Partial<CouponTerms>): CouponTerms => ({
  code: "TEST", kind: "percent", value: 10, minOrderPaise: 0, maxDiscountPaise: null, ...t,
});
const basket = [{ config: { ...DEFAULT_CAKE, pincode: "500081" }, qty: 1 }];

describe("coupons", () => {
  it("takes percent and flat off the cakes, capped and never below zero", () => {
    expect(couponDiscount(terms({}), 100_000)).toBe(10_000);
    expect(couponDiscount(terms({ maxDiscountPaise: 5_000 }), 100_000)).toBe(5_000);
    expect(couponDiscount(terms({ kind: "flat", value: 20_000 }), 100_000)).toBe(20_000);
    expect(couponDiscount(terms({ kind: "flat", value: 500_000 }), 100_000)).toBe(100_000);
  });

  it("charges GST on the discounted subtotal", () => {
    const plain = reviewBasket(basket, DEFAULT_SNAPSHOT);
    const off = reviewBasket(basket, DEFAULT_SNAPSHOT, undefined, { coupon: terms({}) });
    if (!plain.ok || !off.ok) throw new Error("review failed");
    expect(off.discountPaise).toBe(Math.floor(plain.productSubtotalPaise / 10));
    expect(off.subtotalPaise).toBe(plain.subtotalPaise - off.discountPaise);
    expect(off.totalPaise).toBe(off.subtotalPaise + Math.round(off.subtotalPaise * DEFAULT_SNAPSHOT.settings.gstRate));
    expect(off.couponCode).toBe("TEST");
  });

  it("refuses a basket under the coupon's minimum", () => {
    const r = reviewBasket(basket, DEFAULT_SNAPSHOT, undefined, { coupon: terms({ minOrderPaise: 10_000_000 }) });
    expect(!r.ok && r.problem.code).toBe("coupon_invalid");
  });
});
