import { isCovered } from "@/lib/coverage";
import { couponProblem, lookupCoupon } from "@/lib/couponData";
import type { Receipt } from "@/lib/orderReceipt";
import type { Prisma } from "@prisma/client";
import { cakesBySlug } from "@/lib/cakeData";
import {
  CATALOG_UNAVAILABLE_MESSAGE,
  tryCatalogSnapshot,
} from "@/lib/catalogData";
import {
  asBasketBody,
  CheckoutRequest,
  type BasketReview,
  nameOk,
  normalizeName,
  normalizePhone,
  phoneOk,
  reviewBasket,
  checkoutIntent,
} from "@/lib/checkout";
import { db, hasDatabase, NO_DATABASE_MESSAGE } from "@/lib/db";
import { log } from "@/lib/log";
import { scheduleVerdict, slotWindow } from "@/lib/scheduling";
import { cakeKindOf, checkChoice, choiceFromFulfillment, istDate, windowForPaid } from "@/lib/deliveryRules";
import { BUILDER_ENABLED } from "@/lib/flags";
import { phoneProblem } from "@/lib/phoneVerify";
import { PICKUP_OPEN, resolveSlot } from "@/lib/delivery";

/**
 * Everything a checkout request has to get past before money or an order is
 * involved. `/api/orders` and `/api/payments/intent` both run it, so the two
 * cannot disagree about what a valid basket is. Next route files may only export
 * handlers, which is why this lives here rather than in the route.
 */

export const CREATED = {
  id: true,
  ref: true,
  totalPaise: true,
  productSubtotalPaise: true,
  deliveryFeePaise: true,
  discountPaise: true,
  couponCode: true,
  customerName: true,
  customerPhone: true,
  deliverySlot: true,
  leadHours: true,
  requestedFor: true,
  requestedWindow: true,
  fulfillmentMethod: true,
  addressLine1: true,
  addressLine2: true,
  landmark: true,
  city: true,
  state: true,
  pincode: true,
  deliveryLocation: true,
  cakes: { orderBy: { position: "asc" }, select: { cakeName: true, variantLabel: true } },
  dueAt: true,
  createdAt: true,
  paymentStatus: true,
  razorpayPaymentId: true,
} satisfies Prisma.OrderSelect;

export type CreatedOrder = Prisma.OrderGetPayload<{ select: typeof CREATED }>;
export type SuccessfulReview = Extract<BasketReview, { ok: true }>;

export async function payloadHash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function asJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export function responseFor(order: CreatedOrder) {
  const subtotal = order.productSubtotalPaise + order.deliveryFeePaise - order.discountPaise;
  const items: { name: string; variant: string; qty: number }[] = [];
  for (const cake of order.cakes) {
    const name = cake.cakeName ?? "Cake";
    const variant = cake.variantLabel ?? "";
    const item = items.find(item => item.name === name && item.variant === variant);
    if (item) item.qty++;
    else items.push({ name, variant, qty: 1 });
  }
  return {
    order: {
      ref: order.ref, totalPaise: order.totalPaise,
      date: order.requestedFor ? new Date(order.requestedFor.getTime() + 19800000).toISOString().slice(0, 10) : null,
      window: order.requestedWindow ?? "",
      method: order.fulfillmentMethod,
      address: order.fulfillmentMethod === "pickup" ? "Bakery pickup" : (
        order.deliveryLocation && typeof order.deliveryLocation === "object" &&
        "formattedAddress" in order.deliveryLocation && typeof order.deliveryLocation.formattedAddress === "string"
          ? order.deliveryLocation.formattedAddress
          : [order.addressLine1, order.addressLine2, order.landmark, order.city, order.state, order.pincode].filter(Boolean).join(", ")
      ),
      items,
      payment: order.paymentStatus === "paid" && order.razorpayPaymentId
        ? { id: order.razorpayPaymentId, paise: order.totalPaise }
        : null,
    } satisfies Receipt,
    orders: [{ ref: order.ref, totalPaise: order.totalPaise }],
    orderId: order.ref,
    totalPaise: order.totalPaise,
    subtotalPaise: subtotal,
    gstPaise: order.totalPaise - subtotal,
    productSubtotalPaise: order.productSubtotalPaise,
    deliveryFeePaise: order.deliveryFeePaise,
    discountPaise: order.discountPaise,
    couponCode: order.couponCode,
  };
}

