import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../lib/auth", () => ({ requireAdmin: async () => ({ userId: "admin" }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("@clerk/nextjs/server", () => ({ clerkClient: async () => ({}) }));
const update = vi.hoisted(() => vi.fn());
vi.mock("../lib/db", () => ({ db: { pricingSettings: { update } }, hasDatabase: () => true }));

import { saveGst } from "../app/admin/actions";

const form = (gst: string) => { const f = new FormData(); f.set("gst", gst); return f; };

describe("saveGst", () => {
  beforeEach(() => update.mockReset());

  it("saves 5% as 500 basis points", async () => {
    expect(await saveGst(undefined, form(" 5 "))).toMatchObject({ ok: true });
    expect(update).toHaveBeenCalledWith({ where: { id: "singleton" }, data: { gstBasisPoints: 500 } });
  });

  it("keeps two decimals", async () => {
    await saveGst(undefined, form("12.5"));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { gstBasisPoints: 1250 } }));
  });

  it.each(["", "abc", "-5", "5%", "101"])("refuses %j without writing", async (v) => {
    expect(await saveGst(undefined, form(v))).toMatchObject({ ok: false });
    expect(update).not.toHaveBeenCalled();
  });
});
