import { portalEvent } from "./portalNotifications";
import { ASSIGNMENT_TX, lockAssignments } from "./assignment";
import { refundCancelledOrder } from "./checkoutPayment";
import type { OrderStatus } from "@prisma/client";
import { db } from "./db";
import { outboxCreate } from "./notifications";
import { canTransition } from "./orders";
import { whatsappOrderStatus } from "./whatsappEvents";
import { queueOrderConfirmationEmail } from "./orderEmail";
import { issueInvoice } from "./invoiceNumber";

/**
 * The authoritative aggregate transition. Customer status, due-time freezing,
 * vendor withdrawal, histories, and notifications commit together.
 */
export async function applyStatusTransition(
  ref: string,
  to: OrderStatus,
  actorId: string | null,
  reason?: string | null,
): Promise<boolean> {
  const moved = await db.$transaction(async (tx) => {
    await lockAssignments(tx);
    const order = await tx.order.findUnique({
      where: { ref },
      select: {
        id: true,
        status: true,
        leadHours: true,
        requestedFor: true,
        currentAssignmentId: true,
        currentAssignment: {
          select: {
            id: true,
            status: true,
            vendorId: true,
            vendor: { select: { email: true, phone: true } },
          },
        },
      },
    });
    if (!order) return false;
    if (!canTransition(order.status, to)) return false;

    if (['out_for_delivery', 'delivered'].includes(to) && order.currentAssignment && order.currentAssignment.status !== 'handed_over') return false;
    const now = new Date();
    const minimumDue = new Date(now.getTime() + order.leadHours * 3_600_000);
    const dueAt = order.requestedFor ?? minimumDue;

    const data = {
      status: to,
      ...(to === "confirmed" ? { confirmedAt: now, dueAt } : {}),
      ...(to === "cancelled"
        ? {
            cancellationReason:
              reason?.trim().slice(0, 500) || "Cancelled by staff",
            currentAssignmentId: null,
          }
        : {}),
    };
    const changed = await tx.order.updateMany({
      where: { id: order.id, status: order.status },
      data,
    });
    if (changed.count !== 1) return false;

    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        fromStatus: order.status,
        toStatus: to,
        actorId,
      },
    });

    /* A "your order is confirmed" email still waiting in the outbox would now be
       wrong (e.g. auto-assignment found no bakery and cancelled it moments later). */
    if (to === "cancelled")
      await tx.notificationOutbox.updateMany({
        where: { orderId: order.id, channel: "email", status: { in: ["pending", "failed"] } },
        data: { status: "failed", attempts: 8, lastError: "order_cancelled" },
      });
    if (to === "cancelled")
      await tx.vendorOrder.updateMany({
        where: { orderId: order.id, assignmentStatus: "PENDING" },
        data: { assignmentStatus: "CANCELLED", status: "withdrawn" },
      });
    if (to === "cancelled" && order.currentAssignment) {
      const assignment = order.currentAssignment;
      await tx.vendorOrder.update({
        where: { id: assignment.id },
        data: {
          status: "withdrawn",
          assignmentStatus: "CANCELLED",
          withdrawnAt: now,
        },
      });
      await tx.vendorOrderEvent.create({
        data: {
          vendorOrderId: assignment.id,
          fromStatus: assignment.status,
          toStatus: "withdrawn",
          actorId,
          reason: reason?.trim().slice(0, 500) || "Customer order cancelled",
        },
      });
      await tx.notificationOutbox.create({
        data: outboxCreate({
          orderId: order.id,
          vendorId: assignment.vendorId,
          kind: "order_cancelled",
          destination: assignment.vendor.email ?? assignment.vendor.phone,
          dedupeKey: `order:${order.id}:cancelled:vendor:${assignment.vendorId}`,
          payload: { ref, reason: reason?.trim() || "Cancelled by staff" },
        }),
      });
    }

    await tx.notificationOutbox.create({
      data: outboxCreate({
        orderId: order.id,
        kind: to === "cancelled" ? "order_cancelled" : "status_changed",
        dedupeKey: `order:${order.id}:status:${to}`,
        payload: {
          ref,
          from: order.status,
          to,
          dueAt: to === "confirmed" ? dueAt.toISOString() : null,
        },
      }),
    });

    if (to === "confirmed") {
      await issueInvoice(tx, order.id, now);
      await queueOrderConfirmationEmail(tx, order.id);
    }
    await whatsappOrderStatus(tx, { orderId: order.id, to, vendorId: order.currentAssignment?.vendorId, vendorPhone: order.currentAssignment?.vendor.phone, reason: reason?.trim() || null });

    await portalEvent(tx, { key: `order:${order.id}:${to}`, vendorId: order.currentAssignment?.vendorId, orderRef: ref, title: to.replaceAll('_', ' '), message: `${ref}: ${to.replaceAll('_', ' ')}` });
    return true;
  }, ASSIGNMENT_TX);
  // After the commit, and never inside it: Razorpay is not part of the transaction.
  if (moved && to === "cancelled") await refundCancelledOrder(ref);
  return moved;
}
