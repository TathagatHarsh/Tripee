import "server-only";
import type { Prisma } from "@prisma/client";
import { getCatalogSnapshot } from "./catalogData";
import { db } from "./db";
import { buildInvoice, INVOICE_ORDER_SELECT } from "./invoice";
import { invoiceFilename } from "./invoiceNumber";
import { renderInvoicePdf } from "./invoicePdf";

/**
 * Who is asking for an invoice. The filter goes into the query, as in
 * app/orders/data.ts `getOrder`: an order the reader may not see is simply not
 * found, and nothing of it is read. "system" is the email sender, a trusted caller.
 */
export type InvoiceReader = { userId: string } | { guestRefs: string[] } | "admin" | "system";

export async function loadInvoicePdf(
  where: { id: string } | { ref: string },
  reader: InvoiceReader,
): Promise<{ filename: string; bytes: Uint8Array } | null> {
  const scope: Prisma.OrderWhereInput =
    reader === "admin" || reader === "system" ? {}
    : "userId" in reader ? { userId: reader.userId }
    : { ref: { in: reader.guestRefs }, userId: null }; // the cookie vouches for guest orders only

  const [order, catalog] = await Promise.all([
    db.order.findFirst({ where: { AND: [where, scope, { invoiceNo: { not: null } }] }, select: INVOICE_ORDER_SELECT }),
    getCatalogSnapshot(),
  ]);
  if (!order?.invoiceNo || !order.invoicedAt) return null;

  const doc = buildInvoice({ ...order, invoiceNo: order.invoiceNo, invoicedAt: order.invoicedAt }, catalog.bakery, catalog.settings.gstRate);
  return { filename: invoiceFilename(order.invoiceNo), bytes: await renderInvoicePdf(doc) };
}