export type Checked = {
  body: CheckoutRequest;
  hash: string;
  customerName: string;
  customerPhone: string;
  review: SuccessfulReview;
  requestedFor: Date;
  dueAt: Date;
  requestedWindow: string;
};

export type Validation =
  | { kind: "problem"; response: Response }
  | { kind: "replay"; order: CreatedOrder }
  | { kind: "checked"; checked: Checked };

/**
 * `raw` is the parsed JSON body; the cross-site check, rate limit and JSON
 * parsing stay in each route. `traceId` only labels the 400 and the log line,
 * so a route that has one passes it and the response header does not change.
 * `paid`: a payment proof came with the request (the browser's confirm or
 * payment recovery), so its basket already passed the intent's check, possibly
 * before the legacy slots were retired; those still complete.
 */
export async function validateCheckout(
  raw: unknown,
  traceId: string = crypto.randomUUID(),
  paid = false,
): Promise<Validation> {
  const problem = (response: Response): Validation => ({ kind: "problem", response });

  if (!hasDatabase()) {
    return problem(
      Response.json({ error: NO_DATABASE_MESSAGE }, { status: 503 }),
    );
  }

  const parsed = CheckoutRequest.safeParse(asBasketBody(raw));
  if (!parsed.success) {
    return problem(
      Response.json(
        { error: "That order couldn't be read.", code: "invalid_request" },
        { status: 400, headers: { "x-request-id": traceId } },
      ),
    );
  }

  const body = parsed.data;
  if (!BUILDER_ENABLED && body.items.some(item => item.config)) {
    return problem(Response.json({ error: "Custom cakes are not available yet. Choose a cake from the shop.", code: "builder_unavailable" }, { status: 422 }));
  }
  const customerName = normalizeName(body.customerName);
  const customerPhone = normalizePhone(body.customerPhone);
  if (!nameOk(customerName)) {
    return problem(
      Response.json(
        { error: "We need a name for the order.", field: "customerName" },
        { status: 400 },
      ),
    );
  }
  if (!phoneOk(customerPhone)) {
    return problem(
      Response.json(
        {
          error: "We need a 10-digit mobile number to confirm the order.",
          field: "customerPhone",
        },
        { status: 400 },
      ),
    );
  }
  const phoneRefusal = await phoneProblem(customerPhone, paid);
  if (phoneRefusal) return problem(phoneRefusal);

  // Recover a committed order before checking mutable prices, availability or time.
  // The transaction repeats this check under a lock for concurrent first requests.
  const hash = await payloadHash(checkoutIntent(body));
  try {
    const previous = await db.checkoutAttempt.findUnique({
      where: { id: body.idempotencyKey },
      include: { order: { select: CREATED } },
    });
    if (previous && previous.payloadHash !== hash) {
      return problem(
        Response.json(
          {
            error: "This checkout attempt belongs to different order details.",
            code: "idempotency_conflict",
          },
          { status: 409 },
        ),
      );
    }
    if (previous?.status === "completed" && previous.order) {
      return { kind: "replay", order: previous.order };
    }
  } catch (error) {
    log("error", "checkout_recovery_failed", { traceId, error: String(error) });
    return problem(
      Response.json(
        {
          error:
            "We couldn't verify this checkout attempt. Please retry with the same details.",
          code: "recovery_unavailable",
        },
        { status: 503 },
      ),
    );
  }

  const catalog = await tryCatalogSnapshot();
  if (!catalog) {
    return problem(
      Response.json(
        { error: CATALOG_UNAVAILABLE_MESSAGE, code: "catalog_unavailable" },
        { status: 503 },
      ),
    );
  }

  if (!PICKUP_OPEN && (body.fulfillment.method === "pickup" || body.fulfillment.slot === "pickup")) {
    return problem(
      Response.json(
        {
          error: "Pickup is not available right now. Please choose delivery.",
          code: "pickup_unavailable",
          field: "method",
        },
        { status: 422 },
      ),
    );
  }

  const scheduleProblem = (error: string | null) =>
    problem(
      Response.json(
        { error, code: "schedule_unavailable", field: "requestedDate" },
        { status: 422 },
      ),
    );
  let when: { requestedFor: Date; dueAt: Date; requestedWindow: string };
  const choice = choiceFromFulfillment(body.fulfillment);
  if (choice) {
    const now = new Date();
    // Spec: timing is checked before Razorpay; after payment only a malformed choice is refused.
    const verdict = (paid ? windowForPaid : checkChoice)(choice, now, cakeKindOf(body.items), catalog.deliveryRules);
    if (!verdict.ok) return scheduleProblem(verdict.message);
    // ASAP's date is not the customer's to pick; it must be today's, which is what the blackout check reads.
    if (!paid && choice.slot === "asap" && body.fulfillment.requestedDate !== istDate(now))
      return scheduleProblem("Choose a delivery time again.");
    when = { requestedFor: verdict.requestedFor, dueAt: verdict.dueAt, requestedWindow: verdict.window };
  } else if (body.fulfillment.method === "delivery" && !paid) {
    return problem(
      Response.json(
        {
          error: "That delivery option has changed. Choose a delivery time again.",
          code: "slot_retired",
          field: "slot",
        },
        { status: 422 },
      ),
    );
  } else {
    const slotInfo = resolveSlot(body.fulfillment.slot, body.fulfillment.pincode, catalog);
    const schedule = scheduleVerdict(body.fulfillment.requestedDate, slotInfo);
    // Spec: after payment nothing is checked again; a paid legacy attempt is refused only for a malformed date.
    const dateValid = !Number.isNaN(schedule.requestedFor.getTime());
    if (!schedule.ok && !(paid && dateValid)) return scheduleProblem(schedule.message);
    when = { requestedFor: schedule.requestedFor, dueAt: schedule.requestedFor, requestedWindow: slotWindow(slotInfo) };
  }

  const items = body.items.map((item) => {
    if (item.cakeSlug) {
      return {
        ...item,
        choices: {
          ...item.choices!,
          delivery: body.fulfillment.slot,
          pincode:
            body.fulfillment.method === "delivery"
              ? body.fulfillment.pincode
              : undefined,
        },
      };
    }
    if (!item.config) return item;
    const config = {
      ...item.config,
      delivery: body.fulfillment.slot,
      pincode:
        body.fulfillment.method === "delivery"
          ? body.fulfillment.pincode
          : undefined,
    };
    if (body.fulfillment.method === "pickup") delete config.pincode;
    return { ...item, config };
  });

  const cakes = await cakesBySlug(
    items
      .map((item) => item.cakeSlug)
      .filter((slug): slug is string => Boolean(slug)),
  );
  const found = await lookupCoupon(body.couponCode, { paid });
  if (!found.ok) return problem(couponProblem(found.message));
  const review = reviewBasket(items, catalog, cakes, { paid, coupon: found.coupon });
  if (!review.ok) {
    const { status, ...rest } = review.problem;
    return problem(
      Response.json({ error: rest.message, ...rest }, { status }),
    );
  }

  if (
    body.quotedOrderTotalPaise !== undefined &&
    body.quotedOrderTotalPaise !== review.totalPaise
  ) {
    return problem(
      Response.json(
        {
          error:
            "The order total has changed. Review the updated price before placing your order.",
          code: "price_changed",
        },
        { status: 409 },
      ),
    );
  }

  const slot = review.quotes[0]?.slot;
  if (!slot?.available) {
    return problem(
      Response.json(
        {
          error: "That fulfillment slot is not available.",
          code: "delivery_unavailable",
        },
        { status: 422 },
      ),
    );
  }
  /* The pincode zone says we deliver to the area; this says a bakery actually
     reaches the pin. Without it an order can be taken that nobody can make. */
  const pin = body.fulfillment.location;
  if (body.fulfillment.method === "delivery" && pin && !(await isCovered(pin))) {
    return problem(
      Response.json(
        { error: "We don't deliver here yet.", code: "not_serviceable" },
        { status: 422 },
      ),
    );
  }

  return {
    kind: "checked",
    checked: {
      body,
      hash,
      customerName,
      customerPhone,
      review,
      ...when,
    },
  };
}
