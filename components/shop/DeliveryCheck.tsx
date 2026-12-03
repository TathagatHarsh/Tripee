"use client";

import { useEffect, useState } from "react";
import { sBtn, sField } from "@/lib/shopUi";

const KEY = "mmc-pincode";

type Result = { tone: "good" | "maybe" | "bad"; text: string } | null;

const VERDICT: Record<string, (pin: string) => NonNullable<Result>> = {
  yes: (pin) => ({ tone: "good", text: `Delivers to ${pin}.` }),
  partly: (pin) => ({ tone: "maybe", text: `We deliver to parts of ${pin}. Use your location for an exact answer.` }),
  no: (pin) => ({ tone: "bad", text: `We don't deliver to ${pin} yet.` }),
  unknown: (pin) => ({ tone: "maybe", text: `We couldn't find ${pin} on the map. Use your location instead.` }),
};

const TONE = { good: "text-s-done", maybe: "text-s-cocoa", bad: "text-s-stop" };

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "That check didn't work. Try again.");
  return data;
}

/**
 * "Do you deliver to me?" before the cake goes in the cart. A pincode gives a
 * guide (yes, parts of it, no); the current location gives the exact answer
 * checkout will give. The last pincode is remembered on this device.
 */
export function DeliveryCheck() {
  const [pin, setPin] = useState("");
  const [result, setResult] = useState<Result>(null);
  const [busy, setBusy] = useState(false);

  async function checkPin(p: string) {
    if (!/^\d{6}$/.test(p)) return setResult({ tone: "bad", text: "Enter a six-digit pincode." });
    setBusy(true);
    try {
      const { verdict } = await post("/api/pincode-check", { pincode: p });
      setResult((VERDICT[verdict] ?? VERDICT.unknown)(p));
      try { localStorage.setItem(KEY, p); } catch {}
    } catch (e) {
      setResult({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  function checkHere() {
    if (!navigator.geolocation) return setResult({ tone: "bad", text: "This browser can't share your location." });
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const { covered } = await post("/api/serviceability", { lat: coords.latitude, lng: coords.longitude });
          setResult(covered
            ? { tone: "good", text: "We deliver to where you are now." }
            : { tone: "bad", text: "We don't deliver to where you are now yet." });
        } catch (e) {
          setResult({ tone: "bad", text: (e as Error).message });
        } finally {
          setBusy(false);
        }
      },
      () => {
        setBusy(false);
        setResult({ tone: "bad", text: "Location is blocked. Allow it, or check by pincode." });
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  /* The pincode from a previous visit, checked again: the answer can change. */
  useEffect(() => {
    let saved = "";
    try { saved = localStorage.getItem(KEY) ?? ""; } catch {}
    if (!/^\d{6}$/.test(saved)) return;
    /* After paint, not during the effect: a synchronous setState here renders twice. */
    const t = setTimeout(() => { setPin(saved); void checkPin(saved); }, 0);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="flex flex-col gap-2.5 border-t border-s-line pt-6">
      <label htmlFor="delivery-pin" className="font-mono text-[0.6875rem] tracking-[0.14em] text-s-bark uppercase">
        Check delivery
      </label>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void checkPin(pin); }}>
        <input
          id="delivery-pin"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="postal-code"
          placeholder="Pincode"
          className={sField("font-mono tabular-nums")}
        />
        <button type="submit" disabled={busy} className={sBtn("outline", "md", "h-12")}>
          {busy ? "Checking" : "Check"}
        </button>
      </form>
      <button
        type="button"
        onClick={checkHere}
        disabled={busy}
        className="inline-flex min-h-11 w-fit items-center text-[0.875rem] text-s-cocoa underline underline-offset-4 disabled:opacity-50"
      >
        Use my current location
      </button>
      <p role="status" aria-live="polite" className={`text-[0.875rem] ${result ? TONE[result.tone] : ""}`}>
        {result?.text}
      </p>
    </div>
  );
}
