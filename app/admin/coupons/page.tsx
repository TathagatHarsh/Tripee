import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { db, hasDatabase, NO_DATABASE_MESSAGE } from "@/lib/db";
import { describeCoupon } from "@/lib/coupons";
import { formatIST } from "@/lib/format";
import { Notice, PageHeader } from "@/components/admin/ui";
import { CouponRowActions, CreateCouponForm } from "./CouponForms";

export const metadata: Metadata = { title: "Coupons — Admin — MakeYourCakes" };
export const dynamic = "force-dynamic";

export default async function CouponsPage() {
  await requireAdmin();
  if (!hasDatabase()) return <Notice tone="warn">{NO_DATABASE_MESSAGE}</Notice>;

  const coupons = await db.coupon.findMany({ orderBy: { createdAt: "desc" } });
  const now = new Date();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Coupons" blurb="Discount codes customers can apply at checkout." />
      <CreateCouponForm />

      {coupons.length === 0 ? (
        <p className="rounded-a border border-a-line bg-a-surface px-4 py-3.5 text-a-body text-a-muted">No coupons yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {coupons.map((c) => {
            const expired = c.expiresAt && c.expiresAt < now;
            const usedUp = c.usageLimit != null && c.usedCount >= c.usageLimit;
            const state = !c.isActive ? "Paused" : expired ? "Expired" : usedUp ? "Used up" : "Live";
            return (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-a border border-a-line bg-a-surface px-4 py-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-a-mono text-a-body font-semibold text-a-ink">{c.code}</span>
                    <span className={["border px-2 py-0.5 text-a-meta", state === "Live" ? "border-a-accent-line text-a-accent-ink" : "border-a-line text-a-muted"].join(" ")}>
                      {state}
                    </span>
                  </div>
                  <span className="text-a-small text-a-muted">
                    {describeCoupon({ ...c, kind: c.kind === "flat" ? "flat" : "percent" })}
                  </span>
                  <span className="font-a-mono text-a-meta text-a-faint">
                    Used {c.usedCount}{c.usageLimit != null ? ` of ${c.usageLimit}` : ""}
                    {c.expiresAt ? ` · expires ${formatIST(c.expiresAt)}` : ""}
                  </span>
                </div>
                <CouponRowActions id={c.id} code={c.code} isActive={c.isActive} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
