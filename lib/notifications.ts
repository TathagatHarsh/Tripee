import "server-only";
import { Prisma, type NotificationKind } from "@prisma/client";
import { db } from "./db";
import { sendEmail } from "./email";
import { log } from "./log";
import { sendWhatsApp, type WhatsAppMessage } from "./whatsapp";

export interface OutboxInput {
  orderId?: string | null;
  customRequestId?: string | null;
  vendorId?: string | null;
  kind: NotificationKind;
  channel?: "webhook" | "whatsapp" | "email";
  destination?: string | null;
  payload: Prisma.InputJsonValue;
  dedupeKey: string;
}

export function outboxCreate(input: OutboxInput): Prisma.NotificationOutboxCreateArgs["data"] {
  return {
    orderId: input.orderId ?? null,
    customRequestId: input.customRequestId ?? null,
    vendorId: input.vendorId ?? null,
    kind: input.kind,
    channel: input.channel ?? "webhook",
    destination: input.destination ?? null,
    payload: input.payload,
    dedupeKey: input.dedupeKey,
  };
}

async function sendWhatsAppRow(message: { destination: string | null; payload: Prisma.JsonValue }): Promise<string | null> {
  if (!message.destination) throw new Error("whatsapp_destination_missing");
  return sendWhatsApp(message.destination, message.payload as unknown as WhatsAppMessage);
}

async function sendWebhook(message: {
  id: string;
  kind: NotificationKind;
  destination: string | null;
  payload: Prisma.JsonValue;
}): Promise<void> {
  const url = process.env.NOTIFICATION_WEBHOOK_URL;
  const token = process.env.NOTIFICATION_WEBHOOK_TOKEN;
  if (!url || !token) throw new Error("notification_provider_unconfigured");

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "idempotency-key": message.id,
    },
    body: JSON.stringify(message),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) throw new Error(`notification_provider_${response.status}`);
}

export const MAX_ATTEMPTS = 8;
// A retry cannot fix these: a template that doesn't exist (132001) or doesn't match (132xxx), a bad
// parameter (100), a number that isn't on WhatsApp (131026), or a channel with nothing to send it.
const PERMANENT = /^(whatsapp_4\d\d_(100|131008|131009|131026|132\d{3})|whatsapp_destination_missing|whatsapp_not_configured|notification_provider_unconfigured|email_provider_unconfigured|email_provider_4(00|01|03|22))$/;

export async function dispatchPendingNotifications(limit = 20): Promise<{
  sent: number;
  failed: number;
}> {
  const now = new Date();
  // availableAt is the retry time while idle and the claim lease while sending.
  // A final crashed attempt must remain visible as failed rather than sending.
  await db.notificationOutbox.updateMany({
    where: { status: "sending", attempts: { gte: MAX_ATTEMPTS }, availableAt: { lte: now } },
    data: { status: "failed", lastError: "notification_claim_expired" },
  });
  const candidates = await db.notificationOutbox.findMany({
    where: {
      status: { in: ["pending", "failed", "sending"] },
      attempts: { lt: MAX_ATTEMPTS },
      availableAt: { lte: now },
    },
    orderBy: { createdAt: "asc" },
    take: Math.max(1, Math.min(limit, 100)),
  });

  let sent = 0;
  let failed = 0;
  for (const candidate of candidates) {
    const leaseUntil = new Date(Date.now() + 60_000);
    const claimed = await db.notificationOutbox.updateMany({
      where: { id: candidate.id, status: candidate.status, attempts: candidate.attempts, availableAt: candidate.availableAt },
      data: { status: "sending", attempts: { increment: 1 }, availableAt: leaseUntil },
    });
    if (claimed.count !== 1) continue;
    const claim = { id: candidate.id, status: "sending" as const, attempts: candidate.attempts + 1, availableAt: leaseUntil };

    try {
      // A WhatsApp send keeps Meta's message id, so a reply quoting it can be matched (lib/whatsappInbound).
      const providerMessageId = candidate.channel === "whatsapp" ? await sendWhatsAppRow(candidate)
        : (await (candidate.channel === "email" ? sendEmail(candidate, { finalAttempt: candidate.attempts + 1 >= MAX_ATTEMPTS }) : sendWebhook(candidate)), null);
      const completed = await db.notificationOutbox.updateMany({
        where: claim,
        data: { status: "sent", sentAt: new Date(), lastError: null, providerMessageId },
      });
      if (completed.count !== 1) continue;
      sent++;
      log("info", "notification_sent", { id: candidate.id, kind: candidate.kind });
    } catch (error) {
      const delayMinutes = Math.min(60, 2 ** Math.min(candidate.attempts, 6));
      const lastError = error instanceof Error ? error.message.slice(0, 500) : "notification_failed";
      const completed = await db.notificationOutbox.updateMany({
        where: claim,
        data: {
          status: "failed",
          lastError,
          availableAt: new Date(Date.now() + delayMinutes * 60_000),
          ...(PERMANENT.test(lastError) ? { attempts: MAX_ATTEMPTS } : {}),
        },
      });
      if (completed.count !== 1) continue;
      failed++;
      log("error", "notification_failed", {
        id: candidate.id,
        kind: candidate.kind,
        attempt: candidate.attempts + 1,
        // The provider's status and code (e.g. whatsapp_400_132000), never the number or the message.
        error: lastError,
      });
    }
  }

  return { sent, failed };
}
