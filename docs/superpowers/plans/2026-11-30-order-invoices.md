# Order Invoices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every confirmed order gets a numbered GST tax invoice PDF, downloadable by the customer/admin and attached to the confirmation email.

**Architecture:** A per-FY counter row allocates gap-free numbers inside the confirming transaction. A pure `buildInvoice` turns a frozen order into an `InvoiceDoc`; `renderInvoicePdf` draws it with pdf-lib; `loadInvoicePdf` is the one server entry point used by the download route and by `sendEmail` at send time.

**Tech Stack:** Next.js 16 route handlers, Prisma 7 / Postgres, pdf-lib, Resend, vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-order-invoices-design.md`

## Global Constraints

- Work only in `/Users/tathagatharsh/Desktop/Tripee-invoices.nosync` (branch `feat/order-invoices`).
- `DATABASE_URL` in `.env` is **production**. Never run `prisma migrate dev`, `db push`, or any write against it. Generate migration SQL offline with `prisma migrate diff`. Integration tests use `ASSIGNMENT_TEST_DATABASE_URL` (scratch Docker Postgres) only.
- Seller: `MakeYourCakes (Bhuvi Enterprises)` — use `LEGAL_NAME` from `lib/brand.ts`; GSTIN `36FZTPP6443R1Z0`; state `Telangana (36)`.
- Number format `INV/<fy>/<00001>`, FY 1 Apr–31 Mar in IST, fy = last two digits of start year + end year (`"2627"`). Filename `INV-2627-00001.pdf`.
- HSN `1905` for cakes, SAC `9965` for delivery. CGST = `floor(gst/2)`, SGST = rest.
- Money in the PDF as `Rs. 1,234.50` (Indian grouping). All internal amounts are integer paise.
- Server-only modules start with `import "server-only";` (tests use `vi.mock('server-only', () => ({}))`).
- Migration: `prisma/migrations/9s_order_invoices/migration.sql`.

## Review Focus

1. Pickup order confirmed later by staff → numbered at that moment, not at placement (Task 1 integration test).
2. Odd-paise multi-cake totals → line totals sum to `totalPaise` exactly (Task 2 `reconciles odd paise across three lines`).
3. Guest cookie holding a *different* ref → invoice route 404s and reads nothing (Task 4 test).
4. Email retried after a lost response → byte-identical PDF (Task 3 `renders deterministically`).
5. Names/addresses with non-Latin script, emoji or `₹` → PDF renders with replaced glyphs instead of throwing (Task 3 `survives unsupported glyphs`).

---

### Task 1: Invoice numbering

**Files:**
- Modify: `prisma/schema.prisma` (Order: 2 fields; new `InvoiceCounter`)
- Create: `prisma/migrations/9s_order_invoices/migration.sql`, `lib/invoiceNumber.ts`
- Modify: `lib/placeOrder.ts` (~467), `lib/orderTransition.ts` (~132), `lib/customRequests.ts` (~396)
- Test: `tests/invoiceNumber.test.ts`, `tests/invoice.integration.test.ts`

**Interfaces — Produces:**
- `financialYear(at: Date): string`
- `formatInvoiceNo(fy: string, serial: number): string`
- `invoiceFilename(invoiceNo: string): string`
- `issueInvoice(tx: Prisma.TransactionClient, orderId: string, now?: Date): Promise<string>`
- `Order.invoiceNo String? @unique`, `Order.invoicedAt DateTime?`, `model InvoiceCounter { fy String @id  last Int }`

- [ ] **Step 1: Failing unit tests** (`tests/invoiceNumber.test.ts`):

```ts
expect(financialYear(new Date("2027-03-31T18:29:59Z"))).toBe("2627"); // 31 Mar 23:59:59 IST
expect(financialYear(new Date("2027-03-31T18:30:00Z"))).toBe("2728"); // 1 Apr 00:00 IST
expect(financialYear(new Date("2026-04-01T00:00:00Z"))).toBe("2627");
expect(financialYear(new Date("2099-06-01T00:00:00Z"))).toBe("9900");
expect(formatInvoiceNo("2627", 8)).toBe("INV/2627/00008");
expect(formatInvoiceNo("2627", 123456)).toBe("INV/2627/123456");
expect(invoiceFilename("INV/2627/00008")).toBe("INV-2627-00008.pdf");
```

- [ ] **Step 2:** `npx vitest run tests/invoiceNumber.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement the pure functions (shift the instant +5:30, read UTC month/year).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Add schema fields/model. Generate SQL offline:
  `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script --shadow-database-url "$ASSIGNMENT_TEST_DATABASE_URL"` into the migration file. Expected content only: two `ADD COLUMN`s on `"Order"`, `CREATE UNIQUE INDEX "Order_invoiceNo_key"`, `CREATE TABLE "InvoiceCounter"`. No `DROP`. Then `npx prisma generate`.
