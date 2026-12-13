import { requireAdmin } from "@/lib/auth";
import { DEFAULT_BAKERY, DEFAULT_GST_BASIS_POINTS } from "@/lib/catalogDefaults";
import { db, hasDatabase, NO_DATABASE_MESSAGE } from "@/lib/db";
import { Notice, PageHeader } from "@/components/admin/ui";
import { BakeryForm } from "./BakeryForm";
import { GstForm } from "./GstForm";

/**
 * Who the bakery is.
 *
 * Kept apart from the catalogue because nothing here changes a total: this is
 * the letterhead, and the reason it gets its own screen is that somebody
 * editing an address should be in no danger of editing a price.
 *
 * There is no currency setting, on purpose. Every amount in this product is
 * paise and every format is formatINR, so a currency dropdown would change a
 * symbol and quietly misdescribe the arithmetic underneath it. When there is a
 * second currency there will be a real conversion to go with it.
 */

export const dynamic = "force-dynamic";

export default async function SettingsAdmin() {
  await requireAdmin();
  if (!hasDatabase()) {
    return (
      <Notice tone="warn">{NO_DATABASE_MESSAGE}</Notice>
    );
  }

  const [row, pricing] = await Promise.all([
    db.bakerySettings.findUnique({ where: { id: "singleton" } }),
    db.pricingSettings.findUnique({ where: { id: "singleton" }, select: { gstBasisPoints: true } }),
  ]);
  const bakery = row ?? { ...DEFAULT_BAKERY, orderNotifyEmail: null };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Bakery"
        blurb="Name, number and address — what goes on the documents a customer keeps and the kitchen works from. Only the GST rate below changes a price."
      />

      <BakeryForm
        bakery={{
          name: bakery.name,
          phone: bakery.phone,
          email: bakery.email,
          address: bakery.address,
          hours: bakery.hours,
          fssaiLicence: bakery.fssaiLicence,
          orderNotifyEmail: bakery.orderNotifyEmail ?? null,
        }}
      />

      <GstForm percent={(pricing?.gstBasisPoints ?? DEFAULT_GST_BASIS_POINTS) / 100} />
    </div>
  );
}
