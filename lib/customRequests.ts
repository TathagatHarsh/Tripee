import "server-only";
import { Prisma, type CustomRequest } from "@prisma/client";
import { after } from "next/server";
import { ASSIGNMENT_TX } from "./assignment";
import { refForAttempt, type PaymentProof } from "./checkout";
import { refundPayment } from "./checkoutPayment";
import { refundOperationStatus } from "./refunds";
import { ADMIN_REPLY_MINUTES, adminReplyBy, canMoveCustom, newCustomRef, newCustomToken, parseQuoteReply, QUOTE_MAX_PAISE, QUOTE_MIN_PAISE, quoteExpiresAt, REMIND_BEFORE_MINUTES, type NewCustomRequest } from "./customRules";
import { readDeliverySettings } from "./catalogData";
import { db } from "./db";
import { DEFAULT_DELIVERY_RULES, windowEndingAt, type DeliveryRules } from "./deliveryRules";
import { log } from "./log";
import { dispatchPendingNotifications } from "./notifications";
import { IntentRecord } from "./razorpay";
import { optimize, store } from "./storage";
import { adminNumbers, indianMobile, siteUrl } from "./whatsapp";
import { whatsappNewOrder } from "./whatsappEvents";
import { issueInvoice } from "./invoiceNumber";
import { DEFAULT_GST_BASIS_POINTS } from "./catalogDefaults";
import { adminCustomRequestMessage, customQuoteMessage, formatDue, queueWhatsApp, rupees, textMessage, updateMessage } from "./whatsappMessages";

/*
 * Custom cakes are MakeYourCakes' own: the admin prices them and bakes them.
 * A request goes to the admin numbers (WHATSAPP_ADMIN_NUMBERS), never to a
 * partner bakery. The admin replies to that WhatsApp message with the price the
 * customer pays in all (delivery included), or quotes on /admin/custom-requests.
 * The customer pays MakeYourCakes; the paid order is made in-house.
 */

type Tx = Prisma.TransactionClient;
type Message = Parameters<typeof queueWhatsApp>[1]["message"];

