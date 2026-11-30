import Image from "next/image";
import { requireAdmin } from "@/lib/auth";
import { CUSTOM_CAKES, CUSTOM_GROUPS, customPoster, customSrc, type CustomCake } from "@/lib/customCakes";
import { readCustomGallery } from "@/lib/customCakeData";
import { hasDatabase, NO_DATABASE_MESSAGE } from "@/lib/db";
import { hasImageStore, NO_IMAGE_STORE_MESSAGE } from "@/lib/storage";
import { aBtn, Card, Notice, PageHeader } from "@/components/admin/ui";
import { removeCustomCake, restoreCustomCake } from "./actions";
import { AddCustomCake } from "./AddCustomCake";

export const dynamic = "force-dynamic";

export default async function CustomCakesAdmin() {
  await requireAdmin();
  if (!hasDatabase()) return <Notice tone="warn">{NO_DATABASE_MESSAGE}</Notice>;
  const { hidden, added } = await readCustomGallery();
  const gone = new Set(hidden);
  const all: CustomCake[] = [...added, ...CUSTOM_CAKES];

  return (
    <div className="space-y-6">
      <PageHeader title="Custom cakes gallery" blurb="The photos on the Custom cakes page. New photos show first in their section. Removing one of the original photos hides it, and you can put it back." />
      <Card>
        <h2 className="mb-4 text-a-item">Add a photo</h2>
        {hasImageStore() ? <AddCustomCake groups={CUSTOM_GROUPS.map(({ id, title }) => ({ id, title }))} /> : <Notice tone="warn">{NO_IMAGE_STORE_MESSAGE}</Notice>}
      </Card>
      {CUSTOM_GROUPS.map((g) => (
        <Card key={g.id}>
          <h2 className="mb-4 text-a-item">{g.title}</h2>
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {all.filter((c) => c.group === g.id).map((c) => {
              const hiddenNow = gone.has(c.id);
              return (
                <li key={c.id} className={`flex flex-col gap-2 ${hiddenNow ? "opacity-50" : ""}`}>
                  <div className="relative aspect-[3/4] overflow-hidden rounded-a border border-a-line bg-a-sunken">
                    <Image src={c.video ? customPoster(c) : customSrc(c)} alt={c.alt} fill sizes="200px" className="object-cover" />
                  </div>
                  <form action={hiddenNow ? restoreCustomCake : removeCustomCake}>
                    <input type="hidden" name="id" value={c.id} />
                    <button type="submit" className={aBtn(hiddenNow ? "secondary" : "danger", "md", "w-full")}>
                      {hiddenNow ? "Put back" : "Remove"}
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
    </div>
  );
}
