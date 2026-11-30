"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { CUSTOM_CAKES } from "@/lib/customCakes";
import { isCustomGroup, revalidateCustomCakes } from "@/lib/customCakeData";
import { db, hasDatabase, NO_DATABASE_MESSAGE } from "@/lib/db";
import { hasImageStore, ImageError, MAX_UPLOAD_BYTES, NO_IMAGE_STORE_MESSAGE, optimize, store } from "@/lib/storage";
import type { ActionResult } from "@/app/admin/actions";

function done(): void {
  revalidateCustomCakes();
  revalidatePath("/admin/custom-cakes");
}

/** Adds a photo to one section of the /custom-cakes gallery, shown first in that section. */
export async function addCustomCake(_prev: ActionResult | undefined, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  if (!hasDatabase()) return { ok: false, message: NO_DATABASE_MESSAGE };
  if (!hasImageStore()) return { ok: false, message: NO_IMAGE_STORE_MESSAGE };

  const group = String(form.get("group") ?? "");
  if (!isCustomGroup(group)) return { ok: false, message: "Pick a section for the photo." };
  const alt = String(form.get("alt") ?? "").trim().slice(0, 200);
  if (!alt) return { ok: false, message: "Describe the cake in a few words, for people who can't see the photo." };
  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a photo first." };
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, message: `That photo is over ${MAX_UPLOAD_BYTES / 1024 / 1024}MB. Try a smaller one.` };
  }

  let url: string;
  try {
    // `whole`: keep the full cake, no 4:3 crop; the gallery tile frames it.
    url = await store(await optimize(Buffer.from(await file.arrayBuffer()), undefined, true), "custom", group);
  } catch (e) {
    if (e instanceof ImageError) return { ok: false, message: e.message };
    console.error("custom_cake_upload_failed", e);
    return { ok: false, message: "Couldn't upload this photo. Nothing has changed, try again in a moment." };
  }
  await db.customCakePhoto.create({ data: { group, alt, url } });
  done();
  return { ok: true, message: "Added to the gallery." };
}

/** Removes a photo: an uploaded one is deleted, a built-in one is hidden (and can be put back). */
export async function removeCustomCake(form: FormData): Promise<void> {
  await requireAdmin();
  if (!hasDatabase()) return;
  const id = String(form.get("id") ?? "");
  if (CUSTOM_CAKES.some((c) => c.id === id)) {
    await db.hiddenCustomCake.upsert({ where: { id }, create: { id }, update: {} });
  } else {
    await db.customCakePhoto.deleteMany({ where: { id } });
  }
  done();
}

/** Puts a hidden built-in photo back in the gallery. */
export async function restoreCustomCake(form: FormData): Promise<void> {
  await requireAdmin();
  if (!hasDatabase()) return;
  await db.hiddenCustomCake.deleteMany({ where: { id: String(form.get("id") ?? "") } });
  done();
}
