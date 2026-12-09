import type { Prisma } from "@prisma/client";
import { LEGAL_NAME } from "./brand";

/**
 * A GST tax invoice, built from an order as it was frozen at checkout.
 *
 * The tax is never recalculated from today's settings: an order says what
 * rate it charged (`priceBreakdown.gstRate`) and the GST is whatever the
 * customer paid on top of the taxable value. The one exception is a custom
 * cake, whose quote has no GST field; its price is GST-inclusive and the tax
 * is backed out at the current rate. Either way the lines add up to
 * `totalPaise` to the paisa.
 */

export const SELLER_GSTIN = "36FZTPP6443R1Z0";
const SELLER_STATE = "Telangana (36)";
const HSN_CAKE = "1905";
const SAC_DELIVERY = "9965";

export const INVOICE_ORDER_SELECT = {
  ref: true, invoiceNo: true, invoicedAt: true,
  customerName: true, customerPhone: true, fulfillmentMethod: true,
  addressLine1: true, addressLine2: true, landmark: true, city: true, state: true, pincode: true,
  totalPaise: true, productSubtotalPaise: true, deliveryFeePaise: true, discountPaise: true,
  priceBreakdown: true, razorpayPaymentId: true, cakeName: true,
  cakes: { orderBy: { position: "asc" }, select: { cakeName: true, variantLabel: true, priceBreakdown: true } },
} satisfies Prisma.OrderSelect;

export interface InvoiceOrder {
  ref: string; invoiceNo: string; invoicedAt: Date;
  customerName: string | null; customerPhone: string | null; fulfillmentMethod: "delivery" | "pickup";
  addressLine1: string | null; addressLine2: string | null; landmark: string | null;
  city: string | null; state: string | null; pincode: string | null;
  totalPaise: number; productSubtotalPaise: number; deliveryFeePaise: number; discountPaise?: number;
  priceBreakdown: unknown; razorpayPaymentId: string | null; cakeName: string | null;
  cakes: { cakeName: string | null; variantLabel: string | null; priceBreakdown: unknown }[];
}

export interface InvoiceLine { description: string; hsn: string; qty: number; taxablePaise: number; taxPaise: number; totalPaise: number }

export interface InvoiceDoc {
  seller: { name: string; addressLines: string[]; gstin: string; fssai: string | null; state: string };
  buyer: { name: string; lines: string[]; phone: string | null };
  invoiceNo: string; invoiceDate: string; orderRef: string; paymentId: string | null;
  ratePercent: number;
  lines: InvoiceLine[];
  taxablePaise: number; cgstPaise: number; sgstPaise: number; totalPaise: number;
  amountInWords: string;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const field = (o: unknown, k: string): unknown => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined);

/**
 * Shares `total` paise across `weights` so the parts sum exactly, by largest
 * remainder: each part is its exact share rounded down, and the paise left over
 * go one each to the parts that lost the most. No part is more than a paisa off
 * its exact share, and none goes negative.
 */
