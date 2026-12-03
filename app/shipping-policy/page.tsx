import type { Metadata } from "next";
import { ContactLinks, PolicyPage, Section } from "@/components/shop/PolicyPage";
import { getBakeryInfo, tryCatalogSnapshot } from "@/lib/catalogData";
import { DEFAULT_DELIVERY_RULES } from "@/lib/deliveryRules";
import { formatINR } from "@/lib/format";

export const metadata: Metadata = {
  title: "Delivery policy · MakeYourCakes",
  description: "Where MakeYourCakes delivers, delivery times, and looking after your cake.",
};

const UPDATED = "3 December 2026";

/** Minutes as hours for prose: 120 -> "2", 90 -> "1.5". */
const hours = (m: number) => String(Math.round((m / 60) * 100) / 100);

/**
 * Delivery and pickup. The delivery times and fee are read from the catalogue's
 * delivery rules (admin Delivery rules form), never hard-coded. Where we deliver
 * is the admin's delivery locations (lib/coverage). The pickup and tracking
 * wording follows lib/orders' PICKUP_STATUS and the order page; the storage
 * advice is the docket's HANDLING block (lib/docket).
 */
export default async function ShippingPolicyPage() {
  const bakery = await getBakeryInfo();
  const r = (await tryCatalogSnapshot())?.deliveryRules ?? DEFAULT_DELIVERY_RULES;

  return (
    <PolicyPage
      bakery={bakery}
      eyebrow="Delivery"
      title="Delivery policy"
      intro={<>We deliver fresh cakes to parts of Hyderabad. We do not ship anywhere else, and collection from the bakery is not available at the moment. Last updated {UPDATED}.</>}
    >
      <Section title="Where we deliver">
        <p>
          We deliver to areas of Hyderabad within a set distance of our kitchens. Check your pincode
          on any cake page, and at checkout drop a pin on your address: we tell you straight away
          whether we can deliver there.
        </p>
      </Section>

      <Section title="Delivery times and charges">
        <ul>
          <li>We take orders {r.ordersFrom}–{r.ordersUntil}, every day.</li>
          <li>Ready-made cakes arrive in {hours(r.readyMinMinutes)}–{hours(r.readyMaxMinutes)} hours; custom cakes in {hours(r.customMinMinutes)}–{hours(r.customMaxMinutes)} hours.</li>
          <li>Every delivery arrives by {r.ordersUntil}, so &ldquo;as soon as possible&rdquo; is offered until {lastAsap(r.ordersUntil, Math.max(r.readyMaxMinutes, r.customMaxMinutes))}; after that, schedule a window.</li>
          <li>You can also schedule a {hours(r.windowMinutes)}-hour window up to {r.preorderDays} days ahead.</li>
          <li>Delivery is a flat {formatINR(r.feePaise)}, shown before you place the order and included in your total.</li>
        </ul>
      </Section>

      <Section title="Following your order">
        <p>
          Your order page shows each step as it happens: confirmed, in the kitchen, out for delivery,
          and delivered.
        </p>
      </Section>

      <Section title="Receiving your cake">
        <ul>
          <li>Please make sure someone is there to receive the cake during your delivery window, and keep the phone number on the order reachable.</li>
          <li>If our rider cannot reach anyone, we call the number on the order to arrange what to do.</li>
          <li>Check the cake when it arrives. If it is damaged or not what you ordered, see the cancellation and refund policy.</li>
        </ul>
      </Section>

      <Section title="Looking after your cake">
        <p>
          Put the cake in the fridge, in its box, as soon as it arrives. Take it out about 20 minutes
          before serving, and eat it within a day.
        </p>
      </Section>

      <Section title="Questions">
        <p>
          For anything about a delivery, call or email us on <ContactLinks bakery={bakery} /> with
          your order number.
        </p>
      </Section>
    </PolicyPage>
  );
}

/** The last minute an ASAP order can be placed and still arrive by the close. */
function lastAsap(until: string, maxMinutes: number): string {
  const [h, m] = until.split(":").map(Number);
  const t = Math.max(0, h * 60 + m - maxMinutes);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
