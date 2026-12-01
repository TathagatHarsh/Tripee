"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { aBtn } from "@/components/admin/ui";
import { cancelCustomRequestAction } from "./actions";

/** Cancel, asked first: it closes the request for good and WhatsApps the customer at once. */
export function CancelRequest({ id, refCode, name }: { id: string; refCode: string; name: string }) {
  const [asking, setAsking] = useState(false);
  return (
    <form action={cancelCustomRequestAction}>
      <input type="hidden" name="id" value={id} />
      <button type="button" onClick={() => setAsking(true)} className={aBtn("danger", "md")}>Cancel</button>
      {/* The real submit, fired by the dialog (the CakeDelete pattern). */}
      <button type="submit" id={`cancel-${id}`} className="hidden" />
      <ConfirmDialog
        open={asking}
        title={`Cancel ${refCode}?`}
        body={`${name} is told on WhatsApp straight away that their custom cake request has been cancelled. It can't be reopened.`}
        confirmLabel="Cancel request"
        cancelLabel="Keep it"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          document.getElementById(`cancel-${id}`)?.click();
        }}
      />
    </form>
  );
}
