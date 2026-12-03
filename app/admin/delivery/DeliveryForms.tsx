"use client";

import { useActionState, useRef, useState } from "react";
import {
  addClosedDay, addLocation, addZone, deleteLocation, deleteZone, reopenDay, saveDeliveryRules, saveDeliverySlot,
  saveLocation, saveMinOrder, saveZone,
  type ActionResult,
} from "../actions";
import { aBtn, aField, aMonoField } from "@/components/admin/ui";
import type { DeliveryRules } from "@/lib/deliveryRules";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";

const rupees = (paise: number) => (paise / 100).toFixed(2).replace(/\.00$/, "");

export interface SlotRowData {
  id: string;
  value: string;
  name: string;
  priceInputPaise: number;
  leadHours: number;
  dailyCapacity: number | null;
  cutoffHours: number | null;
  slotWindow: string;
  slotNote: string;
  isAvailable: boolean;
}

export interface ZoneRowData {
  id: string;
  name: string;
  pincodeFrom: number;
  pincodeTo: number;
  extraHours: number;
  slots: string[];
  isActive: boolean;
}

function Status({ result }: { result: ActionResult | undefined }) {
  if (!result) return null;
  return (
    <p role="status" className={`font-a-mono text-a-meta ${result.ok ? "text-a-accent-ink" : "text-a-bad-ink"}`}>
      {result.message}
    </p>
  );
}

/**
 * One delivery slot: what it costs, how long it takes, and what it promises.
 *
 * The window and the note are wide text inputs rather than time pickers,
 * because the true answer is a sentence — "order by 18:00 the previous day" is
 * a cutoff and its consequence at once, and a pair of time fields would keep
 * the half that is easy to store and lose the half worth reading.
 */
export function SlotRow({ slot, offeredIn }: { slot: SlotRowData; offeredIn: string }) {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(
    saveDeliverySlot,
    undefined,
  );

  return (
    <li className={`border-b border-a-line last:border-0 ${slot.isAvailable ? "" : "bg-a-sunken"}`}>
      <form action={formAction} className="flex flex-col gap-3 px-4 py-4">
        <input type="hidden" name="id" value={slot.id} />

        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="font-a-mono text-a-item font-medium">{slot.name}</h3>
          <span className="font-a-mono text-a-meta text-a-faint">{slot.value}</span>
        </div>

        {!slot.isAvailable && (
          <p className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-bad-ink">
            Withdrawn on the catalogue page — customers cannot choose this slot.
          </p>
        )}

        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <label className="flex items-baseline gap-2">
            <span className="font-a-mono text-a-small text-a-muted">Fee</span>
            <span className="font-a-mono text-a-body text-a-muted" aria-hidden="true">₹</span>
            <input
              name="fee"
              defaultValue={rupees(slot.priceInputPaise)}
              inputMode="decimal"
              className={aMonoField("w-24 text-right")}
            />
          </label>

          <label className="flex items-baseline gap-2">
            <span className="font-a-mono text-a-small text-a-muted">Lead time</span>
            <input
              name="leadHours"
              defaultValue={String(slot.leadHours)}
              inputMode="numeric"
              className={aMonoField("w-20 text-right")}
            />
            <span className="font-a-mono text-a-small text-a-muted">hours</span>
          </label>

          <label className="flex items-baseline gap-2">
            <span className="font-a-mono text-a-small text-a-muted">Daily capacity</span>
            <input
              name="dailyCapacity"
              defaultValue={slot.dailyCapacity ?? ""}
              inputMode="numeric"
              className={aMonoField("w-20 text-right")}
              aria-label="Daily cake capacity"
            />
            <span className="font-a-mono text-a-small text-a-muted">cakes</span>
          </label>

          <label className="flex items-baseline gap-2">
            <span className="font-a-mono text-a-small text-a-muted">Cutoff</span>
            <input
              name="cutoffHours"
              defaultValue={slot.cutoffHours ?? ""}
              inputMode="numeric"
              className={aMonoField("w-20 text-right")}
              aria-label="Cutoff hours"
            />
            <span className="font-a-mono text-a-small text-a-muted">hours before</span>
          </label>
        </div>

        <label className="flex flex-col gap-1">
          <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">
            When it arrives
          </span>
          <input
            name="slotWindow"
            defaultValue={slot.slotWindow}
            maxLength={120}
            className={aField("w-full")}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">
            The catch, and the cutoff
          </span>
          <input
            name="slotNote"
            defaultValue={slot.slotNote}
            maxLength={200}
            className={aField("w-full")}
          />
        </label>

        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" disabled={pending} className={aBtn("secondary", "md")}>
            {pending ? "Saving" : "Save slot"}
          </button>
          <Status result={result} />
          <p className="font-a-sans text-a-meta text-a-muted">
            Offered in: {offeredIn || "no zone — nobody can pick this"}
          </p>
        </div>
      </form>
    </li>
  );
}