async function locked(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "CustomRequest" WHERE id = ${id} FOR UPDATE`;
  return tx.customRequest.findUnique({ where: { id } });
}

const send = (tx: Tx, r: CustomRequest, to: (string | null | undefined)[], dedupeKey: string, message: Message) =>
  queueWhatsApp(tx, { customRequestId: r.id, kind: "custom_request", to, dedupeKey, message });

const sendNow = () => after(() => dispatchPendingNotifications(10).catch((error) => log("error", "notification_dispatch_failed", { error: String(error) })));

/** The request, with its photo, the customer's number and a Maps pin, to every admin number: replying to it with a price quotes it. */
function askAdmins(tx: Tx, r: CustomRequest) {
  const a = r.address as { lat: number; lng: number; address?: string; city?: string; pincode?: string };
  return send(tx, r, adminNumbers(), `cr:${r.id}:ask`, adminCustomRequestMessage({
    id: r.id, ref: r.ref, sizeKg: r.sizeKg.toString(), flavour: r.flavour, cakeMessage: r.cakeMessage, dueAt: r.dueAt,
    name: r.name, phone: r.phone, address: [a.address, [a.city, a.pincode].filter(Boolean).join(" ")].filter(Boolean).join(", "), lat: a.lat, lng: a.lng,
  }));
}

/**
 * Stores the photo and the request, and sends it to the admin numbers at once. The admin must reply
 * by `offerExpiresAt` (an hour, counted from opening time at night), or the worker closes it.
 */
export async function createCustomRequest(input: NewCustomRequest, photo: Buffer): Promise<{ ref: string }> {
  const phone = indianMobile(input.phone);
  if (!phone) throw new Error("Invalid phone number");
  const rules = (await readDeliverySettings()) ?? DEFAULT_DELIVERY_RULES;
  for (let attempt = 0; ; attempt++) {
    const ref = newCustomRef();
    const photoUrl = await store(await optimize(photo), "custom", ref);
    try {
      await db.$transaction(async (tx) => {
        const r = await tx.customRequest.create({
          data: {
            ref, token: newCustomToken(), name: input.name, phone, photoUrl, sizeKg: input.sizeKg,
            flavour: input.flavour,
            cakeMessage: input.cakeMessage || null, dueAt: new Date(input.dueAt), address: input.address,
            offerExpiresAt: adminReplyBy(new Date(), rules.ordersFrom, rules.ordersUntil),
          },
        });
        await askAdmins(tx, r);
      });
      sendNow();
      return { ref };
    } catch (error) {
      // ref collision: try a fresh one
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") || attempt >= 4) throw error;
    }
  }
}

type QuoteResult = { ok: true; quotePaise: number } | { ok: false; message: string };

/**
 * Prices a locked, open request at what the customer pays in all, delivery included, and sends
 * them the quote. `tell` are the admin numbers to update (the one who replied on WhatsApp is
 * answered directly instead).
 */
async function quote(tx: Tx, r: CustomRequest, totalPaise: number, rules: DeliveryRules, tell: string[], previousPaise: number | null = null): Promise<QuoteResult> {
  const min = QUOTE_MIN_PAISE + rules.feePaise;
  if (!Number.isInteger(totalPaise) || totalPaise < min || totalPaise > QUOTE_MAX_PAISE)
    return { ok: false, message: `Enter what the customer pays, between ₹${rupees(min)} and ₹${rupees(QUOTE_MAX_PAISE)}.` };
  const now = new Date();
  const expiresAt = quoteExpiresAt(now, r.dueAt, rules.customMinMinutes);
  if (expiresAt <= now) return { ok: false, message: `${r.ref} is due too soon to make it now.` };
  await tx.customRequest.update({
    where: { id: r.id },
    data: { status: "quoted", quotePaise: totalPaise, quoteExpiresAt: expiresAt, vendorId: null, vendorQuotePaise: null, offerExpiresAt: null },
  });
  const chosen = windowEndingAt(r.dueAt, rules);
  // A corrected quote is a new message each time, so its keys must not repeat the first quote's.
  const key = previousPaise === null ? `cr:${r.id}:quote` : `cr:${r.id}:requote:${now.getTime()}`;
  await send(tx, r, [r.phone], key, customQuoteMessage({ id: r.id, ref: r.ref, token: r.token, sizeKg: r.sizeKg.toString(), dueAt: r.dueAt, requestedFor: chosen?.start, requestedWindow: chosen?.label, quotePaise: totalPaise }));
  await send(tx, r, tell, `${key}:admin`, updateMessage(r.ref, previousPaise === null
    ? `₹${rupees(totalPaise)} quote sent to ${r.name}. We'll tell you when they pay`
    : `price changed from ₹${rupees(previousPaise)} to ₹${rupees(totalPaise)}; the new quote was sent to ${r.name}`));
  return { ok: true, quotePaise: totalPaise };
}

/**
 * The admin prices a request that is waiting for a quote (or that no bakery took, from before).
 * With `correct`, a quoted request is re-priced too, until the customer opens Pay: from then on a
 * Razorpay order is bound to the quoted amount, so the price is final (Cancel request remains).
 */
export async function adminQuote(requestId: string, totalPaise: number, tell: string[] = adminNumbers(), { correct = false } = {}): Promise<QuoteResult & { previousPaise?: number }> {
  const rules = (await readDeliverySettings()) ?? DEFAULT_DELIVERY_RULES;
  const res = await db.$transaction(async (tx): Promise<QuoteResult & { previousPaise?: number }> => {
    // The Pay link's lock (openPaymentIntent, payCustomRequest): "has the customer opened Pay" can't change underneath.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`checkout:custom:${requestId}`}))`;
    const r = await locked(tx, requestId);
    if (correct && r?.status === "quoted" && r.quotePaise !== null) {
      // The same price again is a redelivered message (or a slip): the customer must not get a second quote.
      if (totalPaise === r.quotePaise) return { ok: false, message: `the customer already has the ₹${rupees(totalPaise)} quote.` };
      if (await tx.checkoutAttempt.findUnique({ where: { id: `custom:${r.id}` }, select: { id: true } }))
        return { ok: false, message: "the customer has already opened payment, so the price can't change. Use Cancel request if it's wrong." };
      const res = await quote(tx, r, totalPaise, rules, tell, r.quotePaise);
      return res.ok ? { ...res, previousPaise: r.quotePaise } : res;
    }
    if (!r || !canMoveCustom(r.status, "quoted")) return { ok: false, message: "That request is no longer open for a quote." };
    return quote(tx, r, totalPaise, rules, tell);
  }, ASSIGNMENT_TX);
  if (res.ok) sendNow();
  return res;
}

