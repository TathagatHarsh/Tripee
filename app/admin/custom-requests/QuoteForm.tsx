"use client";

import { useActionState, useEffect } from "react";
import { useToast } from "@/components/admin/Toast";
import { aBtn, aField } from "@/components/admin/ui";
import { QUOTE_MAX_PAISE, QUOTE_MIN_PAISE } from "@/lib/customRules";
import { adminQuoteAction, type QuoteActionResult } from "./actions";

/** Price a request: what the customer pays in all, delivery included. They get Pay now on WhatsApp. */
export function QuoteForm({ id, feePaise }: { id: string; feePaise: number }) {
  const [result, formAction, pending] = useActionState<QuoteActionResult | undefined, FormData>(adminQuoteAction, undefined);
  const { toast } = useToast();
  useEffect(() => {
    if (result) toast(result.message, result.ok);
  }, [result, toast]);

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <PriceField feePaise={feePaise}>
        <button type="submit" disabled={pending} className={aBtn("primary", "md")}>{pending ? "Sending…" : "Send quote"}</button>
      </PriceField>
    </form>
  );
}

/** What the customer pays in all. Delivery is included, and there is no bakery: MakeYourCakes makes custom cakes. */
export function PriceField({ feePaise, children }: { feePaise: number; children: React.ReactNode }) {
  return (
    <>
      <label className="flex flex-col gap-1 font-a-sans text-a-small">
        Customer pays (₹, delivery included)
        <input name="price" type="number" inputMode="numeric" min={(QUOTE_MIN_PAISE + feePaise) / 100} max={QUOTE_MAX_PAISE / 100} step={1} required className={aField("w-40")} />
      </label>
      {children}
    </>
  );
}
