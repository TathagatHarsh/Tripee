import type { Prisma } from "@prisma/client";

/**
 * GST invoice numbers: `INV/<fy>/<serial>`, one unbroken series per financial
 * year (1 April – 31 March, India time). "2627" is FY 2026-27.
 */

const IST_OFFSET_MS = 330 * 60_000;

export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const start = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  const yy = (y: number) => String(y % 100).padStart(2, "0");
  return yy(start) + yy(start + 1);
}

export function formatInvoiceNo(fy: string, serial: number): string {
  return `INV/${fy}/${String(serial).padStart(5, "0")}`;
}

export function invoiceFilename(invoiceNo: string): string {
  return `${invoiceNo.replaceAll("/", "-")}.pdf`;
}

/**
 * Give a confirmed order its invoice number, inside the transaction that
 * confirmed it. Idempotent. The counter row is locked by the increment, so
 * concurrent confirmations queue behind each other, and a transaction that
 * rolls back takes its number with it: the series has no gaps.
 */
export async function issueInvoice(tx: Prisma.TransactionClient, orderId: string, now = new Date()): Promise<string> {
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { invoiceNo: true } });
  if (order.invoiceNo) return order.invoiceNo;
  const fy = financialYear(now);
  const { last } = await tx.invoiceCounter.upsert({
    where: { fy },
    create: { fy, last: 1 },
    update: { last: { increment: 1 } },
  });
  const invoiceNo = formatInvoiceNo(fy, last);
  await tx.order.update({ where: { id: orderId }, data: { invoiceNo, invoicedAt: now } });
  return invoiceNo;
}