/** Thrown to roll back a phone request whose quote was refused; carries the reason. */
class Refused extends Error {}

/**
 * A request taken over the phone: saved and quoted in one transaction, so it is never left
 * half-made. With no photo, the request shows our logo.
 */
export async function createAdminQuote(input: NewCustomRequest, photo: Buffer | null, totalPaise: number): Promise<QuoteResult & { ref?: string }> {
  const phone = indianMobile(input.phone);
  if (!phone) return { ok: false, message: "Enter a 10-digit mobile number." };
  const ref = newCustomRef(); // ponytail: no retry on a ref collision (1 in 10^9); the admin just presses Send again
  const photoUrl = photo ? await store(await optimize(photo), "custom", ref) : `${siteUrl()}/brand/logo-original.png`;
  const rules = (await readDeliverySettings()) ?? DEFAULT_DELIVERY_RULES;
  try {
    const res = await db.$transaction(async (tx) => {
      const r = await tx.customRequest.create({
        data: {
          ref, token: newCustomToken(), name: input.name, phone, photoUrl, sizeKg: input.sizeKg,
          flavour: input.flavour,
          cakeMessage: input.cakeMessage || null, dueAt: new Date(input.dueAt), address: input.address,
        },
      });
      const q = await quote(tx, r, totalPaise, rules, adminNumbers());
      if (!q.ok) throw new Refused(q.message);
      return { ...q, ref };
    }, ASSIGNMENT_TX);
    sendNow();
    return res;
  } catch (error) {
    if (error instanceof Refused) return { ok: false, message: error.message };
    throw error;
  }
}

const WAITING = ["awaiting_quote", "no_bakery"] as const;
const CAKE = { id: true, ref: true, name: true, sizeKg: true, flavour: true, dueAt: true } as const;
type Cake = Prisma.CustomRequestGetPayload<{ select: typeof CAKE }>;
/** "Asha · 1.5 kg Chocolate": so the admin sees which cake an order number is. */
const cake = (r: Cake) => `${r.name} · ${r.sizeKg.toString()} kg ${r.flavour}`;

/**
 * An admin's WhatsApp message about a custom request. A price counts only when it names its
 * request exactly: typed with the order number ("CR-AB12CD 1800"), or sent as a reply to the
 * request's message (or to its Quote price question). A bare number is never matched to a request.
 * A quoted request is corrected the same way until the customer opens Pay. Also the Quote price
 * and Cancel request buttons. Undefined when the message is not about one; otherwise what to answer (null: nothing).
 */