- [ ] **Step 6: Failing integration tests** (`tests/invoice.integration.test.ts`, setup copied from `tests/customRequests.integration.test.ts`: pin `DATABASE_URL` to `ASSIGNMENT_TEST_DATABASE_URL`, skip when unset):
  - `issues consecutive numbers` — two orders, same `now` → serials n and n+1 in `financialYear(now)`.
  - `is idempotent` — twice for one order → same number; counter `last` advanced once.
  - `sets invoicedAt` — equals the passed `now`.
  - `numbers a pickup order when staff confirm it` — draft pickup order moved to `confirmed` via `lib/orderTransition` has `invoiceNo`.
- [ ] **Step 7:** `npx prisma migrate deploy` against the scratch DB, then `npx vitest run --project integration tests/invoice.integration.test.ts` → FAIL.
- [ ] **Step 8:** Implement `issueInvoice`: return existing `invoiceNo` if set; else `tx.invoiceCounter.upsert({ where:{fy}, create:{fy,last:1}, update:{last:{increment:1}} })` then `tx.order.update({ invoiceNo, invoicedAt: now })`.
- [ ] **Step 9:** Call `await issueInvoice(tx, order.id)` right before `queueOrderConfirmationEmail` in `placeOrder.ts` (inside the existing `delivery` condition) and `orderTransition.ts` (`to === "confirmed"`), and after the `orderEvent.create` in the `customRequests.ts` paid-order transaction.
- [ ] **Step 10:** Integration test → PASS; `npm run typecheck` → clean; `npx vitest run --project unit` → PASS.
- [ ] **Step 11: Commit** `feat: allocate gap-free invoice numbers on confirmation`

### Task 2: Invoice document (pure)

**Files:** Create `lib/invoice.ts`; Test `tests/invoice.test.ts`

**Interfaces:**
- Consumes: `invoiceNo`, `invoicedAt` (Task 1).
- Produces:

```ts
export const SELLER_GSTIN = "36FZTPP6443R1Z0";
export interface InvoiceOrder {
  ref: string; invoiceNo: string; invoicedAt: Date;
  customerName: string | null; customerPhone: string | null; fulfillmentMethod: "delivery" | "pickup";
  addressLine1: string | null; addressLine2: string | null; landmark: string | null;
  city: string | null; state: string | null; pincode: string | null;
  totalPaise: number; productSubtotalPaise: number; deliveryFeePaise: number;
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
export function buildInvoice(order: InvoiceOrder, bakery: { address: string; fssaiLicence: string }, currentGstRate: number): InvoiceDoc;
export function amountInWords(paise: number): string;
export function formatRs(paise: number): string;
export const INVOICE_ORDER_SELECT; // Prisma select producing InvoiceOrder (used by Task 3)
```

