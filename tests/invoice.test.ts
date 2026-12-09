import { describe, expect, it } from "vitest";
import { amountInWords, buildInvoice, formatRs, type InvoiceOrder } from "../lib/invoice";

const bakery = { address: "Plot No 29, MLR Colony, Ahmedguda, Keesara Mandal, Medchal–Malkajgiri, Telangana 501301", fssaiLicence: "23624029001006" };

function order(over: Partial<InvoiceOrder> = {}): InvoiceOrder {
  return {
    ref: "MC-AB12", invoiceNo: "INV/2627/00008", invoicedAt: new Date("2026-07-21T19:00:00Z"),
    customerName: "Vidya Bhushan", customerPhone: "919822200000", fulfillmentMethod: "delivery",
    addressLine1: "1-5-1063/2", addressLine2: "Petbasheerabad", landmark: null,
    city: "Hyderabad", state: "Telangana", pincode: "500060",
    totalPaise: 99645, productSubtotalPaise: 79900, deliveryFeePaise: 15000,
    priceBreakdown: { subtotal: 94900, gstRate: 0.05, gst: 4745, total: 99645 },
    razorpayPaymentId: "pay_123", cakeName: "Chocolate Truffle",
    cakes: [{ cakeName: "Chocolate Truffle", variantLabel: "1 kg · Eggless", priceBreakdown: { subtotal: 79900 } }],
    ...over,
  };
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("amountInWords", () => {
  it("speaks Indian numbering", () => {
    expect(amountInWords(0)).toBe("Rupees Zero Only");
    expect(amountInWords(100)).toBe("Rupees One Only");
    expect(amountInWords(9950)).toBe("Rupees Ninety Nine and Fifty Paise Only");
    expect(amountInWords(10000000)).toBe("Rupees One Lakh Only");
    expect(amountInWords(123456700)).toBe("Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven Only");
    expect(amountInWords(1000000000)).toBe("Rupees One Crore Only");
  });
});

it("formats rupees with Indian grouping", () => {
  expect(formatRs(12345650)).toBe("Rs. 1,23,456.50");
  expect(formatRs(100)).toBe("Rs. 1.00");
});

describe("buildInvoice", () => {
  it("a coupon lowers the cakes' taxable value, not delivery", () => {
    // ₹799 cake, ₹100 coupon, ₹150 delivery, 5%: taxable 699 + 150, GST 42.45.
    const d = buildInvoice(order({ discountPaise: 10000, totalPaise: 89145 }), bakery, 0.05);
    expect(d.lines.map((l) => l.taxablePaise)).toEqual([69900, 15000]);
    expect(d).toMatchObject({ taxablePaise: 84900, totalPaise: 89145 });
    expect(d.cgstPaise + d.sgstPaise).toBe(4245);
  });

  it("single cake + delivery at 5%", () => {
    const d = buildInvoice(order(), bakery, 0.05);
    expect(d.lines).toEqual([
      { description: "Chocolate Truffle · 1 kg · Eggless", hsn: "1905", qty: 1, taxablePaise: 79900, taxPaise: 3995, totalPaise: 83895 },
      { description: "Delivery charges", hsn: "9965", qty: 1, taxablePaise: 15000, taxPaise: 750, totalPaise: 15750 },
    ]);
    expect(d).toMatchObject({ taxablePaise: 94900, cgstPaise: 2372, sgstPaise: 2373, totalPaise: 99645, ratePercent: 5 });
    expect(d.seller.gstin).toBe("36FZTPP6443R1Z0");
    expect(d.seller.fssai).toBe("23624029001006");
    expect(d.paymentId).toBe("pay_123");
    expect(d.buyer.lines).toEqual(["1-5-1063/2, Petbasheerabad", "Hyderabad, Telangana - 500060"]);
  });

  it("reconciles odd paise across three lines", () => {
    const d = buildInvoice(order({
      totalPaise: 105000, productSubtotalPaise: 100000, deliveryFeePaise: 0,
      priceBreakdown: { subtotal: 100000, gstRate: 0.05, gst: 5000, total: 105000 },
      cakes: [33333, 33333, 33334].map((s) => ({ cakeName: "Cake", variantLabel: null, priceBreakdown: { subtotal: s } })),
    }), bakery, 0.05);
    expect(d.lines).toHaveLength(3);
    expect(sum(d.lines.map((l) => l.totalPaise))).toBe(105000);
    expect(sum(d.lines.map((l) => l.taxPaise))).toBe(5000);
    expect(d.cgstPaise + d.sgstPaise).toBe(5000);
  });

  it("keeps the delivery line's tax exact when cake lines round", () => {
    const d = buildInvoice(order({
      totalPaise: 120750, productSubtotalPaise: 100000, deliveryFeePaise: 15000,
      priceBreakdown: { subtotal: 115000, gstRate: 0.05, gst: 5750, total: 120750 },
      cakes: [33333, 33333, 33334].map((s) => ({ cakeName: "Cake", variantLabel: null, priceBreakdown: { subtotal: s } })),
    }), bakery, 0.05);
    expect(d.lines[3]).toMatchObject({ description: "Delivery charges", taxPaise: 750 });
    expect(sum(d.lines.map((l) => l.taxPaise))).toBe(5750);
  });

  it("never gives a line negative tax or more than a paisa off its exact tax", () => {
    const d = buildInvoice(order({
      totalPaise: 10616, productSubtotalPaise: 10100, deliveryFeePaise: 10,
      priceBreakdown: { subtotal: 10110, gstRate: 0.05, gst: 506, total: 10616 },
      cakes: Array.from({ length: 10 }, () => ({ cakeName: "Cupcake", variantLabel: null, priceBreakdown: { subtotal: 1010 } })),
    }), bakery, 0.05);
    for (const l of d.lines) {
      expect(l.taxPaise).toBeGreaterThanOrEqual(0);
      expect(Math.abs(l.taxPaise - l.taxablePaise * 0.05)).toBeLessThanOrEqual(1);
    }
    expect(sum(d.lines.map((l) => l.taxPaise))).toBe(506);
  });

  it("uses the order's frozen rate", () => {
    const d = buildInvoice(order({
      totalPaise: 111982, priceBreakdown: { subtotal: 94900, gstRate: 0.18, gst: 17082, total: 111982 },
    }), bakery, 0.05);
    expect(d.ratePercent).toBe(18);
    expect(d.totalPaise).toBe(111982);
  });

  it("custom order backs out GST", () => {
    const d = buildInvoice(order({
      totalPaise: 105000, productSubtotalPaise: 90000, deliveryFeePaise: 15000, cakes: [], cakeName: "Custom cake · 1.5 kg · Chocolate",
      priceBreakdown: { custom: { quotePaise: 105000, deliveryFeePaise: 15000 } },
    }), bakery, 0.05);
    expect(d.taxablePaise).toBe(100000);
    expect(d.cgstPaise + d.sgstPaise).toBe(5000);
    expect(d.lines).toHaveLength(2);
    expect(d.lines[0].description).toBe("Custom cake · 1.5 kg · Chocolate");
    expect(sum(d.lines.map((l) => l.totalPaise))).toBe(105000);
    expect(d.ratePercent).toBe(5);
  });

  it("custom order uses the rate frozen with its quote, not today's", () => {
    const d = buildInvoice(order({
      totalPaise: 118000, productSubtotalPaise: 103000, deliveryFeePaise: 15000, cakes: [], cakeName: "Custom cake",
      priceBreakdown: { custom: { quotePaise: 118000, deliveryFeePaise: 15000, gstRate: 0.18 } },
    }), bakery, 0.05);
    expect(d.ratePercent).toBe(18);
    expect(d.taxablePaise).toBe(100000);
    expect(d.cgstPaise + d.sgstPaise).toBe(18000);
  });

  it("pickup buyer", () => {
    expect(buildInvoice(order({ fulfillmentMethod: "pickup" }), bakery, 0.05).buyer.lines).toEqual(["Pickup from bakery"]);
  });

  it("legacy order without cakes", () => {
    const d = buildInvoice(order({ cakes: [], cakeName: "Truffle" }), bakery, 0.05);
    expect(d.lines[0]).toMatchObject({ description: "Truffle", taxablePaise: 79900 });
  });

  it("invoiceDate is IST", () => {
    expect(buildInvoice(order(), bakery, 0.05).invoiceDate).toBe("22/07/2026");
  });
});