export async function adminReply(from: string, msg: { id: string; text?: string | null; payload?: string | null; contextId?: string | null }): Promise<string | null | undefined> {
  // "Quote price": the exact text to send, naming the cake. The question is tied to the request, so a reply to it prices it.
  const quoteId = /^cq_quote:(\S+)$/.exec(msg.payload ?? "")?.[1];
  if (quoteId) {
    const r = await db.customRequest.findUnique({ where: { id: quoteId } });
    if (!r || !(canMoveCustom(r.status, "quoted") || r.status === "quoted")) return `${r?.ref ?? "That request"} is no longer waiting for a price.`;
    await send(db, r, [from], `wa-reply:${msg.id}`, textMessage(
      `Price *${r.ref}*: ${cake(r)} · ${formatDue(r.dueAt)}. Send *${r.ref} 1800* with your price, or reply to this message with the price.`));
    return null;
  }
  const declineId = /^cq_no:(\S+)$/.exec(msg.payload ?? "")?.[1];
  if (declineId) {
    const r = await db.customRequest.findUnique({ where: { id: declineId }, select: { ref: true } });
    return r && (await cancelCustomRequest(declineId)) ? `Order no. ${r.ref} has been cancelled and the customer has been informed.` : "That request is already closed.";
  }
  // A price is typed, never a button: any other tap (an admin's phone may be a customer's, tapping Not for me) is not ours.
  if (msg.payload) return undefined;
  const quoted = msg.contextId
    ? await db.notificationOutbox.findFirst({ where: { providerMessageId: msg.contextId, customRequestId: { not: null } }, select: { customRequestId: true } })
    : null;
  const price = parseQuoteReply(msg.text ?? "");
  // A reply on a request's message is about that request: never let it fall through (an admin's phone may also be a customer's).
  if (!price) return quoted ? "Reply with just the price the customer pays, e.g. 1800."
    : /\bcr-[a-z0-9]+\b/i.test(msg.text ?? "") ? "Send the order number and the price in whole rupees, e.g. *CR-AB12CD 1800*." : undefined;
  if (price.kind === "out_of_range") return "Send what the customer pays in rupees, e.g. 1800.";
  const replied = quoted?.customRequestId ? await db.customRequest.findUnique({ where: { id: quoted.customRequestId }, select: CAKE }) : null;
  // Replying on one request's message with another's number: either could be the slip, so price neither.
  if (replied && price.ref && price.ref !== replied.ref)
    return `You replied on ${replied.ref} but typed ${price.ref}, so nothing was sent. Send *${price.ref} ${price.paise / 100}* without replying, or reply on ${price.ref}'s message.`;
  const target = replied ?? (price.ref ? await db.customRequest.findUnique({ where: { ref: price.ref }, select: CAKE }) : null);
  if (!target) {
    if (price.ref) return `No custom request ${price.ref}. Check the order number.`;
    const open = await db.customRequest.findMany({ where: { status: { in: [...WAITING] } }, select: CAKE, orderBy: { createdAt: "asc" }, take: 6 });
    if (open.length === 0) return "No custom request is waiting for a price.";
    return `Send the order number with the price, e.g. *${open[0].ref} ${price.paise / 100}*. Waiting: ${open.map((r) => `${r.ref} (${cake(r)} · ${formatDue(r.dueAt)})`).join(", ")}`;
  }
  const res = await adminQuote(target.id, price.paise, adminNumbers().filter((n) => n !== from), { correct: true });
  const answer = !res.ok ? `${target.ref}: ${res.message}`
    : res.previousPaise !== undefined
    ? `✅ ${target.ref} (${cake(target)}): price changed from ₹${rupees(res.previousPaise)} to ₹${rupees(price.paise)}. The new quote was sent to the customer.`
    : `✅ ${target.ref} (${cake(target)}): ₹${rupees(price.paise)} sent to the customer. We'll tell you when they pay.`;
  // Tied to the request, so a reply to this answer (a price) corrects that request.
  await queueWhatsApp(db, { customRequestId: target.id, kind: "custom_request", to: [from], dedupeKey: `wa-reply:${msg.id}`, message: textMessage(answer) });
  return null;
}

/** A customer's message about their own request. False when this number has nothing open (or just declined). */
export async function customerReply(phone: string, text: string | null, payload: string | null, msgId: string, contextId: string | null = null): Promise<boolean> {
  const declineId = /^cq_decline:(\S+)$/.exec(payload ?? "")?.[1];
  if (declineId) {
    const handled = await db.$transaction(async (tx) => {
      const r = await locked(tx, declineId);
      if (!r || r.phone !== phone) return false;
      if (r.status === "declined") return true; // a retried webhook
      if (!canMoveCustom(r.status, "declined")) return false;
      await tx.customRequest.update({ where: { id: r.id }, data: { status: "declined" } });
      await send(tx, r, [r.phone], `cr:${r.id}:declined`, textMessage("No problem — our team may message you."));
      await send(tx, r, adminNumbers(), `cr:${r.id}:declined:admin`, updateMessage(r.ref, `Customer passed on the ₹${rupees(r.quotePaise ?? 0)} quote. Customer: ${r.name} ${r.phone}`));
      return true;
    }, ASSIGNMENT_TX);
    if (handled) return true;
    // Not for me on a quote that has closed is about that quote: never relay it as another request's.
    await queueWhatsApp(db, { kind: "custom_request", to: [phone], dedupeKey: `wa-reply:${msgId}`, message: textMessage("That quote has already closed, so there is nothing to cancel.") });
    return true;
  }
  // A reply on one of their request's messages is about that request; otherwise their newest open one.
  const about = contextId
    ? await db.notificationOutbox.findFirst({ where: { providerMessageId: contextId, customRequestId: { not: null } }, select: { customRequestId: true } })
    : null;
  const r = (about?.customRequestId ? await db.customRequest.findFirst({ where: { id: about.customRequestId, phone } }) : null)
    ?? await db.customRequest.findFirst({ where: { phone, status: { in: ["awaiting_quote", "quoted"] } }, orderBy: { createdAt: "desc" } });
  if (!r) return false;
  await send(db, r, adminNumbers(), `cr:${r.id}:say:${msgId}`, updateMessage(r.ref, `Customer on ${r.ref} says: ${text ?? "(a message without text)"}`));
  return true;
}

