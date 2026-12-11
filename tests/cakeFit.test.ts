import { describe, expect, it } from "vitest";
import { fitCrop, padBox } from "@/lib/imageSpec";

const inside = (b: NonNullable<ReturnType<typeof padBox>>, w: number, h: number, out: number) => {
  expect(b.extract.left + b.extract.width).toBeLessThanOrEqual(w);
  expect(b.extract.top + b.extract.height).toBeLessThanOrEqual(h);
  expect(b.place.left + b.place.width).toBeLessThanOrEqual(out);
  expect(b.place.top + b.place.height).toBeLessThanOrEqual(out);
};

describe("cake photo fit", () => {
  it("fits a portrait photo whole, centred, with side margins", () => {
    const b = padBox(fitCrop(3000, 4000), 3000, 4000, 1200)!;
    expect(b.extract).toEqual({ left: 0, top: 0, width: 3000, height: 4000 });
    expect(b.place).toEqual({ left: 150, top: 0, width: 900, height: 1200 });
  });

  it("fits a landscape photo whole, with top and bottom margins", () => {
    const b = padBox(fitCrop(4000, 3000), 4000, 3000, 1200)!;
    expect(b.place).toEqual({ left: 0, top: 150, width: 1200, height: 900 });
  });

  it("a crop fully inside the photo fills the canvas", () => {
    const b = padBox({ x: 0.25, y: 0, width: 0.75, height: 1 }, 4000, 3000, 1200)!;
    expect(b.extract).toEqual({ left: 1000, top: 0, width: 3000, height: 3000 });
    expect(b.place).toEqual({ left: 0, top: 0, width: 1200, height: 1200 });
  });

  it("keeps hostile input inside the image and the canvas", () => {
    for (const c of [
      { x: NaN, y: Infinity, width: -1, height: 1e9 },
      { x: -50, y: -50, width: 50, height: 50 },
      { x: 0.999, y: 0.999, width: 5, height: 5 },
    ]) {
      const b = padBox(c, 3000, 4000, 1200);
      if (b) inside(b, 3000, 4000, 1200);
    }
    expect(padBox({ x: 0.999, y: 0.999, width: 0.001, height: 0.001 }, 3000, 4000, 1200)).toBeNull();
  });
});
