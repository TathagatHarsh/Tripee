import "server-only";
import type { AssignmentStatus, OrderStatus, VendorOrderStatus } from "@prisma/client";
import { adminKitchen, AssignmentConflict, moveFulfillment, respondToAssignment } from "./assignment";
import { adminReply, customerReply } from "./customRequests";
import { db } from "./db";
import { STATUS_LABEL } from "./orders";
import { handOver, vendorDeliveryMove } from "./vendorTransition";
import { VENDOR_STATUS_LABEL } from "./vendors";
import { adminNumbers, normalizePhone } from "./whatsapp";
import { acceptedMessage, handedOverMessage, orderContacts, queueWhatsApp, textMessage } from "./whatsappMessages";

export type InboundAction = "accept" | "reject" | "start" | "ready" | "handover" | "deliver";
export interface ParsedInbound { action: InboundAction; assignmentId?: string; ref?: string }

const WORDS: Record<string, InboundAction> = {
  accept: "accept", yes: "accept", ok: "accept", okay: "accept",
  reject: "reject", no: "reject",
  start: "start", started: "start", "order started": "start", "start order": "start",
  ready: "ready", "order ready": "ready",
  "handed over": "handover", handover: "handover", "picked up": "handover", done: "handover", "ready for collection": "handover",
  delivered: "deliver", "order delivered": "deliver", collected: "deliver", "order collected": "deliver",
};

async function acceptContacts(orderId: string) {
  const o = await db.order.findUnique({ where: { id: orderId }, select: { customerName: true, customerPhone: true, recipientName: true, deliveryLocation: true } });
  return o ? orderContacts(o) : {};
}

export function parseInbound(input: { text?: string | null; payload?: string | null }): ParsedInbound | null {
  const button = /^(accept|reject|start|ready|handover|deliver):(\S+)$/.exec(input.payload ?? "");
  if (button) return { action: button[1] as InboundAction, assignmentId: button[2] };
  const text = (input.text ?? "").toLowerCase();
  const ref = /\bmc-[a-z0-9]+\b/i.exec(text)?.[0];
  const words = text.replace(/\bmc-[a-z0-9]+\b/gi, " ").replace(/\s+/g, " ").replace(/[^a-z ]/g, "").replace(/ +/g, " ").trim();
  const action = WORDS[words];
  if (!action) return null;
  return ref ? { action, ref: ref.toUpperCase() } : { action };
}

export interface OpenRow { id: string; orderId: string; ref: string; assignmentStatus: AssignmentStatus; status: VendorOrderStatus; orderStatus: OrderStatus; pickup: boolean }

const STEP_FROM: Record<Exclude<InboundAction, "accept" | "reject">, VendorOrderStatus> = { start: "accepted", ready: "in_preparation", handover: "ready", deliver: "handed_over" };
const fits = (action: InboundAction, r: OpenRow) =>
  action === "accept" || action === "reject" ? r.assignmentStatus === "OFFERED"
  : r.assignmentStatus === "ACCEPTED" && r.status === STEP_FROM[action] && (action !== "deliver" || r.orderStatus === "out_for_delivery");

export function pickTarget(action: InboundAction, rows: OpenRow[], ref?: string):
  { kind: "one"; row: OpenRow } | { kind: "none" } | { kind: "many"; refs: string[] } {
  const hits = rows.filter((r) => (!ref || r.ref === ref) && fits(action, r));
  if (hits.length === 0) return { kind: "none" };
  return hits.length === 1 ? { kind: "one", row: hits[0] } : { kind: "many", refs: hits.map((r) => r.ref) };
}

/*
 * ADMIN_KITCHEN: the admin bakes and delivers, so an admin number can move an order by typing
 * "baking", "out for delivery" or "delivered", with the order number when more than one fits.
 * No template is needed: the admin wrote first, which opens the reply window.
 */
type AdminStep = "in_kitchen" | "out_for_delivery" | "delivered";
export interface AdminCommand { to: AdminStep; ref?: string }
const ADMIN_WORDS: Record<string, AdminStep> = {
  baking: "in_kitchen", start: "in_kitchen", started: "in_kitchen", preparing: "in_kitchen", "in kitchen": "in_kitchen",
  "out for delivery": "out_for_delivery", out: "out_for_delivery", dispatched: "out_for_delivery", "on the way": "out_for_delivery",
  delivered: "delivered",
};
const ADMIN_REPLY_WORD: Record<AdminStep, string> = { in_kitchen: "baking", out_for_delivery: "out for delivery", delivered: "delivered" };
const STEPS: OrderStatus[] = ["confirmed", "in_kitchen", "out_for_delivery", "delivered"];
const ADMIN_HELP = "Reply *baking*, *out for delivery* or *delivered*, with the order number if more than one order fits, e.g. delivered MC-1234.";

export function parseAdminCommand(text: string | null | undefined): AdminCommand | null {
  const t = (text ?? "").toLowerCase();
  const ref = /\bmc-[a-z0-9]+\b/i.exec(t)?.[0];
  const words = t.replace(/\bmc-[a-z0-9]+\b/gi, " ").replace(/[^a-z ]/g, " ").replace(/ +/g, " ").trim();
  const to = ADMIN_WORDS[words];
  if (!to) return null;
  return ref ? { to, ref: ref.toUpperCase() } : { to };
}

