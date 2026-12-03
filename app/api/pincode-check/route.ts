import { z } from "zod";
import { callerKey, crossSite, rateLimit, tooMany } from "@/lib/apiGuard";
import { tryCatalogSnapshot } from "@/lib/catalogData";
import { isCovered, pincodeVerdict } from "@/lib/coverage";
import { db, hasDatabase } from "@/lib/db";
import { checkDeliveryServiceability } from "@/lib/delivery";
import { geocodePincode } from "@/lib/mapping";

const Body = z.object({ pincode: z.string().regex(/^\d{6}$/) });

/**
 * "Do you deliver to my pincode?" from the cake page. Answers yes, partly, no,
 * or unknown (the map has no such pincode). Like /api/serviceability, only the
 * answer leaves the server, never the delivery locations.
 */
export async function POST(req: Request) {
  if (crossSite(req)) return Response.json({ error: "Not authorised" }, { status: 403 });
  const limit = rateLimit("pincode-check", callerKey(req), { max: 30, windowSeconds: 60 });
  if (!limit.ok) return tooMany(limit, "pincode checks");
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Enter a six-digit pincode" }, { status: 400 });
  const { pincode } = body.data;

  /* Checkout refuses a pincode in no delivery zone, whatever the map says. */
  const catalog = await tryCatalogSnapshot();
  if (catalog && !checkDeliveryServiceability({ postalCode: pincode }, catalog).serviceable)
    return Response.json({ verdict: "no" });

  let centre;
  try {
    centre = await geocodePincode(pincode);
  } catch {
    return Response.json({ error: "Pincode check is unavailable. Use your location instead." }, { status: 503 });
  }
  if (!centre) return Response.json({ verdict: "unknown" });

  const locations = hasDatabase()
    ? await db.deliveryLocation.findMany({
        where: { isActive: true },
        select: { latitude: true, longitude: true, radiusKm: true, isActive: true },
      })
    : [];
  return Response.json({ verdict: pincodeVerdict(await isCovered(centre), locations, centre) });
}
