import { requireAdmin } from "@/lib/auth";
import { readDeliverySettings } from "@/lib/catalogData";
import { db, hasDatabase, NO_DATABASE_MESSAGE } from "@/lib/db";
import { DEFAULT_DELIVERY_RULES, type DeliveryRules } from "@/lib/deliveryRules";
import { Notice, PageHeader } from "@/components/admin/ui";
import {
  AddLocation, AddZone, ClosedDays, LocationRow, DeliveryRulesForm, MinOrderForm, ZoneRow,
  type ClosedDayData, type SlotRowData, type ZoneRowData,
} from "./DeliveryForms";

/**
 * What we promise, and how far it reaches.
 *
 * Two halves that only make sense beside each other: a slot says how long
 * something takes, a zone says who can have it. Express can be four hours on
 * this page and unreachable in half the city on the same page, and seeing both
 * at once is what stops that being a surprise — so each slot prints the zones
 * that actually offer it, and a slot no zone lists says so out loud.
 *
 * Whether a slot is offered at all is not here. That is availability, it lives
 * on the catalogue page beside every other option's availability, and one
 * switch in two places is how the two come to disagree.
 */

export const dynamic = "force-dynamic";

export default async function DeliveryAdmin() {
  await requireAdmin();
  if (!hasDatabase()) {
    return (
      <Notice tone="warn">{NO_DATABASE_MESSAGE}</Notice>
    );
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [slotRows, zoneRows, settings, ruleRow, blackouts, locations] = await Promise.all([
    db.catalogOption.findMany({
      where: { category: "delivery" },
      orderBy: { sortOrder: "asc" },
    }),
    db.deliveryZone.findMany({ orderBy: { sortOrder: "asc" } }),
    db.pricingSettings.findUnique({ where: { id: "singleton" } }),
    readDeliverySettings(),
    db.fulfillmentBlackout.findMany({
      where: { date: { gte: new Date(`${today}T00:00:00.000Z`) } },
      orderBy: { date: "asc" },
    }),
    db.deliveryLocation.findMany({
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, latitude: true, longitude: true, radiusKm: true, isActive: true },
    }),
  ]);
  const activeLocations = locations.filter((l) => l.isActive).length;
  const wholeCity = process.env.SERVICE_AREA === "hyderabad";

  /* One row per date: a day is closed for delivery and pickup together. */
  const closedDays: ClosedDayData[] = [
    ...new Map(blackouts.map((b) => {
      const date = b.date.toISOString().slice(0, 10);
      const label = new Intl.DateTimeFormat("en-GB", {
        weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
      }).format(b.date);
      return [date, { date, label, reason: b.reason }] as const;
    })).values(),
  ];

  const slots: SlotRowData[] = slotRows.map((s) => ({
    id: s.id,
    value: s.value,
    name: s.name,
    priceInputPaise: s.priceInputPaise,
    leadHours: s.leadHours ?? 0,
    dailyCapacity: s.dailyCapacity,
    cutoffHours: s.cutoffHours,
    slotWindow: s.slotWindow ?? "",
    slotNote: s.slotNote ?? "",
    isAvailable: s.isAvailable,
  }));

  const zones: ZoneRowData[] = zoneRows.map((z) => ({
    id: z.id,
    name: z.name,
    pincodeFrom: z.pincodeFrom,
    pincodeTo: z.pincodeTo,
    extraHours: z.extraHours,
    slots: z.slots,
    isActive: z.isActive,
  }));

  const rules: DeliveryRules = ruleRow ?? DEFAULT_DELIVERY_RULES;

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        title="Delivery"
        blurb="Windows, and how far they reach. A lead time here is the promise the builder quotes and the clock the board measures lateness against, so shortening one shortens what the kitchen has agreed to. Orders already placed keep the lead time they were quoted."
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-a-item">Delivery rules</h2>
        <DeliveryRulesForm rules={rules} />
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 className="text-a-item">Delivery locations</h2>
          <p className="font-a-mono text-a-meta text-a-muted">
            {activeLocations} delivering · {locations.length} total
          </p>
        </div>
        {wholeCity ? (
          <Notice tone="warn">
            SERVICE_AREA=hyderabad is set, so every pin in Hyderabad can order delivery and these radii are not enforced. Set SERVICE_AREA=off to deliver only within them.
          </Notice>
        ) : activeLocations === 0 ? (
          <Notice tone="warn">
            No location is delivering, so every delivery is refused at checkout unless a partner bakery covers the pin. Pickup still works.
          </Notice>
        ) : null}
        {locations.length > 0 && (
          <ul className="rounded-a border border-a-line bg-a-surface">
            {locations.map((l) => (
              <LocationRow key={l.id} location={l} />
            ))}
          </ul>
        )}
        <p className="max-w-prose font-a-sans text-a-small leading-relaxed text-a-muted">
          Checkout takes a delivery pin only if it is within the radius of a location that is delivering, measured in a straight line.
          Paste coordinates, or a full Google Maps link that shows them. Short share links do not carry coordinates.
        </p>
        <AddLocation />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-a-item">Closed days</h2>
        <ClosedDays days={closedDays} today={today} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-a-item">Minimum order</h2>
        <MinOrderForm minOrderPaise={settings?.minOrderPaise ?? 0} />
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 className="text-a-item">Zones</h2>
          <p className="font-a-mono text-a-meta text-a-muted">
            {zones.filter((z) => z.isActive).length} delivering · {zones.length} total
          </p>
        </div>

        {zones.length === 0 ? (
          <p className="rounded-a border border-a-line bg-a-surface px-4 py-3.5 text-a-body leading-snug text-a-muted">
            No zones. With none set up the site falls back to the map it shipped
            with rather than refusing every pincode — add one below to take over.
          </p>
        ) : (
          <ul className="rounded-a border border-a-line bg-a-surface">
            {zones.map((z) => (
              <ZoneRow key={z.id} zone={z} slots={slots} />
            ))}
          </ul>
        )}

        <p className="max-w-prose font-a-sans text-a-small leading-relaxed text-a-muted">
          A pincode in no zone is refused at the builder, before anybody spends
          ten minutes designing a cake we cannot get to them. Ranges are
          inclusive and are checked in the order shown.
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-a-item">Add a zone</h2>
        <AddZone slots={slots} />
      </section>
    </div>
  );
}
