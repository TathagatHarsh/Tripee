import "server-only";
import type { NotificationKind, Prisma } from "@prisma/client";
import { outboxCreate } from "./notifications";
import { isNewSlot } from "./deliveryRules";
import { indianMobile } from "./phone";
import { normalizePhone, photoUrl, whatsappConfigured, type TemplateComponent, type WhatsAppMessage } from "./whatsapp";

export interface OrderFacts {
  orderId: string;
  ref: string;
  totalPaise: number;
  dueAt: Date | null;
  area: string;
  cake: string;
  customerName?: string | null;
  /** "Asha · +91 98765 43210", plus "(deliver to …)" for someone-else orders; admin new-order message only. */
  customerContact?: string;
  /** The customer's promise; see formatWhen. Absent for legacy facts. */
  slot?: string | null;
  requestedFor?: Date | null;
  requestedWindow?: string | null;
}

/** Meta rejects template parameters that are empty or contain newlines, tabs or runs of spaces. */
export function cleanParam(value: string | null | undefined, max = 120): string {
  const flat = (value ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return "-";
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function rupees(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

const DUE_FORMAT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** "Sat 10 Oct, 4:00 pm" in IST, assembled from parts so ICU punctuation differences can't change the shape. */
export function formatDue(at: Date | null): string {
  if (!at) return "not set";
  const p = Object.fromEntries(DUE_FORMAT.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute} ${String(p.dayPeriod).toLowerCase()}`;
}

/**
 * What the customer was promised. An ASAP or scheduled order's dueAt is its
 * window's end, so it reads as the window's day plus the window
 * ("Thu 20 Nov, 10:00–12:00"); a legacy order keeps formatDue(dueAt).
 */
export function formatWhen(o: { slot?: string | null; requestedFor?: Date | null; requestedWindow?: string | null; dueAt: Date | null }): string {
  const windowed = o.slot === "custom" || (!!o.slot && isNewSlot(o.slot));
  if (!windowed || !o.requestedFor || !o.requestedWindow) return formatDue(o.dueAt);
  const p = Object.fromEntries(DUE_FORMAT.formatToParts(o.requestedFor).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}, ${o.requestedWindow}`;
}

const imageHeader = (link: string): TemplateComponent => ({
  type: "header",
  parameters: [{ type: "image", image: { link } }],
});

const header = (orderId: string): TemplateComponent => imageHeader(photoUrl(orderId));

const body = (...texts: string[]): TemplateComponent => ({
  type: "body",
  parameters: texts.map((text) => ({ type: "text", text })),
});

const quickReply = (index: number, payload: string): TemplateComponent => ({
  type: "button",
  sub_type: "quick_reply",
  index: String(index),
  parameters: [{ type: "payload", payload }],
});

export function offerMessage(
  f: OrderFacts,
  o: { assignmentId: string; distanceKm: number | null; earningPaise: number | null; replyMinutes: number },
): WhatsAppMessage {
  return {
    type: "template",
    name: "order_offer",
    components: [
      header(f.orderId),
      body(
        cleanParam(f.ref),
        cleanParam(f.cake),
        cleanParam(formatDue(f.dueAt)),
        cleanParam(f.area),
        cleanParam(o.distanceKm === null ? "?" : o.distanceKm.toFixed(1)),
        cleanParam(o.earningPaise === null ? "" : rupees(o.earningPaise)),
        cleanParam(String(o.replyMinutes)),
      ),
      quickReply(0, `accept:${o.assignmentId}`),
      quickReply(1, `reject:${o.assignmentId}`),
    ],
  };
}

/**
 * `kitchen`: the admin makes and delivers the order, so v3 carries the vendor's step buttons.
 * Quick replies on a template stay tappable, and each payload is a typed admin command (whatsappInbound).
 */
export function adminNewOrderMessage(f: OrderFacts, kitchen = false): WhatsAppMessage {
  return {
    type: "template",
    name: kitchen ? "admin_new_order_v3" : "admin_new_order_v2",
    components: [
      header(f.orderId),
      body(cleanParam(f.ref), cleanParam(rupees(f.totalPaise)), cleanParam(f.cake), cleanParam(formatDue(f.dueAt)), cleanParam(f.area, 250), cleanParam(f.customerContact, 250)), // the admin delivers: the pincode and number must survive
      ...(kitchen ? ["baking", "out for delivery", "delivered"].map((step, i) => quickReply(i, `kitchen:${step} ${f.ref}`)) : []),
    ],
  };
}

/* The customer's four messages: confirmed, out for delivery, delivered and, only if it happens, cancelled. Wording in docs/WHATSAPP.md. */
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || "there";

/** The client's wording (2026-12-01): "Congratulations! Your order number {{1}} has been confirmed…". */
export function customerConfirmedMessage(f: OrderFacts): WhatsAppMessage {
  return { type: "template", name: "customer_order_confirmed_v2", components: [header(f.orderId), body(cleanParam(f.ref))] };
}

export function customerOutForDeliveryMessage(f: OrderFacts): WhatsAppMessage {
  return {
    type: "template",
    name: "customer_out_for_delivery",
    components: [header(f.orderId), body(cleanParam(firstName(f.customerName)), cleanParam(f.cake), cleanParam(f.area), cleanParam(formatWhen(f)), cleanParam(f.ref))],
  };
}

export function customerDeliveredMessage(f: OrderFacts): WhatsAppMessage {
  // The client's thank-you. Meta files it as Marketing ("we would love to bake for you again"), so it costs more and may be skipped for customers who muted marketing.
  return { type: "template", name: "customer_order_delivered_v2", components: [header(f.orderId), body(cleanParam(f.ref))] };
}

/** No photo: a cancelled cake isn't one to show. The staff reason never reaches the customer. */
export function customerCancelledMessage(o: { ref: string; customerName?: string | null }, noBakery: boolean): WhatsAppMessage {
  const why = noBakery
    ? "No partner bakery near you could make it in time."
    : "If you didn't ask for this, please write to hello@makeyourcakes.com and we'll sort it out.";
  return { type: "template", name: "customer_order_cancelled", components: [body(cleanParam(firstName(o.customerName)), cleanParam(o.ref), why)] };
}

/** Authentication template: Meta's fixed body, the code as its one variable, and the same code on the copy-code button. */
export function verifyCodeMessage(code: string): WhatsAppMessage {
  return {
    type: "template",
    name: "verify_code",
    components: [
      body(code),
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
    ],
  };
}

export function updateMessage(ref: string, text: string): WhatsAppMessage {
  return { type: "template", name: "order_update", components: [body(cleanParam(ref), cleanParam(text, 400))] };
}

/**
 * To the admins: the customer's photo, the cake, who it is for and where, with an "Open in Google
 * Maps" button (the pin the customer chose), "Quote price" and "Cancel request". Replying to it with a price quotes it.
 */
export function adminCustomRequestMessage(r: {
  id: string;
  ref: string;
  sizeKg: string;
  flavour: string;
  cakeMessage: string | null;
  dueAt: Date;
  name: string;
  phone: string;
  address: string;
  lat: number;
  lng: number;
}): WhatsAppMessage {
  return {
    type: "template",
    name: "admin_custom_request_v2",
    components: [
      header(r.id),
      body(
        cleanParam(r.ref),
        cleanParam(`${r.sizeKg} kg · ${r.flavour}`),
        cleanParam(r.cakeMessage),
        cleanParam(formatDue(r.dueAt)),
        cleanParam(showContact({ name: r.name, phone: r.phone })),
        cleanParam(r.address, 200),
      ),
      // The approved URL is https://www.google.com/maps/search/?api=1&query={{1}}
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: `${r.lat},${r.lng}` }] },
      quickReply(1, `cq_quote:${r.id}`),
      quickReply(2, `cq_no:${r.id}`),
    ],
  };
}

