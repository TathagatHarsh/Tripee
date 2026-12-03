-- Delivery locations: the shop's own kitchens and how far each delivers.
-- Additive only. Safe to apply before the code is deployed (old code never reads it).
CREATE TABLE "DeliveryLocation" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusKm" DOUBLE PRECISION NOT NULL DEFAULT 5,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DeliveryLocation_pkey" PRIMARY KEY ("id")
);

-- No policies, on purpose: see 1_enable_rls.
ALTER TABLE "DeliveryLocation" ENABLE ROW LEVEL SECURITY;

-- The two launch locations the client gave on 2026-12-03, 5 km each.
INSERT INTO "DeliveryLocation" ("id", "name", "latitude", "longitude", "radiusKm", "isActive", "updatedAt") VALUES
    ('launch-location-1', 'Location 1', 17.535976, 78.481781, 5, true, CURRENT_TIMESTAMP),
    ('launch-location-2', 'Makers of cakes, Alwal', 17.5118213, 78.5134684, 5, true, CURRENT_TIMESTAMP);
