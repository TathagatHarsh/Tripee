import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { cakePhotoUrl, PHOTOGRAPHED } from "../lib/cakePhotoUrl";
import { presetBySlug } from "../lib/presets";

describe("updated fruit filling photos", () => {
  it("refreshes all four local images and keeps repeated resolution stable", () => {
    for (const slug of ["strawberry-cream", "american-blueberry", "strawberry-cheesecake", "blueberry-cheesecake"]) {
      const path = `/presets/${slug}.webp`;
      const url = cakePhotoUrl(path);
      expect(existsSync(`public${path}`)).toBe(true);
      expect(url).not.toBe(path);
      expect(cakePhotoUrl(url)).toBe(url);
    }
  });
  it("preserves other cakes and uploaded images", () => {
    for (const url of ["/presets/vancho.webp", "https://example.com/strawberry-cream.webp"]) {
      expect(cakePhotoUrl(url)).toBe(url);
    }
  });
});

describe("studio photos", () => {
  it("refreshes every photographed preset, which must exist as a preset and a file", () => {
    for (const slug of PHOTOGRAPHED) {
      const path = `/presets/${slug}.webp`;
      expect(presetBySlug(slug), slug).toBeDefined();
      expect(existsSync(`public${path}`), path).toBe(true);
      expect(cakePhotoUrl(path)).toBe(`${path}?v=photo-1`);
      expect(cakePhotoUrl(cakePhotoUrl(path))).toBe(`${path}?v=photo-1`);
    }
  });
});