/** To the customer: the quoted price and a pay link; the bakery is never named. */
export function customQuoteMessage(r: {
  id: string;
  ref: string;
  token: string;
  sizeKg: string;
  dueAt: Date;
  /** The chosen window, when known; otherwise the bare due time is shown. */
  requestedFor?: Date | null;
  requestedWindow?: string | null;
  quotePaise: number;
}): WhatsAppMessage {
  const when = formatWhen({ slot: "custom", requestedFor: r.requestedFor, requestedWindow: r.requestedWindow, dueAt: r.dueAt });
  return {
    type: "template",
    name: "custom_quote",
    components: [
      header(r.id),
      body(cleanParam(r.ref), cleanParam(`${r.sizeKg} kg`), cleanParam(when), cleanParam(rupees(r.quotePaise))),
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: r.token }] },
      quickReply(1, `cq_decline:${r.id}`),
    ],
  };
}

type ButtonsMessage = Extract<WhatsAppMessage, { type: "buttons" }>;

interface Contact { name?: string | null; phone?: string | null }
const showContact = (c: Contact, fallbackName = "Customer") => {
  const raw = c.phone?.trim() ?? "";
  const m = indianMobile(raw);
  return `${c.name?.trim() || fallbackName} · ${m ? `+91 ${m.slice(2, 7)} ${m.slice(7)}` : raw}`;
};