- [ ] **Step 1: Failing tests:**
  - `amountInWords`: `0 → "Rupees Zero Only"`, `100 → "Rupees One Only"`, `9950 → "Rupees Ninety Nine and Fifty Paise Only"`, `10000000 → "Rupees One Lakh Only"`, `123456700 → "Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven Only"`, `1000000000 → "Rupees One Crore Only"`.
  - `formatRs(12345650) === "Rs. 1,23,456.50"`, `formatRs(100) === "Rs. 1.00"`.
  - `single cake + delivery at 5%`: cake subtotal 79900, delivery 15000, `gstRate 0.05`, total 99645 → lines `[{hsn "1905", taxable 79900, tax 3995, total 83895}, {description "Delivery charges", hsn "9965", taxable 15000, tax 750, total 15750}]`, cgst 2372, sgst 2373, totalPaise 99645, ratePercent 5.
  - `reconciles odd paise across three lines`: cakes 33333/33333/33334, no delivery, gst 5000, total 105000 → Σ `line.totalPaise` = 105000, Σ `taxPaise` = 5000.
  - `uses the order's frozen rate`: breakdown `gstRate 0.18` → ratePercent 18 with `currentGstRate` 0.05.
  - `custom order backs out GST`: breakdown `{custom:{quotePaise:105000, deliveryFeePaise:15000}}`, total 105000, `currentGstRate` 0.05 → taxablePaise 100000, cgst+sgst 5000, two lines summing to 105000.
  - `pickup buyer`: `buyer.lines` equals `["Pickup from bakery"]`.
  - `legacy order without cakes`: `cakes: []`, `cakeName "Truffle"` → one cake line "Truffle".
  - `invoiceDate is IST`: invoicedAt `2026-07-21T19:00:00Z` → `"22/07/2026"`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Choices the tests leave open: cake taxable = that cake's `priceBreakdown.subtotal`; the last cake line absorbs any difference from `productSubtotalPaise`. Per-line tax `round(taxable_i × rate)`, last line gets `gst − Σ others`. Back-out split is proportional to cake (`quotePaise − deliveryFeePaise`) and delivery; last line absorbs rounding. Description = cake name + ` · ` + variant label when present.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat: build GST invoice document from a frozen order`

### Task 3: PDF rendering and loading

**Files:** `npm install pdf-lib@1.17.1`; Create `lib/invoicePdf.ts`, `lib/invoiceLoad.ts`; Test `tests/invoicePdf.test.ts`, `tests/invoice.integration.test.ts`

**Interfaces:**
- Consumes: Task 2 exports; `invoiceFilename` (Task 1); `getCatalogSnapshot` (`lib/catalogData`).
- Produces:
  - `renderInvoicePdf(doc: InvoiceDoc): Promise<Uint8Array>` — pure, unit-testable.
  - `type InvoiceReader = { userId: string } | { guestRefs: string[] } | "admin" | "system"`
  - `loadInvoicePdf(where: { id: string } | { ref: string }, reader: InvoiceReader): Promise<{ filename: string; bytes: Uint8Array } | null>` — `server-only`. Builds a Prisma `where` like `getOrder` (`app/orders/data.ts:199`): `userId` filter, or `ref in guestRefs`, or unrestricted for `"admin"`/`"system"`; always `invoiceNo: { not: null }`. Returns null when nothing matches.

- [ ] **Step 1: Failing tests** (`tests/invoicePdf.test.ts`):
  - `renders a PDF`: bytes start with `%PDF-`; `PDFDocument.load` → 1 page, `getTitle() === "INV/2627/00008"`.
  - `renders deterministically`: two renders byte-identical (fixed creation/mod dates from the invoice date, fixed producer/creator).
  - `survives unsupported glyphs`: buyer name `"సాయి 🎂 ₹"` does not throw.
  - `paginates`: 40 lines → ≥ 2 pages.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with Helvetica/Helvetica-Bold, A4, 50pt margins, layout per spec §3 and `~/Downloads/INV-2627-00008.pdf`. Replace characters outside WinAnsi with `?` before drawing. Wrap descriptions with `widthOfTextAtSize`. New page when y < 120.
- [ ] **Step 4:** Run → PASS. Write a sample to the scratchpad and Read it; compare with the reference.
- [ ] **Step 5:** Implement `loadInvoicePdf`. Add integration test `loadInvoicePdf honours the reader`: invoiced order → PDF for `"system"` and its owner's `{userId}`; null for another `{userId}`, for `{guestRefs:["MC-OTHER"]}`, and for an uninvoiced order.
- [ ] **Step 6:** Run unit + that integration file → PASS.
- [ ] **Step 7: Commit** `feat: render invoice PDFs with pdf-lib`

### Task 4: Download route and buttons