export async function cancelCustomRequest(requestId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const r = await locked(tx, requestId);
    if (!r || !canMoveCustom(r.status, "cancelled")) return false;
    await tx.customRequest.update({ where: { id: r.id }, data: { status: "cancelled", offerExpiresAt: null } });
    await send(tx, r, [r.phone], `cr:${r.id}:cancelled:customer`, updateMessage(r.ref, "your custom cake request has been cancelled"));
    return true;
  }, ASSIGNMENT_TX);
}

/**
 * Keeps both sides to their deadlines. Run every minute (the assignments pinger):
 * - a request the admin hasn't priced: a reminder REMIND_BEFORE_MINUTES before `offerExpiresAt`, then
 *   it closes and the customer is told;
 * - a quote the customer hasn't paid: a reminder with the Pay link before `quoteExpiresAt`, then it
 *   expires and both are told.
 * Only requests with a reply deadline are closed: older ones (from before deadlines) are left to the admin.
 * Each message has a fixed dedupe key, so a run repeated or overlapping sends nothing twice.
 */
export async function runCustomRequestWorker(now = new Date()): Promise<{ reminders: number; closed: number; expired: number }> {
  const soon = new Date(now.getTime() + REMIND_BEFORE_MINUTES * 60_000);
  const waiting = { status: "awaiting_quote" as const, vendorId: null };
  let reminders = 0, closed = 0, expired = 0;

  for (const r of await db.customRequest.findMany({ where: { ...waiting, offerExpiresAt: { gt: now, lte: soon } }, take: 50 })) {
    reminders += await send(db, r, adminNumbers(), `cr:${r.id}:remind`, updateMessage(r.ref,
      `no price sent yet. Reply to the request with what the customer pays by ${formatDue(r.offerExpiresAt!)}, or it closes and the customer is told`));
  }
  for (const r of await db.customRequest.findMany({ where: { ...waiting, offerExpiresAt: { lte: now } }, take: 50 })) {
    // Conditional on still waiting: a price that lands at the same moment wins, and nothing is sent.
    // One transaction, so a request is never closed without its messages queued.
    if (!(await db.$transaction(async (tx) => {
      if ((await tx.customRequest.updateMany({ where: { id: r.id, status: "awaiting_quote" }, data: { status: "cancelled" } })).count !== 1) return false;
      await send(tx, r, [r.phone], `cr:${r.id}:timeout:customer`, updateMessage(r.ref, "sorry, we couldn't take your custom cake request this time. You're welcome to send a new one"));
      await send(tx, r, adminNumbers(), `cr:${r.id}:timeout`, updateMessage(r.ref, `closed: no price was sent within ${ADMIN_REPLY_MINUTES} minutes. The customer has been informed`));
      return true;
    }))) continue;
    closed++;
  }
  for (const r of await db.customRequest.findMany({ where: { status: "quoted", quoteExpiresAt: { gt: now, lte: soon } }, take: 50 })) {
    reminders += await send(db, r, [r.phone], `cr:${r.id}:remind:customer`, updateMessage(r.ref,
      `your quote of ₹${rupees(r.quotePaise ?? 0)} expires at ${formatDue(r.quoteExpiresAt!)}. Pay here to confirm your cake: ${siteUrl()}/c/${r.token}`));
  }
  for (const r of await db.customRequest.findMany({ where: { status: "quoted", quoteExpiresAt: { lte: now } }, take: 50 })) {
    if (!(await db.$transaction(async (tx) => {
      if ((await tx.customRequest.updateMany({ where: { id: r.id, status: "quoted" }, data: { status: "expired" } })).count !== 1) return false;
      await send(tx, r, [r.phone], `cr:${r.id}:expired:customer`, updateMessage(r.ref, "your quote has expired, so the order was not placed. You're welcome to send a new request"));
      await send(tx, r, adminNumbers(), `cr:${r.id}:expired`, updateMessage(r.ref, `quote expired: ${r.name} didn't pay ₹${rupees(r.quotePaise ?? 0)} in time. The customer has been informed`));
      return true;
    }))) continue;
    expired++;
  }
  if (reminders || closed || expired) await dispatchPendingNotifications(20).catch((error) => log("error", "notification_dispatch_failed", { error: String(error) }));
  return { reminders, closed, expired };
}

