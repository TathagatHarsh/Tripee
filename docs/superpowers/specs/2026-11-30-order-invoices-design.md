# Order invoices — design

**Date:** 2026-11-30 · **Branch:** `feat/order-invoices` · **Reference:** Fresheria `INV/2627/00008` tax invoice

## Goal

Every confirmed order gets a GST tax invoice. The customer can download it from
their order page and receives it attached to the confirmation email. Admins can
download it from the admin order page.

## Facts this design rests on

- Seller: **Bhuvi Enterprises** (trading as MakeYourCakes), GSTIN **36FZTPP6443R1Z0**,
  State Telangana (code 36). FSSAI and address come from the bakery letterhead
  (`catalog.bakery`, `DEFAULT_BAKERY`).
- GST is **added on top** at checkout at `PricingSettings.gstBasisPoints`
  (Admin → Catalog → Pricing). Each order freezes the rate and amount it was
  charged in `priceBreakdown.gstRate` / `priceBreakdown.gst`, and
  `totalPaise = productSubtotalPaise + deliveryFeePaise + GST`. The intended
  rate is 5 %; the invoice prints whatever the order was actually charged.
- Custom-cake orders (`lib/customRequests.ts`) store `priceBreakdown.custom` with
  no GST field; their quote is the full amount paid.
- All deliveries are inside Telangana → always CGST + SGST, never IGST.

## 1. Numbering

Schema (one additive migration, `9s_order_invoices`):

```prisma
model Order {
  invoiceNo  String?   @unique   // "INV/2627/00001"
  invoicedAt DateTime?
}
model InvoiceCounter {
  fy   String @id                 // "2627" = FY 2026-27
  last Int
}
```

- Format `INV/<fy>/<5-digit serial>`, FY runs 1 April – 31 March **IST**.
  Download filename replaces `/` with `-`: `INV-2627-00001.pdf`.
- `issueInvoice(tx, orderId)` in `lib/invoice.ts`:
  - returns the existing number if the order already has one (idempotent);
  - otherwise `upsert`s the FY counter with `last: { increment: 1 }` and writes
    `invoiceNo` + `invoicedAt` on the order — inside the caller's transaction.
    The counter row lock serialises concurrent confirmations; a rolled-back
    transaction releases its number, so the series has no gaps.
- Called at every point an order becomes confirmed:
  1. `lib/placeOrder.ts` — delivery orders are created `confirmed` (paid);
  2. `lib/orderTransition.ts` — `to === "confirmed"` (pickup orders);
  3. `lib/customRequests.ts` — paid custom-cake order creation.
  It runs **before** the confirmation email is queued in the same transaction.
- No backfill: orders confirmed before this ships have no invoice and show no button.

## 2. Invoice content — `lib/invoice.ts`

`buildInvoice(order, bakery, currentGstRate) → InvoiceDoc` is pure; it holds
seller, buyer, meta (number, date, order ref, payment id), lines and totals in paise.

- **Seller block:** `MakeYourCakes (Bhuvi Enterprises)`, bakery address, GSTIN,
  FSSAI (omitted if empty), `State: Telangana (36)`.
- **Bill To:** customer name, address lines + city/state/pincode, or
  `Pickup from bakery` for pickup orders; phone.
- **Meta:** Invoice No, Invoice Date (`invoicedAt`, IST, dd/mm/yyyy), Order ID (`ref`),
  Payment (Razorpay payment id when present).
- **Lines** (Description · HSN/SAC · Qty · Rate · Taxable · Tax · Total):
  - one per `OrderCake`: name + variant label, HSN `1905`, qty 1, taxable =
    that cake's pre-GST subtotal (`priceBreakdown.subtotal`);
  - orders with no `OrderCake` rows (legacy/custom): one line from `cakeName`,
    taxable = `productSubtotalPaise`;
  - delivery line when `deliveryFeePaise > 0`: "Delivery charges", SAC `9965`.
