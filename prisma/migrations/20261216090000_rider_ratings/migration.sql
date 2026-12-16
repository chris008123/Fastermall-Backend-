-- Customers rate the rider of a delivered food order (decided 16 Dec 2026).
-- CreateTable
CREATE TABLE "rider_ratings" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "rider_ratings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rider_ratings_deliveryId_key" ON "rider_ratings"("deliveryId");

-- CreateIndex
CREATE INDEX "rider_ratings_partnerId_createdAt_idx" ON "rider_ratings"("partnerId", "createdAt");

-- AddForeignKey
ALTER TABLE "rider_ratings" ADD CONSTRAINT "rider_ratings_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rider_ratings" ADD CONSTRAINT "rider_ratings_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "delivery_partner_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rider_ratings" ADD CONSTRAINT "rider_ratings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

