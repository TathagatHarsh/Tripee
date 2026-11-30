-- Admin-managed /custom-cakes gallery. Additive only: safe to apply before the code is deployed.
CREATE TABLE "CustomCakePhoto" (
    "id" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "alt" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomCakePhoto_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CustomCakePhoto_group_createdAt_idx" ON "CustomCakePhoto"("group", "createdAt");

CREATE TABLE "HiddenCustomCake" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HiddenCustomCake_pkey" PRIMARY KEY ("id")
);

-- No policies, on purpose: see 1_enable_rls.
ALTER TABLE "CustomCakePhoto" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "HiddenCustomCake" ENABLE ROW LEVEL SECURITY;
