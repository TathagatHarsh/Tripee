"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createCoupon, deleteCoupon, toggleCoupon, type CouponResult } from "./actions";
import { useToast } from "@/components/admin/Toast";
import { aBtn, aField } from "@/components/admin/ui";

function useResult(result: CouponResult | undefined) {
  const { toast } = useToast();
  useEffect(() => {
    if (result) toast(result.message, result.ok);
  }, [result, toast]);
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="font-a-sans text-a-small font-medium text-a-ink">{label}</span>
      {children}
      {hint && <span className="text-a-meta text-a-muted">{hint}</span>}
    </label>
  );
}

export function CreateCouponForm() {
  const [result, formAction, pending] = useActionState<CouponResult | undefined, FormData>(createCoupon, undefined);
  useResult(result);
  const [kind, setKind] = useState<"percent" | "flat">("percent");
  const formRef = useRef<HTMLFormElement>(null);
  /* Reset the type once per successful save (render-time, see ImageUploader). */
  const [seen, setSeen] = useState(result);
  if (result !== seen) {
    setSeen(result);
    if (result?.ok) setKind("percent");
  }
  useEffect(() => {
    if (result?.ok) formRef.current?.reset();
  }, [result]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-4 rounded-a border border-a-line bg-a-surface px-4 py-4">
      <h2 className="font-a-sans text-a-body font-semibold text-a-ink">Make a coupon</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Code" hint="What customers type, e.g. BDAY10">
          <input name="code" required maxLength={20} autoComplete="off" autoCapitalize="characters" placeholder="BDAY10" className={aField("w-full uppercase")} />
        </Field>
        <Field label="Discount type">
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as "percent" | "flat")} className={aField("w-full")}>
            <option value="percent">Percent off</option>
            <option value="flat">Rupees off</option>
          </select>
        </Field>
        <Field label={kind === "percent" ? "Percent off" : "Rupees off"}>
          <input name="value" type="number" inputMode="decimal" required min={1} max={kind === "percent" ? 100 : undefined} step={kind === "percent" ? 1 : 0.01} className={aField("w-full")} />
        </Field>
        {kind === "percent" && (
          <Field label="Max discount (₹)" hint="Optional cap">
            <input name="maxDiscount" type="number" inputMode="decimal" min={0} step={0.01} className={aField("w-full")} />
          </Field>
        )}
        <Field label="Minimum cake total (₹)" hint="Optional">
          <input name="minOrder" type="number" inputMode="decimal" min={0} step={0.01} className={aField("w-full")} />
        </Field>
        <Field label="Usage limit" hint="Total orders. Blank = unlimited">
          <input name="usageLimit" type="number" inputMode="numeric" min={1} step={1} className={aField("w-full")} />
        </Field>
        <Field label="Expires on" hint="Optional. Valid to the end of that day">
          <input name="expiresOn" type="date" className={aField("w-full")} />
        </Field>
      </div>
      <p className="text-a-meta text-a-muted">Coupons take money off the cakes only, never delivery, before GST.</p>
      <div>
        <button type="submit" disabled={pending} className={aBtn("primary", "md")}>
          {pending ? "Saving…" : "Create coupon"}
        </button>
      </div>
      {result && !result.ok && (
        <p role="alert" className="rounded-a border border-a-bad-line bg-a-bad-wash px-3 py-2 text-a-small font-medium text-a-bad-ink">
          {result.message}
        </p>
      )}
    </form>
  );
}

export function CouponRowActions({ id, code, isActive }: { id: string; code: string; isActive: boolean }) {
  const [toggled, toggle, toggling] = useActionState<CouponResult | undefined, FormData>(toggleCoupon, undefined);
  const [deleted, remove, deleting] = useActionState<CouponResult | undefined, FormData>(deleteCoupon, undefined);
  useResult(toggled);
  useResult(deleted);

  return (
    <div className="flex flex-wrap gap-2">
      <form action={toggle}>
        <input type="hidden" name="id" value={id} />
        <button type="submit" disabled={toggling} className={aBtn("secondary", "sm")}>
          {isActive ? "Pause" : "Resume"}
        </button>
      </form>
      <form
        action={remove}
        onSubmit={(e) => {
          if (!window.confirm(`Delete ${code}? Past orders keep their discount.`)) e.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <button type="submit" disabled={deleting} className={aBtn("quiet", "sm", "text-a-bad-ink hover:bg-a-bad-wash")}>
          Delete
        </button>
      </form>
    </div>
  );
}