/** Who ordered and, when the cake is for someone else, who receives it (delivery name/phone live on the order). */
export function orderContacts(o: { customerName?: string | null; customerPhone?: string | null; recipientName?: string | null; deliveryLocation?: unknown }) {
  const customer = { name: o.customerName, phone: o.customerPhone };
  const loc = o.deliveryLocation as { phone?: unknown } | null;
  const phone = typeof loc?.phone === "string" ? loc.phone : o.customerPhone;
  const same = (a?: string | null, b?: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
  const other = !!o.recipientName?.trim() && (!same(o.recipientName, o.customerName) || (indianMobile(phone) ?? phone?.trim()) !== (indianMobile(o.customerPhone) ?? o.customerPhone?.trim()));
  const recipient = other ? { name: o.recipientName, phone } : undefined;
  const admin = `${showContact(customer)}${recipient ? ` (deliver to ${showContact(recipient)})` : ""}`;
  return { customer, recipient, admin };
}

/** The portal's wording: for a pickup, handing over is the cake waiting at the counter. */
export function acceptedMessage(o: { ref: string; assignmentId: string; pickup?: boolean; customer?: Contact; recipient?: Contact }): ButtonsMessage {
  const who = o.customer ? ` Customer: ${showContact(o.customer)}.${o.recipient ? ` Deliver to: ${showContact(o.recipient)}.` : ""}` : "";
  return {
    type: "buttons",
    body: `${o.ref} is yours.${who} Tap each step as you go.`,
    buttons: [
      { id: `start:${o.assignmentId}`, title: "Started" },
      { id: `ready:${o.assignmentId}`, title: "Ready" },
      { id: `handover:${o.assignmentId}`, title: o.pickup ? "Ready for collection" : "Handed over" },
    ],
  };
}

/** After the handover the bakery still owns the order: it marks the cake delivered, or collected. */
export function handedOverMessage(ref: string, assignmentId: string, pickup: boolean): ButtonsMessage {
  const [state, button] = pickup ? ["ready for collection", "Collected"] : ["out for delivery", "Delivered"];
  return {
    type: "buttons",
    body: `✅ ${ref}: ${state}. Tap ${button} when the customer has the cake.`,
    buttons: [{ id: `deliver:${assignmentId}`, title: button }],
  };
}

export function textMessage(body: string): WhatsAppMessage {
  return { type: "text", body };
}

/** Writes one idempotent whatsapp outbox row per unique valid number; returns rows written (0 when WhatsApp is off). */
export async function queueWhatsApp(
  tx: Prisma.TransactionClient,
  input: {
    orderId?: string | null;
    customRequestId?: string | null;
    vendorId?: string | null;
    kind: NotificationKind;
    to: (string | null | undefined)[];
    dedupeKey: string;
    message: WhatsAppMessage;
  },
): Promise<number> {
  if (!whatsappConfigured()) return 0;
  const numbers = [...new Set(input.to.map(normalizePhone).filter((n): n is string => n !== null))];
  for (const destination of numbers) {
    const dedupeKey = `${input.dedupeKey}:${destination}`;
    await tx.notificationOutbox.upsert({
      where: { dedupeKey },
      update: {},
      create: outboxCreate({
        orderId: input.orderId,
        customRequestId: input.customRequestId,
        vendorId: input.vendorId,
        kind: input.kind,
        channel: "whatsapp",
        destination,
        payload: input.message as unknown as Prisma.InputJsonValue,
        dedupeKey,
      }),
    });
  }
  return numbers.length;
}