/** A payment that buys nothing is refunded: the customer and the admins hear why, once per payment. */
async function tellRefund(tx: Tx, r: CustomRequest, paymentId: string, paise: number, why: string) {
  const key = `cr:${r.id}:late:${paymentId}`;
  await send(tx, r, [r.phone], key, updateMessage(r.ref, `${why}, so your ₹${rupees(paise)} payment is being refunded in full. Refunds usually reach your account in 5 to 7 working days`));
  await send(tx, r, adminNumbers(), `${key}:admin`, updateMessage(r.ref, `a ₹${rupees(paise)} payment is being refunded: ${why}. Customer: ${r.name} ${r.phone}. Check Razorpay if it doesn't show as refunded`));
}

export type CustomPayment ={ kind: "paid"; orderRef: string } | { kind: "refunded" | "refund_failed" | "already_paid" | "unmatched" };

/**
 * A verified payment for a quote becomes an ordinary paid order that
 * MakeYourCakes makes itself (no partner bakery), or goes back to the customer. Call it only with a proof
 * whose signature was checked (or that Razorpay itself reported).
 *
 * Runs under the advisory lock openPaymentIntent and refundPayment take for
 * `custom:<id>`, so the client callback and the webhook cannot both make an
 * order, and a refund cannot clear the binding halfway through. The refund
 * itself happens after the commit, as refundPayment requires.
 *
 * `unmatched`: the payment is real but was not taken for this quote's Razorpay
 * order (or its binding was already cleared by a refund). It buys nothing and is
 * not refunded here, since it may belong to some other checkout.
 * `refunded` includes a refund Razorpay has not finished but that is durably recorded and retried.
 * `refund_failed`: no retried refund is on record (none was recorded, or Razorpay failed it); the caller must retry or tell the customer.
 */
