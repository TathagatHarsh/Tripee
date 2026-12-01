import "server-only";
import type { Prisma } from "@prisma/client";
import { loadInvoicePdf } from "./invoiceLoad";

/** Replies to automated order email go to the inbox a person reads. */
const REPLY_TO = "hello@makeyourcakes.com";

/**
 * Deliver one email outbox row through Resend. Throws on any failure so the
 * outbox records it and retries; the row id is Resend's idempotency key, so a
 * retry after a lost response cannot send the email twice.
 */
export async function sendEmail(
  row: { id: string; destination: string | null; payload: Prisma.JsonValue },
  { finalAttempt = false }: { finalAttempt?: boolean } = {},
): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) throw new Error("email_provider_unconfigured");
  if (!row.destination) throw new Error("email_destination_missing");
  const payload = row.payload as { subject: string; text: string; html: string; invoiceOrderId?: string };
  const { subject, invoiceOrderId } = payload;
  let { text, html } = payload;

  // Rendered now rather than stored in the row: the order is frozen, so every attempt attaches the same bytes.
  let attachments: { filename: string; content: string }[] | undefined;
  if (invoiceOrderId) {
    try {
      const invoice = await loadInvoicePdf({ id: invoiceOrderId }, "system");
      if (!invoice) throw new Error("email_invoice_missing");
      attachments = [{ filename: invoice.filename, content: Buffer.from(invoice.bytes).toString("base64") }];
    } catch (error) {
      // Earlier attempts fail and retry; the last one sends the confirmation without the PDF rather than not at all.
      // No earlier attempt reached Resend, so the idempotency key has not seen another body.
      if (!finalAttempt) throw error;
      const onRequest = (s: string) => s.replace(/is attached\./g, "is available on request: just reply to this email.");
      text = onRequest(text);
      html = onRequest(html);
    }
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
      "idempotency-key": row.id,
    },
    body: JSON.stringify({ from, to: [row.destination], reply_to: REPLY_TO, subject, text, html, ...(attachments ? { attachments } : {}) }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`email_provider_${response.status}`);
}
