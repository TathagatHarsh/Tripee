import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { rememberGuestOrders } from "@/lib/guestOrders";

/**
 * "View your order" on a paid quote. A custom order has no account, and only the browser that paid holds
 * its guest cookie; the quote link's token (24 random bytes) is the same secret, so it grants the order too.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const r = await db.customRequest.findUnique({ where: { token }, select: { status: true, order: { select: { ref: true } } } });
  if (r?.status !== "paid" || !r.order) redirect(`/c/${encodeURIComponent(token)}`);
  await rememberGuestOrders([r.order.ref]);
  redirect(`/orders/${encodeURIComponent(r.order.ref)}`);
}