function SlotChecks({ options, checked }: { options: SlotRowData[]; checked: string[] }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">
        Slots this zone can take
      </legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-1.5 font-a-mono text-a-small">
            <input
              type="checkbox"
              name="slots"
              value={o.value}
              defaultChecked={checked.includes(o.value)}
              className="size-4 accent-ink"
            />
            {o.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ZoneFields({ zone }: { zone?: ZoneRowData }) {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-3">
      <label className="flex flex-col gap-1">
        <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">Name</span>
        <input name="name" defaultValue={zone?.name ?? ""} maxLength={60} className={aField("w-56")} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">
          Pincodes from
        </span>
        <input
          name="pincodeFrom"
          defaultValue={zone ? String(zone.pincodeFrom) : ""}
          inputMode="numeric"
          placeholder="500001"
          className={aMonoField("w-28")}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">to</span>
        <input
          name="pincodeTo"
          defaultValue={zone ? String(zone.pincodeTo) : ""}
          inputMode="numeric"
          placeholder="500099"
          className={aMonoField("w-28")}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">
          Extra rider time
        </span>
        <span className="flex items-baseline gap-2">
          <input
            name="extraHours"
            defaultValue={zone ? String(zone.extraHours) : "0"}
            inputMode="numeric"
            className={aMonoField("w-20 text-right")}
          />
          <span className="font-a-mono text-a-small text-a-muted">hours</span>
        </span>
      </label>
    </div>
  );
}

export function ZoneRow({ zone, slots }: { zone: ZoneRowData; slots: SlotRowData[] }) {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(
    saveZone,
    undefined,
  );
  const deleteRef = useRef<HTMLFormElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <li className={`border-b border-a-line last:border-0 ${zone.isActive ? "" : "bg-a-sunken"}`}>
      <div className="flex flex-col gap-3 px-4 py-4">
        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="id" value={zone.id} />
          <ZoneFields zone={zone} />
          <SlotChecks options={slots} checked={zone.slots} />

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 font-a-mono text-a-small">
              <input
                type="checkbox"
                name="isActive"
                defaultChecked={zone.isActive}
                className="size-4 accent-ink"
              />
              Delivering here
            </label>
            <button type="submit" disabled={pending} className={aBtn("secondary", "md")}>
              {pending ? "Saving" : "Save zone"}
            </button>
            <Status result={result} />
          </div>
        </form>

        <form ref={deleteRef} action={deleteZone}>
          <input type="hidden" name="id" value={zone.id} />
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex min-h-11 items-center font-a-mono text-a-meta text-a-muted underline-offset-4 hover:text-a-bad-ink hover:underline"
          >
            Delete this zone
          </button>
        </form>
        <ConfirmDialog
          open={confirmDelete}
          title={`Delete ${zone.name}?`}
          body="Customers in these pincodes will not be able to order delivery until a zone covers them again. To pause it instead, untick Delivering here."
          confirmLabel="Delete zone"
          onConfirm={() => { setConfirmDelete(false); deleteRef.current?.requestSubmit(); }}
          onCancel={() => setConfirmDelete(false)}
        />
      </div>
    </li>
  );
}

export function AddZone({ slots }: { slots: SlotRowData[] }) {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(
    addZone,
    undefined,
  );

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-a border border-a-line bg-a-surface px-4 py-4">
      <ZoneFields />
      <SlotChecks options={slots} checked={["asap", "scheduled", "pickup"]} />
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className={aBtn("primary", "md")}>
          {pending ? "Adding" : "Add zone"}
        </button>
        <Status result={result} />
      </div>
    </form>
  );
}