/** With a ref, any earlier step walks forward. Without one, only orders one step away count. */
export function pickOrderToMove<R extends { ref: string; status: OrderStatus }>(to: AdminStep, rows: R[], ref?: string):
  { kind: "one"; row: R } | { kind: "none" } | { kind: "many"; refs: string[] } {
  const goal = STEPS.indexOf(to);
  const hits = rows.filter((r) => {
    const at = STEPS.indexOf(r.status);
    return ref ? r.ref === ref && at >= 0 && at < goal : at === goal - 1;
  });
  if (hits.length === 0) return { kind: "none" };
  return hits.length === 1 ? { kind: "one", row: hits[0] } : { kind: "many", refs: hits.map((r) => r.ref) };
}

async function adminOrderMove(cmd: AdminCommand): Promise<{ orderId?: string; text: string }> {
  const word = ADMIN_REPLY_WORD[cmd.to];
  const rows = await db.order.findMany({
    where: { currentAssignmentId: null, status: { in: ["confirmed", "in_kitchen", "out_for_delivery"] }, ...(cmd.ref ? { ref: cmd.ref } : {}) },
    select: { id: true, ref: true, status: true }, orderBy: { ref: "asc" },
  });
  const target = pickOrderToMove(cmd.to, rows, cmd.ref);
  if (target.kind === "none")
    return { text: cmd.ref ? `${cmd.ref} can't be marked ${STATUS_LABEL[cmd.to].toLowerCase()} now. Check it on the admin page.` : `No order is waiting for that. Add the order number, e.g. *${word} MC-1234*.` };
  if (target.kind === "many") return { text: `Which order? Reply *${word} ${target.refs[0]}*. Waiting: ${target.refs.join(", ")}` };
  const { id, ref, status } = target.row;
  const { applyStatusTransition } = await import("./orderTransition");
  // One step at a time, so every step's customer message and history row is written as on the admin page.
  for (let i = STEPS.indexOf(status) + 1; i <= STEPS.indexOf(cmd.to); i++)
    if (!(await applyStatusTransition(ref, STEPS[i], null))) return { orderId: id, text: NOT_POSSIBLE(ref) };
  return { orderId: id, text: `✅ ${ref}: ${STATUS_LABEL[cmd.to]}` };
}

/** `contextId`: the id of our message this one replies to, when it is a reply. */
export interface InboundMessage { id: string; from: string; text?: string | null; payload?: string | null; contextId?: string | null }

const DONE_WORD: Record<InboundAction, string> = { accept: "accepted", reject: "rejected", start: "started", ready: "ready", handover: "handed over", deliver: "delivered" };
const REPLY_WORD: Record<InboundAction, string> = { accept: "accept", reject: "reject", start: "started", ready: "ready", handover: "handed over", deliver: "delivered" };
const MOVE_TO = { start: "in_preparation", ready: "ready" } as const;
const NOT_POSSIBLE = (ref: string) => `That step isn't possible for ${ref} right now.`;

/**
 * An answer, queued under `key` so a redelivered message is answered once. A stranger's key is
 * per day: one auto-reply a day, so another auto-responder can't ping-pong with us.
 */
async function say(to: string, body: string, key: string) {
  await queueWhatsApp(db, { kind: "status_changed", to: [to], dedupeKey: key, message: textMessage(body) });
}

