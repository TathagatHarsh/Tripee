import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const findFirst = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const queueWhatsApp = vi.hoisted(() => vi.fn());
vi.mock("../lib/db", () => ({ db: { notificationOutbox: { findFirst, update } } }));
vi.mock("../lib/whatsappMessages", async (orig) => ({ ...(await orig<object>()), queueWhatsApp }));

import { markDeliveryFailed } from "../lib/whatsappEvents";

const row = (name: string) => ({ id: "n1", destination: "919800000000", orderId: "o1", customRequestId: null, order: { ref: "MC-1" }, customRequest: null, payload: { type: "template", name } });

describe("markDeliveryFailed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("WHATSAPP_ADMIN_NUMBERS", "9000000001");
  });

  it("asks the admins to call when an order message is lost", async () => {
    findFirst.mockResolvedValue(row("customer_order_confirmed_v2"));
    await markDeliveryFailed("wamid.1", 131026);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "failed" }) }));
    expect(queueWhatsApp).toHaveBeenCalledTimes(1);
  });

  it("marks the delivered thank-you failed but does not ask anyone to call: the cake has arrived", async () => {
    findFirst.mockResolvedValue(row("customer_order_delivered_v2"));
    await markDeliveryFailed("wamid.2", 131049);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ lastError: "whatsapp_delivery_failed_131049" }) }));
    expect(queueWhatsApp).not.toHaveBeenCalled();
  });
});
