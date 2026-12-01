import "server-only";
import { getCatalogSnapshot } from "./catalogData";
import { earliestCustomDue, type CustomRequestInput } from "./customRules";
import { db } from "./db";
import { checkDeliveryServiceability } from "./delivery";
import { checkChoice } from "./deliveryRules";

/**
 * The checks a new request must pass, from the website or the admin: delivery area, date and window, closed days.
 * `quotedNow`: the admin prices it on the spot, so it need not wait for the admin's reply deadline.
 */
export async function checkCustomRequest(input: CustomRequestInput, { quotedNow = false } = {}): Promise<{ ok: true; dueAt: Date } | { ok: false; field: "address" | "dueAt"; message: string }> {
  const catalog = await getCatalogSnapshot();
  if (!checkDeliveryServiceability({ postalCode: input.address.pincode }, catalog).serviceable) return { ok: false, field: "address", message: "We don't deliver there yet" };
  const now = new Date();
  const verdict = checkChoice({ slot: "scheduled", date: input.dueDate, window: input.dueWindow }, now, "custom", catalog.deliveryRules);
  if (!verdict.ok) return { ok: false, field: "dueAt", message: verdict.message };
  // Otherwise a night request could pick a morning window that is too soon to quote by the time we open.
  if (verdict.dueAt < earliestCustomDue(now, catalog.deliveryRules, { quotedNow }))
    return { ok: false, field: "dueAt", message: "That window is too soon for us to price and bake — choose a later one." };
  // Same date convention as placeOrder's blackout check.
  if (await db.fulfillmentBlackout.findUnique({ where: { date_method: { date: new Date(`${input.dueDate}T00:00:00.000Z`), method: "delivery" } } }))
    return { ok: false, field: "dueAt", message: "We're closed that day." };
  return { ok: true, dueAt: verdict.dueAt };
}
