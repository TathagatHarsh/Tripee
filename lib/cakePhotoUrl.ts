const FILLING_PHOTOS = new Set([
  "/presets/strawberry-cream.webp",
  "/presets/american-blueberry.webp",
  "/presets/strawberry-cheesecake.webp",
  "/presets/blueberry-cheesecake.webp",
]);

/**
 * Preset slugs whose `/presets/<slug>.webp` is a real studio photo, not a
 * render. `npm run shoot:presets` skips these so it never paints over them.
 */
export const PHOTOGRAPHED = new Set([
  "tiramisu-chocolate",
  "chocolate-truffle",
  "lotus-biscoff",
  "chocolate-hazelnut",
  "chocolate-overloaded",
  "red-rose-anniversary",
]);

const photoSlug = (src: string) => /^\/presets\/([a-z0-9-]+)\.webp$/.exec(src)?.[1];

/** Refresh cached preset photos without changing uploaded catalogue images. */
export function cakePhotoUrl(src: string): string {
  if (FILLING_PHOTOS.has(src)) return `${src}?v=filling-1`;
  const slug = photoSlug(src);
  return slug && PHOTOGRAPHED.has(slug) ? `${src}?v=photo-1` : src;
}
