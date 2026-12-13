"use client";

import { useActionState } from "react";
import { saveGst, type ActionResult } from "../actions";
import { aBtn, aField } from "@/components/admin/ui";

/** The GST rate every new order is charged. `percent` is e.g. 5 or 18. */
export function GstForm({ percent }: { percent: number }) {
  const [result, formAction, pending] = useActionState<ActionResult | undefined, FormData>(saveGst, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4 rounded-a border border-a-line bg-a-surface px-4 py-4">
      <h2 className="text-a-item">Tax</h2>
      <label className="flex flex-col gap-1">
        <span className="font-a-mono text-a-meta uppercase tracking-[0.1em] text-a-muted">GST (%)</span>
        <input
          name="gst"
          inputMode="decimal"
          defaultValue={String(percent)}
          className={aField("w-full max-w-[8rem] font-a-mono tabular-nums")}
        />
        <span className="font-a-sans text-a-meta leading-relaxed text-a-muted">
          Added to every new order at checkout and shown on the invoice as CGST + SGST, half each.
          Orders already placed keep the rate they were charged. Check the rate with your accountant.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className={aBtn("primary", "md")}>
          {pending ? "Saving" : "Save GST"}
        </button>
        {result && (
          <p role="status" className={`font-a-mono text-a-meta ${result.ok ? "text-a-accent-ink" : "text-a-bad-ink"}`}>
            {result.message}
          </p>
        )}
      </div>
    </form>
  );
}
