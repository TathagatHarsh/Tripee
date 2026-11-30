import { unstable_cache, updateTag } from "next/cache";
import { CUSTOM_CAKES, CUSTOM_GROUPS, type CustomCake, type CustomGroup } from "./customCakes";
import { db, hasDatabase } from "./db";

const TAG = "custom-cakes";
const GROUPS = new Set<string>(CUSTOM_GROUPS.map((g) => g.id));

export const isCustomGroup = (g: string): g is CustomGroup => GROUPS.has(g);

/** What /admin/custom-cakes edits: the built-in photos the admin removed, and the ones they added. */
export const readCustomGallery = unstable_cache(
  async () => {
    if (!hasDatabase()) return { hidden: [] as string[], added: [] as CustomCake[] };
    const [hidden, added] = await Promise.all([
      db.hiddenCustomCake.findMany({ select: { id: true } }),
      db.customCakePhoto.findMany({ orderBy: { createdAt: "desc" } }),
    ]);
    return {
      hidden: hidden.map((h) => h.id),
      added: added.filter((p) => isCustomGroup(p.group)).map((p): CustomCake => ({
        id: p.id, group: p.group as CustomGroup, alt: p.alt, src: p.url,
      })),
    };
  },
  ["custom-gallery"],
  { tags: [TAG] },
);

/** The gallery customers see: newest uploads first in each group, then the built-ins the admin kept. */
export async function getCustomCakes(): Promise<CustomCake[]> {
  // The home page reads this: a missing table (code deployed before 9r) must not take it down.
  const { hidden, added } = await readCustomGallery().catch((e) => {
    console.error("custom_gallery_read_failed", e);
    return { hidden: [] as string[], added: [] as CustomCake[] };
  });
  const gone = new Set(hidden);
  return [...added, ...CUSTOM_CAKES.filter((c) => !gone.has(c.id))];
}

/** Only callable from a Server Action (Next's updateTag). */
export function revalidateCustomCakes(): void {
  updateTag(TAG);
}