export interface LocationRowData {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusKm: number;
  isActive: boolean;
}

function LocationFields({ location }: { location?: LocationRowData }) {
  const label = "font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted";
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-3">
      <label className="flex flex-col gap-1">
        <span className={label}>Name</span>
        <input name="name" defaultValue={location?.name ?? ""} maxLength={60} required className={aField("w-56")} />
      </label>
      <label className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={label}>Coordinates or Google Maps link</span>
        <input
          name="point"
          defaultValue={location ? `${location.latitude}, ${location.longitude}` : ""}
          placeholder="17.535976, 78.481781"
          required
          className={aMonoField("w-full min-w-56")}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className={label}>Delivers within</span>
        <span className="flex items-baseline gap-2">
          <input
            name="radiusKm"
            defaultValue={location ? String(location.radiusKm) : "5"}
            inputMode="decimal"
            required
            className={aMonoField("w-20 text-right")}
          />
          <span className="font-a-mono text-a-small text-a-muted">km</span>
        </span>
      </label>
    </div>
  );
}

export function LocationRow({ location }: { location: LocationRowData }) {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(
    saveLocation,
    undefined,
  );
  const deleteRef = useRef<HTMLFormElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const map = `https://www.google.com/maps?q=${location.latitude},${location.longitude}`;

  return (
    <li className={`border-b border-a-line last:border-0 ${location.isActive ? "" : "bg-a-sunken"}`}>
      <div className="flex flex-col gap-3 px-4 py-4">
        <form action={formAction} className="flex flex-col gap-3">
          <input type="hidden" name="id" value={location.id} />
          <LocationFields location={location} />
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 font-a-mono text-a-small">
              <input type="checkbox" name="isActive" defaultChecked={location.isActive} className="size-4 accent-ink" />
              Delivering from here
            </label>
            <button type="submit" disabled={pending} className={aBtn("secondary", "md")}>
              {pending ? "Saving" : "Save location"}
            </button>
            <a href={map} target="_blank" rel="noreferrer" className="font-a-mono text-a-meta text-a-muted underline underline-offset-4">
              View on map
            </a>
            <Status result={result} />
          </div>
        </form>

        <form ref={deleteRef} action={deleteLocation}>
          <input type="hidden" name="id" value={location.id} />
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex min-h-11 items-center font-a-mono text-a-meta text-a-muted underline-offset-4 hover:text-a-bad-ink hover:underline"
          >
            Delete this location
          </button>
        </form>
        <ConfirmDialog
          open={confirmDelete}
          title={`Delete ${location.name}?`}
          body="Customers who only this location reaches will not be able to order delivery. To pause it instead, untick Delivering from here."
          confirmLabel="Delete location"
          onConfirm={() => { setConfirmDelete(false); deleteRef.current?.requestSubmit(); }}
          onCancel={() => setConfirmDelete(false)}
        />
      </div>
    </li>
  );
}

export function AddLocation() {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(
    addLocation,
    undefined,
  );
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-a border border-a-line bg-a-surface px-4 py-4">
      <LocationFields />
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className={aBtn("primary", "md")}>
          {pending ? "Adding" : "Add location"}
        </button>
        <Status result={result} />
      </div>
    </form>
  );
}

export function MinOrderForm({ minOrderPaise }: { minOrderPaise: number }) {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(
    saveMinOrder,
    undefined,
  );

  return (
    <form
      action={formAction}
      className="flex flex-wrap items-center gap-4 rounded-a border border-a-line bg-a-surface px-4 py-4"
    >
      <label className="flex items-baseline gap-2">
        <span className="font-a-mono text-a-small text-a-muted">Smallest order we take</span>
        <span className="font-a-mono text-a-body text-a-muted" aria-hidden="true">₹</span>
        <input
          name="minOrder"
          defaultValue={rupees(minOrderPaise)}
          inputMode="decimal"
          className={aMonoField("w-24 text-right")}
        />
      </label>
      <button type="submit" disabled={pending} className={aBtn("secondary", "md")}>
        {pending ? "Saving" : "Save"}
      </button>
      <Status result={result} />
      <p className="w-full font-a-sans text-a-meta leading-relaxed text-a-muted">
        Before GST. Zero means no minimum, which is what this shipped with.
      </p>
    </form>
  );
}

