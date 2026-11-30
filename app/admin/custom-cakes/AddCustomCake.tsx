"use client";

import { useActionState, useEffect, useRef } from "react";
import { useToast } from "@/components/admin/Toast";
import { aBtn, aField, aLabel } from "@/components/admin/ui";
import type { ActionResult } from "@/app/admin/actions";
import { addCustomCake } from "./actions";

/** `groups` comes from the page: lib/customCakes imports server-only code, so a client file cannot import it. */
export function AddCustomCake({ groups }: { groups: { id: string; title: string }[] }) {
  const [result, action, pending] = useActionState<ActionResult | undefined, FormData>(addCustomCake, undefined);
  const { toast } = useToast();
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!result) return;
    toast(result.message, result.ok);
    if (result.ok) formRef.current?.reset();
  }, [result, toast]);

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1">
        <span className={aLabel}>Photo</span>
        <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required className={aField("w-full max-w-prose")} />
      </label>
      <label className="flex flex-col gap-1">
        <span className={aLabel}>Section</span>
        <select name="group" required defaultValue={groups[0].id} className={aField("w-full max-w-prose")}>
          {groups.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={aLabel}>What the cake looks like</span>
        <input name="alt" required maxLength={200} placeholder="Two-tier pink unicorn cake with a rainbow" className={aField("w-full max-w-prose")} />
      </label>
      <div>
        <button type="submit" disabled={pending} className={aBtn("primary", "md")}>
          {pending ? "Uploading…" : "Add to gallery"}
        </button>
      </div>
    </form>
  );
}
