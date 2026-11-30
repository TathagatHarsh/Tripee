import { describe, expect, it, vi } from "vitest";

describe("cart storage", () => {
  it("a corrupt saved cart hydrates as empty instead of never hydrating", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => "{not json",
      setItem: () => {},
      removeItem: () => {},
    });
    const { useCart } = await import("@/lib/cart");
    await useCart.persist.rehydrate();
    expect(useCart.persist.hasHydrated()).toBe(true);
    expect(useCart.getState().lines).toEqual([]);
  });

  it("blocked site data (localStorage throws) still hydrates", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new DOMException("denied", "SecurityError"); },
      setItem: () => { throw new DOMException("denied", "SecurityError"); },
      removeItem: () => {},
    });
    const { useCart } = await import("@/lib/cart");
    await useCart.persist.rehydrate();
    expect(useCart.persist.hasHydrated()).toBe(true);
  });
});

describe("cart order limit", () => {
  it("never holds more than MAX_CAKES cakes", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const { useCart } = await import("@/lib/cart");
    const { MAX_CAKES, MAX_QTY } = await import("@/lib/checkout");
    const total = () => useCart.getState().lines.reduce((n, l) => n + l.qty, 0);
    const choices = { delivery: "asap" as const };
    for (let i = 0; i < 6; i++) useCart.getState().add({ slug: `cake-${i}`, variantId: `v${i}`, choices }, MAX_QTY);
    expect(total()).toBe(MAX_CAKES);
    expect(useCart.getState().lines.some((l) => l.slug === "cake-5")).toBe(false);
    const first = useCart.getState().lines[0];
    useCart.getState().setQty(first.id, 1);
    useCart.getState().add({ slug: "cake-5", variantId: "v5", choices }, MAX_QTY);
    expect(total()).toBe(MAX_CAKES);
  });
});
