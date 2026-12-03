import { haversine, type Point } from "./assignmentRules";
import { inHyderabad } from "./location";

export type CoverageVendor = {
  latitude: number | null;
  longitude: number | null;
  serviceRadiusKm: number;
  isActive: boolean;
  isAcceptingOrders: boolean;
  locationSetAt: Date | null;
};

/**
 * Whether some bakery that can take work today has this pin inside its
 * delivery radius. Straight-line on purpose: checkout needs a fast yes or no,
 * and road distance stays the assignment engine's job. The pincode zones
 * (lib/delivery) are checked separately; an order needs both.
 */
export function coversPoint(vendors: CoverageVendor[], point: Point): boolean {
  return vendors.some(
    (v) =>
      v.isActive &&
      v.isAcceptingOrders &&
      v.locationSetAt !== null &&
      v.latitude !== null &&
      v.longitude !== null &&
      haversine({ lat: v.latitude, lng: v.longitude }, point) <= v.serviceRadiusKm,
  );
}

export type CoverageLocation = {
  latitude: number;
  longitude: number;
  radiusKm: number;
  isActive: boolean;
};

/** Whether one of the shop's own active delivery locations reaches this pin. */
export function locationsCover(locations: CoverageLocation[], point: Point): boolean {
  return locations.some(
    (l) => l.isActive && haversine({ lat: l.latitude, lng: l.longitude }, point) <= l.radiusKm,
  );
}

export type PincodeVerdict = "yes" | "partly" | "no";

/**
 * How far past a radius a pincode's centre may sit and still be "partly"
 * delivered: a pincode spans a few km, so its edge can reach into a circle.
 */
export const PARTLY_KM = 2;

/**
 * The pincode checker's answer from the pincode's centre point. A guide only:
 * checkout still checks the customer's exact pin with isCovered.
 */
export function pincodeVerdict(centreCovered: boolean, locations: CoverageLocation[], centre: Point): PincodeVerdict {
  if (centreCovered) return "yes";
  return locations.some(
    (l) => l.isActive && haversine({ lat: l.latitude, lng: l.longitude }, centre) <= l.radiusKm + PARTLY_KM,
  )
    ? "partly"
    : "no";
}

/**
 * `SERVICE_AREA=hyderabad` treats every pin in the city as deliverable,
 * whatever bakeries are mapped: for demos and launch, before bakery locations
 * and radii are filled in. Unset, coverage comes from the bakeries alone.
 *
 * ponytail: one hard-coded city box; a list of areas if the shop leaves
 * Hyderabad.
 */
export function serviceAreaCovers(point: Point, area: string | undefined): boolean {
  return area === "hyderabad" && inHyderabad(point);
}

/**
 * The service area, else the shop's delivery locations (admin, Delivery page),
 * else the live bakeries (not while ADMIN_KITCHEN is on). Server only.
 */
export async function isCovered(point: Point): Promise<boolean> {
  if (serviceAreaCovers(point, process.env.SERVICE_AREA)) return true;
  const { db } = await import("./db");
  const locations = await db.deliveryLocation.findMany({
    where: { isActive: true },
    select: { latitude: true, longitude: true, radiusKm: true, isActive: true },
  });
  if (locationsCover(locations, point)) return true;
  /* ADMIN_KITCHEN: the admin makes and delivers every order, so no bakery's radius counts. */
  if (process.env.ADMIN_KITCHEN === "true") return false;
  const vendors = await db.vendor.findMany({
    where: { isActive: true, isAcceptingOrders: true, locationSetAt: { not: null } },
    select: { latitude: true, longitude: true, serviceRadiusKm: true, isActive: true, isAcceptingOrders: true, locationSetAt: true },
  });
  return coversPoint(vendors, point);
}