- **Tax maths:**
  - Normal order: taxable total = `productSubtotalPaise + deliveryFeePaise`;
    GST total = `totalPaise − taxable total` (authoritative, matches
    `lib/checkoutValidate.ts`); rate = `priceBreakdown.gstRate`.
  - Custom order (no `gstRate` in the breakdown): the paid amount is GST-inclusive
    at the current settings rate; taxable = `round(total / (1 + rate))`, split
    across cake and delivery lines in proportion.
  - Per-line tax = `round(taxable_i × rate)`; the last line absorbs rounding so
    line taxes sum exactly to the GST total.
  - CGST = `floor(GST / 2)`, SGST = `GST − CGST`.
  - **Invariant (tested):** Σ line totals = taxable + CGST + SGST = `order.totalPaise`.
- **Amount in words:** Indian system (thousand, lakh, crore), "Rupees … and … Paise Only".
- **Footer:** "This is a computer-generated invoice and does not require a physical signature."

## 3. PDF — `lib/invoicePdf.ts`

- `renderInvoicePdf(doc: InvoiceDoc): Promise<Uint8Array>` using **pdf-lib**
  (new dependency; pure JS, standard Helvetica fonts, no filesystem or Chrome).
- A4, layout follows the reference: title "TAX INVOICE", seller block, rule,
  meta left / Bill To right, items table, totals block right-aligned, amount in
  words, footer. Long descriptions wrap within their column.
- Money printed as `Rs. 1,234.50` (Helvetica has no ₹ glyph).
- `loadInvoicePdf(orderId)` (server-only): reads the order + letterhead, builds and
  renders — the single entry point the route and the email share.

## 4. Download

- `app/orders/[ref]/invoice/route.ts` — `GET`, `force-dynamic`:
  - authorises exactly like the order page: guest cookie refs, else signed-in
    customer via `getOrder`'s owner filter; an admin session may read any order;
  - 404 when not found, not theirs, or not invoiced;
  - responds `application/pdf`, `Content-Disposition: attachment; filename="INV-2627-00001.pdf"`,
    `Cache-Control: private, no-store`.
- "Download invoice" link on `app/orders/[ref]/page.tsx` and
  `app/admin/orders/[ref]/page.tsx`, rendered only when `invoiceNo` is set.

## 5. Email

- `queueOrderConfirmationEmail` adds `invoiceOrderId` to the outbox payload when
  the order has an invoice number, and mentions the attached invoice in the body.
- `lib/email.ts` `sendEmail`: when the payload has `invoiceOrderId`, call
  `loadInvoicePdf` at send time and pass Resend
  `attachments: [{ filename, content: <base64> }]`. The PDF is not stored in the
  outbox row; the frozen order data makes every render identical, so retries are safe.
- Custom-cake orders have no customer email → download only (unchanged behaviour).

## Out of scope

Credit notes for cancelled/refunded orders (the invoice stands as issued), IGST,
backfilling past orders, B2B buyer GSTIN capture.

## Testing

- Unit (`tests/invoice.test.ts`): FY boundary in IST (31 Mar 23:59 vs 1 Apr 00:00),
  number formatting, tax split + rounding with the total invariant for normal,
  multi-cake, delivery, custom and odd-paise orders, amount in words
  (0, 1, 99.50, 1,00,000, 12,34,567).
- Unit: `renderInvoicePdf` returns bytes starting `%PDF` and containing the invoice number.
- Integration (`tests/invoice.integration.test.ts`, scratch DB): `issueInvoice` is
  idempotent; two orders get consecutive numbers.
- Route: someone else's ref → 404; uninvoiced order → 404; owner → PDF.
- `sendEmail` with `invoiceOrderId` sends an `attachments` entry (fetch mocked).

## Rollout

1. User runs `prisma migrate deploy` for `9s_order_invoices` on production
   (Supabase port 5432) **before** the code deploys — the code reads the new columns.
2. Merge + deploy. Confirm Admin → Pricing GST is 5 %.
