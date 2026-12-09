"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/auth";
import { db, hasDatabase } from "@/lib/db";
import { normalizeCode } from "@/lib/coupons";

export interface CouponResult {
  ok: boolean;
  message: string;
}

const NO_DB: CouponResult = { ok: false, message: "This deployment has no database, so nothing can be saved." };

/** Rupees typed in a form, as paise. Blank = null. */
function paise(v: FormDataEntryValue | null): number | null | "bad" {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : "bad";
}

export async function createCoupon(_prev: CouponResult | undefined, form: FormData): Promise<CouponResult> {
  await requireAdmin();
  if (!hasDatabase()) return NO_DB;

  const code = normalizeCode(String(form.get("code") ?? ""));
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) {
    return { ok: false, message: "Use 3–20 letters, numbers, - or _ for the code." };
  }
  const kind = form.get("kind") === "flat" ? "flat" : "percent";
  const raw = Number(form.get("value"));
  const value = kind === "percent" ? Math.round(raw) : Math.round(raw * 100);
  if (!Number.isFinite(raw) || value <= 0 || (kind === "percent" && value > 100)) {
    return { ok: false, message: kind === "percent" ? "Percent off must be 1–100." : "Enter how many rupees off." };
  }
  const minOrderPaise = paise(form.get("minOrder"));
  const maxDiscountPaise = kind === "percent" ? paise(form.get("maxDiscount")) : null;
  if (minOrderPaise === "bad" || maxDiscountPaise === "bad") return { ok: false, message: "Amounts must be numbers in rupees." };
  const limitRaw = String(form.get("usageLimit") ?? "").trim();
  const usageLimit = limitRaw ? Math.floor(Number(limitRaw)) : null;
  if (usageLimit !== null && !(usageLimit > 0)) return { ok: false, message: "Usage limit must be 1 or more, or blank." };
  const expiresRaw = String(form.get("expiresOn") ?? "").trim();
  // The end of that day in India.
  const expiresAt = expiresRaw ? new Date(`${expiresRaw}T23:59:59+05:30`) : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) return { ok: false, message: "That expiry date isn't valid." };

  try {
    await db.coupon.create({
      data: { code, kind, value, minOrderPaise: minOrderPaise ?? 0, maxDiscountPaise, usageLimit, expiresAt },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: false, message: `${code} already exists.` };
    }
    throw e;
  }
  revalidatePath("/admin/coupons");
  return { ok: true, message: `${code} is live. Customers can use it at checkout.` };
}

export async function toggleCoupon(_prev: CouponResult | undefined, form: FormData): Promise<CouponResult> {
  await requireAdmin();
  if (!hasDatabase()) return NO_DB;
  const id = String(form.get("id") ?? "");
  const row = await db.coupon.findUnique({ where: { id } });
  if (!row) return { ok: false, message: "That coupon no longer exists." };
  await db.coupon.update({ where: { id }, data: { isActive: !row.isActive } });
  revalidatePath("/admin/coupons");
  return { ok: true, message: row.isActive ? `${row.code} is paused.` : `${row.code} is live again.` };
}

export async function deleteCoupon(_prev: CouponResult | undefined, form: FormData): Promise<CouponResult> {
  await requireAdmin();
  if (!hasDatabase()) return NO_DB;
  const id = String(form.get("id") ?? "");
  // Orders keep the code as text, so deleting never touches past orders.
  const { count } = await db.coupon.deleteMany({ where: { id } });
  revalidatePath("/admin/coupons");
  return count ? { ok: true, message: "Coupon deleted." } : { ok: false, message: "That coupon no longer exists." };
}
