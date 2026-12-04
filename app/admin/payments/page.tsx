import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { hasDatabase, NO_DATABASE_MESSAGE } from "@/lib/db";
import { formatINR, formatIST, placedAgo } from "@/lib/format";
import { telHref } from "@/lib/needsYou";
import { paymentFollowUps, paymentStats, type FollowUpRow } from "@/lib/paymentFollowUp";
import { razorpayOrderUrl, razorpayPaymentUrl } from "@/lib/paymentStates";
import { Card, CardHead, EmptyState, Notice, PageHeader, StatCard, StatusBadge, aBtn } from "@/components/admin/ui";
import { Icon } from "@/components/admin/icons";

export const dynamic = "force-dynamic";

const rupees = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function PaymentItem({ row, now }: { row: FollowUpRow; now: Date }) {
  const tel = telHref(row.customerPhone);
  const razorpay = row.razorpayPaymentId ? razorpayPaymentUrl(row.razorpayPaymentId) : row.razorpayOrderId ? razorpayOrderUrl(row.razorpayOrderId) : null;
  return <li className="flex flex-col gap-2 px-4 py-3.5 sm:px-5">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <StatusBadge label={row.badge} tone={row.tone} />
      <span className="font-a-sans text-a-body font-semibold text-a-ink">{row.customerName ?? "Customer name not saved"}</span>
      {row.amountPaise !== null && <span className="font-a-sans text-a-body font-medium tabular-nums text-a-ink">{formatINR(row.amountPaise)}</span>}
      <span className="text-a-small text-a-muted" title={formatIST(row.startedAt)}>Started {placedAgo(row.startedAt, now)}</span>
    </div>
    <p className="max-w-3xl text-a-small leading-relaxed text-a-muted">{row.explain}</p>
    <div className="flex flex-wrap gap-2">
      {tel && <a href={tel} className={aBtn("secondary", "sm")}>Call {row.customerPhone}</a>}
      {row.orderRef && <Link href={`/admin/orders/${encodeURIComponent(row.orderRef)}`} className={aBtn("secondary", "sm")}>Open order {row.orderRef}</Link>}
      {razorpay && <a href={razorpay} target="_blank" rel="noreferrer" className={aBtn("secondary", "sm", "gap-1.5")}>Open in Razorpay <Icon name="external" size={13} /></a>}
    </div>
  </li>;
}

function Section({ title, note, rows, now, empty }: { title: string; note: string; rows: FollowUpRow[]; now: Date; empty?: string }) {
  if (!rows.length && !empty) return null;
  return <Card flush>
    <CardHead title={`${title} (${rows.length})`} note={note} />
    {rows.length
      ? <ul className="divide-y divide-a-line">{rows.map((r) => <PaymentItem key={r.key} row={r} now={now} />)}</ul>
      : <EmptyState icon="check" title={empty!} />}
  </Card>;
}

export default async function PaymentsAdmin() {
  await requireAdmin();
  if (!hasDatabase()) return <Notice tone="warn">{NO_DATABASE_MESSAGE}</Notice>;
  const now = new Date();
  const [{ attention, waiting, refunds, unpaid }, stats] = await Promise.all([paymentFollowUps(now), paymentStats(now)]);
  const { checkouts: c } = stats;
  const avg = stats.month.orders ? rupees(Math.round(stats.month.paise / stats.month.orders)) : null;

  return <div className="flex flex-col gap-6">
    <PageHeader title="Payments" blurb="Money received from online orders, payments that need a look, and refunds on their way. Amounts include GST and delivery. Times are IST." />

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatCard label="Received today" value={rupees(stats.today.paise)} note={plural(stats.today.orders, "paid order")} />
      <StatCard label="Last 7 days" value={rupees(stats.week.paise)} note={plural(stats.week.orders, "paid order")} />
      <StatCard label="This month" value={rupees(stats.month.paise)} note={`${plural(stats.month.orders, "paid order")}${avg ? ` · ${avg} average` : ""}`} />
      <StatCard label="Online checkouts this month" value={`${c.paid} of ${c.started} paid`}
        note={c.started ? `${c.unpaid} didn't pay · ${c.waiting} still waiting` : "Nobody has opened the payment screen yet"} />
      <StatCard label="Refunded this month" value={rupees(stats.refunded.paise)} note={plural(stats.refunded.orders, "order")} />
    </div>

    <Section title="Needs you" rows={attention} now={now} empty="Nothing needs you. Every payment went through or is being handled automatically."
      note="Something went wrong with these payments. Each one says what happened and what to do." />
    <Section title="Waiting for payment" rows={waiting} now={now}
      note="Customers who opened the payment screen in the last 3 days but have not paid. No money has been taken, and nothing needs doing: if they pay, the order appears in Orders by itself." />
    <Section title="Refunds on their way" rows={refunds} now={now}
      note="Money going back to customers. Razorpay usually takes 5 to 7 working days to put it in their account." />

    {unpaid.length > 0 && <details className="rounded-a border border-a-line bg-a-surface shadow-a-card">
      <summary className="cursor-pointer px-4 py-3.5 font-a-sans text-a-item font-semibold text-a-ink sm:px-5">
        Didn&apos;t pay, last 7 days ({unpaid.length})
        <span className="mt-0.5 block text-a-small font-normal text-a-muted">They left the payment screen without paying. No money was taken. Shown in case you want to call them.</span>
      </summary>
      <ul className="divide-y divide-a-line border-t border-a-line">{unpaid.map((r) => <PaymentItem key={r.key} row={r} now={now} />)}</ul>
    </details>}
  </div>;
}
