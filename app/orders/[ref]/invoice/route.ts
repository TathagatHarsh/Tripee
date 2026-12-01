import { getViewer } from "@/lib/auth";
import { readGuestOrderRefs } from "@/lib/guestOrders";
import { loadInvoicePdf, type InvoiceReader } from "@/lib/invoiceLoad";
import { allows } from "@/lib/roles";

/**
 * The order's GST invoice as a PDF download.
 *
 * The same two doors as the order page beside it (see its header): the guest
 * cookie that names the ref, or a signed-in customer filtered to their own
 * orders; staff with ADMIN may read any. Anything else is a 404 rather than a
 * sign-in redirect, because this is a file URL, and whether an order exists is
 * not a stranger's business.
 */

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "private, no-store" } });

export async function GET(_req: Request, { params }: { params: Promise<{ ref: string }> }): Promise<Response> {
  const { ref } = await params;
  const guestRefs = await readGuestOrderRefs();

  /* The cookie opens guest orders only; an account order it also names (bought
     while signed in) still needs its owner's session, so a shared browser stops
     serving it once they sign out. */
  let invoice = guestRefs.includes(ref) ? await loadInvoicePdf({ ref }, { guestRefs }) : null;
  if (!invoice) {
    const viewer = await getViewer();
    if (!viewer) return notFound();
    const reader: InvoiceReader = allows(viewer.profile.role, "ADMIN") ? "admin" : { userId: viewer.profile.id };
    invoice = await loadInvoicePdf({ ref }, reader);
  }
  if (!invoice) return notFound();

  return new Response(Buffer.from(invoice.bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${invoice.filename}"`,
      "cache-control": "private, no-store",
    },
  });
}