export async function payCustomRequest(requestId: string, proof: PaymentProof): Promise<CustomPayment> {
  const key = `custom:${requestId}`;
  // Read before the transaction: a second connection inside it can starve the pool.
  const rules = (await readDeliverySettings()) ?? DEFAULT_DELIVERY_RULES;
  // Frozen with the quote: the quote is GST-inclusive, and its invoice backs the tax out at this rate forever.
  const gstRate = ((await db.pricingSettings.findUnique({ where: { id: "singleton" }, select: { gstBasisPoints: true } }))?.gstBasisPoints ?? DEFAULT_GST_BASIS_POINTS) / 10_000;
  const outcome = await db.$transaction(async (tx): Promise<CustomPayment | { kind: "refund" }> => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`checkout:${key}`}))`;
    const r = await locked(tx, requestId);
    const holder = await tx.order.findUnique({ where: { razorpayPaymentId: proof.razorpayPaymentId }, select: { id: true } });
    if (holder) return holder.id === r?.orderId ? { kind: "already_paid" } : { kind: "unmatched" };
    const intent = IntentRecord.safeParse((await tx.checkoutAttempt.findUnique({ where: { id: key } }))?.response);
    if (!intent.success || intent.data.razorpayOrderId !== proof.razorpayOrderId) return { kind: "unmatched" };
    if (!r || r.status !== "quoted" || intent.data.amountPaise !== r.quotePaise) {
      if (r) await tellRefund(tx, r, proof.razorpayPaymentId, intent.data.amountPaise,
        r.status === "paid" ? "this cake was already paid for" : r.status === "quoted" ? "the price changed before the payment arrived" : "the request had already closed");
      return { kind: "refund" };
    }
    if (!r.quoteExpiresAt || r.quoteExpiresAt <= new Date()) {
      await tx.customRequest.update({ where: { id: r.id }, data: { status: "expired" } });
      // The expiry worker skips a request this closed, so this is the only word either side gets.
      await tellRefund(tx, r, proof.razorpayPaymentId, intent.data.amountPaise, "the quote had expired before the payment arrived");
      return { kind: "refund" };
    }

    // The quote is "delivery included": today's delivery fee is that part, the cake the rest.
    const quotePaise = r.quotePaise!;
    const deliveryFeePaise = Math.min(rules.feePaise, quotePaise), cakePaise = quotePaise - deliveryFeePaise;
    // The request keeps only the window's end; rebuild the window the customer chose.
    const chosen = windowEndingAt(r.dueAt, rules);
    let ref: string | null = null;
    // The customer was quoted as CR-XXXXXX, so the order is MC-XXXXXX; a random one only if that is taken.
    for (let attempt = 0; attempt < 9 && !ref; attempt++) {
      const candidate = attempt === 0 ? `MC-${r.ref.slice("CR-".length)}` : await refForAttempt(key, 0, attempt - 1);
      if (!(await tx.order.findUnique({ where: { ref: candidate }, select: { id: true } }))) ref = candidate;
    }
    if (!ref) throw new Error("No free order reference");
    const sizeKg = r.sizeKg.toNumber();
    const cakeName = `Custom cake · ${r.sizeKg.toString()} kg · ${r.flavour}`; // the flavour must survive: Order.config reads back null
    const address = r.address as { lat: number; lng: number; address: string; city: string; state: string; pincode: string };
    const now = new Date();
    const order = await tx.order.create({
      data: {
        ref, cakeName, cakeImageUrl: r.photoUrl,
        config: { custom: true, sizeKg, flavour: r.flavour, cakeMessage: r.cakeMessage, budgetPaise: r.budgetPaise },
        priceBreakdown: { custom: { quotePaise, deliveryFeePaise, gstRate } },
        totalPaise: quotePaise, payablePaise: quotePaise, productSubtotalPaise: cakePaise, deliveryFeePaise,
        status: "confirmed", paymentStatus: "paid", confirmedAt: now,
        dueAt: r.dueAt, requestedFor: chosen?.start ?? r.dueAt, requestedWindow: chosen?.label ?? null, deliverySlot: "custom",
        leadHours: Math.round((r.dueAt.getTime() - r.createdAt.getTime()) / 3600_000),
        customerName: r.name, customerPhone: r.phone,
        deliveryLocation: { latitude: address.lat, longitude: address.lng },
        addressLine1: address.address, city: address.city, state: address.state, pincode: address.pincode,
        customerNotes: r.cakeMessage,
        razorpayOrderId: proof.razorpayOrderId, razorpayPaymentId: proof.razorpayPaymentId,
        // Made in-house: MANUAL keeps it out of bakery auto-assignment ("our main bakery is arranging your cake").
        assignmentState: "MANUAL", assignmentNote: "Custom cake: made by MakeYourCakes",
        items: { create: [{ label: cakeName, kind: "base", amountPaise: cakePaise, position: 0 }] },
      },
      select: { id: true, ref: true },
    });
    await tx.orderEvent.create({ data: { orderId: order.id, fromStatus: "draft", toStatus: "confirmed" } });
    await issueInvoice(tx, order.id, now);
    await tx.checkoutAttempt.updateMany({ where: { id: key }, data: { status: "completed", orderId: order.id } });
    await tx.customRequest.update({ where: { id: r.id }, data: { status: "paid", orderId: order.id } });

    // The admin numbers hear about it like any new order; there is no bakery to tell.
    await whatsappNewOrder(tx, order.id);
    return { kind: "paid", orderRef: order.ref };
  }, ASSIGNMENT_TX);

  if (outcome.kind === "unmatched") log("warn", "custom_payment_unmatched", { requestId, paymentId: proof.razorpayPaymentId });
  if (outcome.kind !== "refund") return outcome;
  const { outcome: refund } = await refundPayment(proof);
  if (refund !== "failed") return { kind: "refunded" };
  // Recorded and not failed by Razorpay (e.g. its refund is `pending`): reconcileRefunds finishes it, so it is on its way.
  const recorded = await refundOperationStatus(proof.razorpayPaymentId).catch(() => null);
  if (recorded && recorded !== "failed") return { kind: "refunded" };
  log("error", "custom_payment_refund_failed", { requestId, paymentId: proof.razorpayPaymentId });
  return { kind: "refund_failed" };
}