export async function handleInbound(msg: InboundMessage): Promise<void> {
  const from = normalizePhone(msg.from);
  if (!from) return;
  // An admin pricing a custom cake (custom cakes are ours, not a bakery's). Anything else from
  // an admin number falls through, since an admin's phone may also be a bakery's.
  if (adminNumbers().includes(from)) {
    if (await db.notificationOutbox.findUnique({ where: { dedupeKey: `wa-reply:${msg.id}:${from}` }, select: { id: true } })) return;
    // A tap on admin_new_order_v3 carries the same words as typing, plus the order number.
    const typed = msg.payload ? (msg.payload.startsWith("kitchen:") ? msg.payload.slice("kitchen:".length) : null) : msg.text;
    const command = adminKitchen() ? parseAdminCommand(typed) : null;
    if (command) {
      const { orderId, text } = await adminOrderMove(command);
      return void (await queueWhatsApp(db, { orderId, kind: "status_changed", to: [from], dedupeKey: `wa-reply:${msg.id}`, message: textMessage(text) }));
    }
    const answer = await adminReply(from, msg);
    if (answer !== undefined) {
      if (answer) await queueWhatsApp(db, { kind: "custom_request", to: [from], dedupeKey: `wa-reply:${msg.id}`, message: textMessage(answer) });
      return;
    }
  }
  const vendors = (await db.vendor.findMany({ where: { isActive: true, phone: { not: null } }, select: { id: true, phone: true } }))
    .filter((v) => normalizePhone(v.phone) === from);
  if (vendors.length === 0 && (await customerReply(from, msg.text ?? null, msg.payload ?? null, msg.id, msg.contextId ?? null))) return;
  if (vendors.length === 0)
    return adminNumbers().includes(from)
      ? say(from, adminKitchen() ? ADMIN_HELP : "This number only sends updates. Use the admin page to act on orders.", `wa-reply:${msg.id}`)
      : say(from, "This number only sends MakeYourCakes order updates and can't read replies. For your order, use the link in your confirmation, or email hello@makeyourcakes.com.",
        `wa-auto:${new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)}`); // the IST day
  if (vendors.length > 1) return say(from, "This number is linked to more than one bakery. Please contact the admin.", `wa-reply:${msg.id}`);
  const vendorId = vendors[0].id;
  // A re-delivered webhook (same message id) was already answered: no action, no second reply.
  if (await db.notificationOutbox.findUnique({ where: { dedupeKey: `wa-reply:${msg.id}:${from}` }, select: { id: true } })) return;
  // A bakery's own custom cake: its "Not for me" button is unambiguous.
  if (msg.payload?.startsWith("cq_decline:") && (await customerReply(from, msg.text ?? null, msg.payload, msg.id))) return;

  const parsed = parseInbound(msg);
  if (!parsed) return say(from, "Reply with: accept, reject, started, ready or handed over. Add the order number if you have more than one, e.g. started MC-1234.", `wa-reply:${msg.id}`);
  let { action } = parsed;
  const { assignmentId, ref } = parsed;
  const commandKey = `${msg.id}:${from}`;
  const saved = await db.whatsAppCommand.findUnique({ where: { key: commandKey } });
  if (saved && saved.vendorId !== vendorId) return;

  // out_for_delivery too: after the handover the bakery still marks the cake delivered.
  const rows: OpenRow[] = (await db.vendorOrder.findMany({
    where: { vendorId, currentFor: { status: { in: ["confirmed", "in_kitchen", "out_for_delivery"] } } },
    select: { id: true, orderId: true, status: true, assignmentStatus: true, order: { select: { ref: true, status: true, fulfillmentMethod: true } } },
  })).map(({ order, ...r }) => ({ ...r, ref: order.ref, orderStatus: order.status, pickup: order.fulfillmentMethod === "pickup" }))
    .sort((a, b) => a.ref.localeCompare(b.ref));
  const target = pickTarget(action, assignmentId ? rows.filter((r) => r.id === assignmentId) : rows, ref);
  const unavailable = assignmentId && !rows.some(r => r.id === assignmentId)
    ? "That order isn't waiting on you any more."
    : target.kind === "none" ? `Nothing to mark ${DONE_WORD[action]} right now.`
    : target.kind === "many" ? `Which order? Reply *${REPLY_WORD[action]} ${target.refs[0]}* or tap the button on that order. Open: ${target.refs.join(", ")}`
    : null;
  const row = target.kind === "one" && !unavailable ? target.row : null;
  const command = saved ?? await db.whatsAppCommand.upsert({
    where: { key: commandKey }, update: {},
    create: { key: commandKey, vendorId, assignmentId: row?.id ?? null, orderId: row?.orderId ?? null,
      orderRef: row?.ref ?? null, pickup: row?.pickup ?? false, action, reply: unavailable },
  });
  if (command.vendorId !== vendorId) return;
  if (!command.assignmentId || !command.orderId || !command.orderRef) return say(from, command.reply ?? "That message has already been handled. Send a new message to act on an order.", `wa-reply:${msg.id}`);
  action = command.action as InboundAction;
  const { assignmentId: id, orderId, orderRef, pickup } = command;
  let message;
  try {
    if (action === "accept" || action === "reject") {
      const res = await respondToAssignment(vendorId, orderRef, id, action === "accept" ? "ACCEPTED" : "REJECTED", action === "reject" ? "Rejected on WhatsApp" : undefined);
      message = !res.ok ? textMessage(res.message) : action === "accept" ? acceptedMessage({ ref: orderRef, assignmentId: id, pickup, ...(await acceptContacts(orderId)) }) : textMessage(`Okay, ${orderRef} has been passed on.`);
    } else if (action === "handover") {
      message = (await handOver(vendorId, orderRef, id, null)) ? handedOverMessage(orderRef, id, pickup) : textMessage(NOT_POSSIBLE(orderRef));
    } else if (action === "deliver") {
      message = textMessage((await vendorDeliveryMove(vendorId, orderRef, id, "delivered", null))
        ? `✅ ${orderRef}: ${pickup ? "collected" : "delivered"}. Thank you!`
        : NOT_POSSIBLE(orderRef));
    } else {
      const to = MOVE_TO[action];
      message = textMessage((await moveFulfillment(vendorId, orderRef, to, id)) ? `✅ ${orderRef}: ${VENDOR_STATUS_LABEL[to]}` : NOT_POSSIBLE(orderRef));
    }
  } catch (error) {
    if (!(error instanceof AssignmentConflict)) throw error;
    message = textMessage(error.message);
  }
  await queueWhatsApp(db, { orderId, vendorId, kind: "status_changed", to: [from], dedupeKey: `wa-reply:${msg.id}`, message });
}