function apportion(total: number, weights: number[]): number[] {
  const whole = weights.reduce((a, b) => a + b, 0);
  if (!whole) return weights.map((_, i) => (i === weights.length - 1 ? total : 0));
  const exact = weights.map((w) => (total * w) / whole);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const byRemainder = exact.map((e, i) => [e - parts[i], i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k = (k + 1) % parts.length, left--) parts[byRemainder[k][1]]++;
  return parts;
}

export function buildInvoice(order: InvoiceOrder, bakery: { address: string; fssaiLicence: string }, currentGstRate: number): InvoiceDoc {
  // A custom quote is GST-inclusive and freezes its rate under `custom`; a shop order adds GST on top
  // and freezes it at the top level. Today's rate is the fallback for orders written before either froze it.
  const custom = field(order.priceBreakdown, "custom");
  const inclusive = custom !== undefined;
  const rate = num(field(inclusive ? custom : order.priceBreakdown, "gstRate")) ?? currentGstRate;

  // [description, hsn, weight] — taxable values are fixed below.
  const items: [string, string, number][] = order.cakes.length
    ? order.cakes.map((c) => [
        [c.cakeName ?? "Cake", c.variantLabel].filter(Boolean).join(" · "),
        HSN_CAKE,
        num(field(c.priceBreakdown, "subtotal")) ?? 0,
      ])
    : [[order.cakeName ?? "Cake", HSN_CAKE, order.productSubtotalPaise]];

  let taxables: number[];
  if (!inclusive) {
    // Cake lines take their own subtotals; the last cake absorbs any drift from the order's.
    let cakes = items.map((i) => i[2]);
    cakes[cakes.length - 1] += order.productSubtotalPaise - cakes.reduce((a, b) => a + b, 0);
    // A coupon lowers the taxable value of the cakes, spread across them by price.
    if (order.discountPaise) cakes = apportion(order.productSubtotalPaise - order.discountPaise, cakes);
    taxables = order.deliveryFeePaise > 0 ? [...cakes, order.deliveryFeePaise] : cakes;
  } else {
    // GST-inclusive (custom quote): back the tax out, split cake/delivery in proportion.
    const taxable = Math.round(order.totalPaise / (1 + rate));
    const weights = [...items.map((i) => i[2]), ...(order.deliveryFeePaise > 0 ? [order.deliveryFeePaise] : [])];
    taxables = apportion(taxable, weights);
  }
  if (order.deliveryFeePaise > 0) items.push(["Delivery charges", SAC_DELIVERY, order.deliveryFeePaise]);

  const taxablePaise = taxables.reduce((a, b) => a + b, 0);
  const gst = order.totalPaise - taxablePaise;
  const taxes = apportion(gst, taxables);

  const lines = items.map(([description, hsn], i) => ({
    description, hsn, qty: 1, taxablePaise: taxables[i], taxPaise: taxes[i], totalPaise: taxables[i] + taxes[i],
  }));
  const cgstPaise = Math.floor(gst / 2);

  const pickup = order.fulfillmentMethod === "pickup";
  const street = [order.addressLine1, order.addressLine2].filter(Boolean).join(", ");
  const place = [[order.city, order.state].filter(Boolean).join(", "), order.pincode].filter(Boolean).join(" - ");

  return {
    seller: {
      name: `MakeYourCakes (${LEGAL_NAME})`,
      addressLines: wrapAddress(bakery.address),
      gstin: SELLER_GSTIN,
      fssai: bakery.fssaiLicence.trim() || null,
      state: SELLER_STATE,
    },
    buyer: {
      name: order.customerName?.trim() || "Customer",
      lines: pickup ? ["Pickup from bakery"] : [street, order.landmark ? `Landmark: ${order.landmark}` : "", place].filter(Boolean),
      phone: order.customerPhone,
    },
    invoiceNo: order.invoiceNo,
    invoiceDate: new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).format(order.invoicedAt),
    orderRef: order.ref,
    paymentId: order.razorpayPaymentId,
    ratePercent: Math.round(rate * 10000) / 100,
    lines,
    taxablePaise,
    cgstPaise,
    sgstPaise: gst - cgstPaise,
    totalPaise: order.totalPaise,
    amountInWords: amountInWords(order.totalPaise),
  };
}

function wrapAddress(address: string): string[] {
  const out: string[] = [];
  for (const part of address.split(/,\s*/)) {
    const last = out.length - 1;
    if (last >= 0 && out[last].length + part.length + 2 <= 60) out[last] += `, ${part}`;
    else out.push(part);
  }
  return out;
}

export function formatRs(paise: number): string {
  return `Rs. ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const ONES = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
}

function words(n: number): string {
  if (n < 100) return belowHundred(n);
  const parts: string[] = [];
  for (const [size, name] of [[1e7, "Crore"], [1e5, "Lakh"], [1e3, "Thousand"], [100, "Hundred"]] as const) {
    if (n >= size) {
      parts.push(`${words(Math.floor(n / size))} ${name}`);
      n %= size;
    }
  }
  if (n) parts.push(belowHundred(n));
  return parts.join(" ");
}

export function amountInWords(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return `Rupees ${words(rupees)}${rest ? ` and ${belowHundred(rest)} Paise` : ""} Only`;
}