**Files:** Create `app/orders/[ref]/invoice/route.ts`; Modify `app/orders/[ref]/page.tsx` (actions sheet, ~286), `app/admin/orders/[ref]/page.tsx` (`PageHeader`, ~143); Test `tests/invoiceRoute.test.ts`

**Interfaces:**
- Consumes: `loadInvoicePdf`, `InvoiceReader` (Task 3); `readGuestOrderRefs` (`lib/guestOrders`); `getViewer` (`lib/auth`); `allows` (`lib/roles`).
- Produces: `GET(req: Request, ctx: { params: Promise<{ ref: string }> }): Promise<Response>`

- [ ] **Step 1: Failing tests** (mock `lib/guestOrders`, `lib/auth`, `lib/invoiceLoad`; loader returns `{ filename: "INV-2627-00008.pdf", bytes }`):
  - guest cookie contains the ref → loader called with `({ ref }, { guestRefs })`; 200, `content-type: application/pdf`, `content-disposition: attachment; filename="INV-2627-00008.pdf"`, `cache-control: private, no-store`.
  - guest cookie holds a different ref and no viewer → 404, loader not called.
  - signed-in CUSTOMER → loader reader `{ userId: profile.id }`.
  - ADMIN viewer → reader `"admin"`.
  - loader returns null → 404.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement: guest refs first; else `getViewer()`; none → 404 (a file URL, not a sign-in redirect); `allows(profile.role, "ADMIN")` → `"admin"`. `export const dynamic = "force-dynamic"`.
- [ ] **Step 4:** Add "Download invoice" `<a href={`/orders/${ref}/invoice`} download>` on the customer page (`sBtn` style, next to `OrderSheetButton`) and in the admin header (`aBtn("secondary","md")`), each only when `order.invoiceNo`.
- [ ] **Step 5:** Tests → PASS; `npm run typecheck && npm run lint` → clean.
- [ ] **Step 6: Commit** `feat: download invoice from order pages`

### Task 5: Attach invoice to confirmation email

**Files:** Modify `lib/orderEmail.ts`, `lib/email.ts`; Test `tests/email.test.ts`, `tests/orderEmail.test.ts`

**Interfaces:**
- Consumes: `loadInvoicePdf({ id }, "system")` (Task 3).
- Produces: outbox payload `{ subject, text, html, invoiceOrderId?: string }`; `ConfirmationFacts.invoiceNo?: string | null`.

- [ ] **Step 1: Failing tests:**
  - `email.test.ts` `attaches the invoice when the payload names one`: mock `../lib/invoiceLoad` → `{ filename: "INV-2627-00008.pdf", bytes: Uint8Array.of(37,80,68,70) }`; payload `invoiceOrderId: "o1"` → body has `attachments: [{ filename: "INV-2627-00008.pdf", content: "JVBERg==" }]` and no `invoiceOrderId` key.
  - `email.test.ts` `fails the send when the invoice cannot be loaded`: loader → null → rejects `email_invoice_missing`.
  - Existing `posts one Resend email…` test passes unchanged (no `attachments` key).
  - `orderEmail.test.ts`: with `invoiceNo: "INV/2627/00008"` text contains `"Your invoice INV/2627/00008 is attached."`; without it, it does not.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement: `queueOrderConfirmationEmail` selects `invoiceNo`, passes it to the renderer, sets `invoiceOrderId: orderId` when present. `sendEmail` adds `attachments` with `Buffer.from(bytes).toString("base64")`.
- [ ] **Step 4:** `npx vitest run --project unit` → PASS.
- [ ] **Step 5: Commit** `feat: attach the invoice PDF to the confirmation email`

### Task 6: Verify end to end

- [ ] `npm run typecheck && npm run lint && npx vitest run --project unit` → clean.
- [ ] `npx vitest run --project integration` against the scratch DB → pass (pre-existing failures noted, not fixed).
- [ ] `npm run build` with `DATABASE_URL` pointed at the scratch DB → success.
- [ ] Render a realistic sample to the scratchpad, Read it, compare with the reference.
- [ ] `graphify update .`
- [ ] Report rollout: user runs `prisma migrate deploy` for `9s_order_invoices` on prod (port 5432) **before** deploying; confirm Admin → Pricing GST = 5 %.
