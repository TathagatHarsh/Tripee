/**
 * Shrink a phone photo in the browser so it fits under the upload limit.
 *
 * A 12MP phone photo is 5–12MB, and Vercel refuses any request body over 4.5MB
 * before our code runs, so the limit cannot simply be raised. The server
 * resizes every photo to 1600px anyway (lib/storage), so sending a 2400px JPEG
 * loses nothing the shop would have shown. Files already under `maxBytes` are
 * returned untouched. Crops are fractions of the image, so they survive the
 * resize unchanged.
 */
export async function shrinkPhoto(file: File, maxBytes: number, maxEdge = 2400): Promise<File> {
  if (file.size <= maxBytes) return file;

  // `from-image` bakes the EXIF rotation in, so the server sees an upright photo.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    for (const [edge, quality] of [[maxEdge, 0.9], [maxEdge, 0.8], [1800, 0.8]] as const) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (blob && blob.size <= maxBytes) {
        return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
      }
    }
  } finally {
    bitmap.close();
  }
  return file; // still too big: the caller's size check explains it
}
