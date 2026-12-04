import { describe, expect, it } from "vitest";
import { checkoutCustomer, checkoutState, istWindows, refundState } from "@/lib/paymentStates";

const now = new Date("2026-12-04T06:30:00Z"); // 12:00 IST, Fri 4 Dec
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("checkoutState", () => {
  it("puts a fresh unpaid checkout in waiting, with nothing to do", () => {
    const s = checkoutState({ status: "pending", lastError: null, createdAt: ago(2) }, now);
    expect(s.group).toBe("waiting");
    expect(s.explain).toMatch(/Nothing to do/);
  });

  it("calls a checkout older than 3 days unpaid even before the pinger marks it abandoned", () => {
    expect(checkoutState({ status: "pending", lastError: "timeout", createdAt: ago(73) }, now).group).toBe("unpaid");
    expect(checkoutState({ status: "abandoned", lastError: null, createdAt: ago(80) }, now).group).toBe("unpaid");
  });

  it("flags a paid checkout with no order, and a failed check, for the owner", () => {
    expect(checkoutState({ status: "refund_required", lastError: "x", createdAt: ago(100) }, now)).toMatchObject({ group: "attention", tone: "bad" });
    expect(checkoutState({ status: "pending", lastError: "timeout", createdAt: ago(1) }, now)).toMatchObject({ group: "attention", tone: "warn" });
  });

  it("never hides a status it does not know", () => {
    expect(checkoutState({ status: "weird", lastError: null, createdAt: ago(1) }, now).group).toBe("attention");
  });

  it("drops completed checkouts", () => {
    expect(checkoutState({ status: "completed", lastError: null, createdAt: ago(1) }, now).group).toBe("done");
  });
});

describe("refundState", () => {
  it("sorts refunds by what they ask of the owner", () => {
    expect(refundState({ status: "processed", lastError: null }).group).toBe("done");
    expect(refundState({ status: "failed", lastError: null })).toMatchObject({ group: "attention", tone: "bad" });
    expect(refundState({ status: "pending", lastError: "502" })).toMatchObject({ group: "attention", tone: "warn" });
    expect(refundState({ status: "pending", lastError: null }).group).toBe("waiting");
  });
});

describe("checkoutCustomer", () => {
  it("reads the saved request and tolerates junk", () => {
    expect(checkoutCustomer({ customerName: " Priya ", customerPhone: "9876543210", quotedOrderTotalPaise: 125000 }))
      .toEqual({ name: "Priya", phone: "9876543210", quotedPaise: 125000 });
    expect(checkoutCustomer(null)).toEqual({ name: null, phone: null, quotedPaise: null });
    expect(checkoutCustomer({ customerName: "", quotedOrderTotalPaise: "12" })).toEqual({ name: null, phone: null, quotedPaise: null });
  });
});

describe("istWindows", () => {
  it("starts today, the week and the month at IST midnight", () => {
    const w = istWindows(now);
    expect(w.today.toISOString()).toBe("2026-12-03T18:30:00.000Z");
    expect(w.week.toISOString()).toBe("2026-11-27T18:30:00.000Z");
    expect(w.month.toISOString()).toBe("2026-11-30T18:30:00.000Z");
  });

  it("uses the IST date just after midnight IST, not the UTC one", () => {
    const w = istWindows(new Date("2026-11-30T19:00:00Z")); // 00:30 IST, 1 Dec
    expect(w.today.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(w.month.toISOString()).toBe("2026-11-30T18:30:00.000Z");
  });
});