export function DeliveryRulesForm({ rules }: { rules: DeliveryRules }) {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(
    saveDeliveryRules,
    undefined,
  );
  const hours = (minutes: number) => String(minutes / 60);
  const field = (label: string, name: string, defaultValue: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="flex flex-col gap-1">
      <span className="font-a-mono text-a-small text-a-muted">{label}</span>
      <input name={name} defaultValue={defaultValue} className={aMonoField("w-28")} {...props} />
    </label>
  );
  const hoursField = (label: string, name: string, minutes: number) =>
    field(label, name, hours(minutes), { type: "number", min: 0.5, max: 24, step: 0.5, required: true });

  return (
    <form
      action={formAction}
      className="flex flex-col gap-4 rounded-a border border-a-line bg-a-surface px-4 py-4"
    >
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        {field("Delivery fee (₹)", "fee", rupees(rules.feePaise), { inputMode: "decimal", required: true })}
        {field("Orders open", "ordersFrom", rules.ordersFrom, { type: "time", required: true })}
        {field("Orders close", "ordersUntil", rules.ordersUntil, { type: "time", required: true })}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        {hoursField("Ready-made min (hours)", "readyMin", rules.readyMinMinutes)}
        {hoursField("Ready-made max (hours)", "readyMax", rules.readyMaxMinutes)}
        {hoursField("Custom min (hours)", "customMin", rules.customMinMinutes)}
        {hoursField("Custom max (hours)", "customMax", rules.customMaxMinutes)}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <label className="flex flex-col gap-1">
          <span className="font-a-mono text-a-small text-a-muted">Window length</span>
          <select name="windowMinutes" defaultValue={String(rules.windowMinutes)} className={aMonoField("w-28")}>
            <option value="60">1 hour</option>
            <option value="120">2 hours</option>
            <option value="180">3 hours</option>
          </select>
        </label>
        {field("Pre-order days", "preorderDays", String(rules.preorderDays), { type: "number", min: 0, max: 60, step: 1, required: true })}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className={aBtn("secondary", "md")}>
          {pending ? "Saving" : "Save"}
        </button>
        <Status result={result} />
      </div>
      <p className="font-a-sans text-a-meta leading-relaxed text-a-muted">
        ASAP shows only while orders are open. Scheduled windows always sit inside these hours.
      </p>
    </form>
  );
}

export interface ClosedDayData {
  /** YYYY-MM-DD. */
  date: string;
  label: string;
  reason: string;
}

/**
 * Holidays and other days the bakery is shut. A closed date is refused at
 * checkout with the note below, so nobody can book a cake for it.
 */
export function ClosedDays({ days, today }: { days: ClosedDayData[]; today: string }) {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(
    addClosedDay,
    undefined,
  );

  return (
    <div className="flex flex-col gap-3">
      {days.length === 0 ? (
        <p className="rounded-a border border-a-line bg-a-surface px-4 py-3.5 text-a-body leading-snug text-a-muted">
          Open every day. Add a date below to close for a holiday.
        </p>
      ) : (
        <ul className="rounded-a border border-a-line bg-a-surface">
          {days.map((d) => (
            <li key={d.date} className="flex flex-wrap items-center justify-between gap-3 border-b border-a-line px-4 py-3 last:border-0">
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold text-a-ink">{d.label}</span>
                <span className="text-a-small text-a-muted">{d.reason}</span>
              </span>
              <form action={reopenDay}>
                <input type="hidden" name="date" value={d.date} />
                <button type="submit" className={aBtn("secondary", "md")}>Open again</button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <form action={formAction} className="flex flex-wrap items-end gap-4 rounded-a border border-a-line bg-a-surface px-4 py-4">
        <label className="flex flex-col gap-1">
          <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">Date</span>
          <input name="date" type="date" required min={today} className={aField("w-44")} />
        </label>
        <label className="flex min-w-56 flex-1 flex-col gap-1">
          <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">Note customers see</span>
          <input name="reason" maxLength={120} placeholder="We're closed for Diwali. Please pick another date." className={aField("w-full")} />
        </label>
        <button type="submit" disabled={pending} className={aBtn("primary", "md")}>
          {pending ? "Closing" : "Close this day"}
        </button>
        <Status result={result} />
      </form>
    </div>
  );
}
