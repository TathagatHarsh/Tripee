import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const session = vi.hoisted(() => ({ clerk: [] as { id: string }[] }));
vi.mock("../lib/auth", () => ({
  requireAdmin: async () => ({ userId: "audit-admin", profile: { id: "audit-admin", role: "ADMIN" } }),
  getViewerEmail: async () => "actor@example.com",
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("@clerk/nextjs/server", () => ({
  clerkClient: async () => ({ users: { getUserList: async () => ({ data: session.clerk }) } }),
}));
import { db } from "../lib/db";
import { linkVendorUser } from "../app/admin/actions";
import { saveCake } from "../app/admin/cakes/actions";

const url = process.env.ASSIGNMENT_TEST_DATABASE_URL;
let serial = Date.now();
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

describe.skipIf(!url)("admin audit fixes on isolated PostgreSQL", () => {
  beforeAll(() => { process.env.DATABASE_URL = url!; });
  afterAll(async () => db.$disconnect());

  it("linkVendorUser never moves a login from one bakery to another", async () => {
    const [a, b] = [
      await db.vendor.create({ data: { name: `Audit A ${++serial}`, isActive: false } }),
      await db.vendor.create({ data: { name: `Audit B ${++serial}`, isActive: false } }),
    ];
    const login = await db.userProfile.create({ data: { id: `audit-${++serial}`, role: "VENDOR", vendorId: a.id } });
    session.clerk = [{ id: login.id }];

    expect(await linkVendorUser(undefined, form({ vendorId: b.id, email: "v@example.com" }))).toMatchObject({ ok: false });
    expect(await db.userProfile.findUniqueOrThrow({ where: { id: login.id } })).toMatchObject({ role: "VENDOR", vendorId: a.id });
    // Re-linking to the same bakery is still fine.
    expect(await linkVendorUser(undefined, form({ vendorId: a.id, email: "v@example.com" }))).toMatchObject({ ok: true });
  });

  it("saveCake refuses a form loaded before somebody else's save", async () => {
    const cake = await db.cakeProduct.create({
      data: { slug: `audit-${++serial}`, name: "Audit cake", description: "Audit", category: "chocolate", pricePaise: 100000, sizeBand: "1kg" },
    });
    await db.cakeVariant.create({ data: { cakeId: cake.id, sizeBand: "1kg", eggType: "egg", pricePaise: 100000 } });
    const save = (price: string, updatedAt: Date) => saveCake(undefined, (() => {
      const f = form({
        id: cake.id, updatedAt: String(updatedAt.getTime()), name: "Audit cake", slug: cake.slug, description: "Audit",
        category: "chocolate", sortOrder: "0", imageAlt: "", ingredients: "Flour", kitchenInstructions: "Bake it well, please.",
        allergenStatementReviewed: "on",
        variants: JSON.stringify([{ sizeBand: "1kg", eggType: "egg", price, isAvailable: true }]),
      });
      f.append("allergens", "Wheat (gluten)");
      return f;
    })());

    expect(await save("1200", cake.updatedAt)).toMatchObject({ ok: true });
    // Second admin still holds the version from before the first save.
    expect(await save("900", cake.updatedAt)).toMatchObject({ ok: false, message: expect.stringMatching(/changed since you opened it/) });
    expect((await db.cakeVariant.findFirstOrThrow({ where: { cakeId: cake.id } })).pricePaise).toBe(120000);
  });
});
