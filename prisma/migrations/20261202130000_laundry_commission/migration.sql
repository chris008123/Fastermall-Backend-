-- Laundry vendor settlement: each order keeps the commission rate it was
-- placed with and the split; admins record payouts to the vendor.
-- Nullable columns and a new table only.
-- AlterTable
ALTER TABLE "laundry_orders" ADD COLUMN     "commissionAmount" DECIMAL(10,2),
ADD COLUMN     "commissionRate" DECIMAL(5,2),
ADD COLUMN     "vendorEarning" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "laundry_vendor_payouts" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'MOBILE_MONEY',
    "reference" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "laundry_vendor_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "laundry_vendor_payouts_vendorId_createdAt_idx" ON "laundry_vendor_payouts"("vendorId", "createdAt");

-- AddForeignKey
ALTER TABLE "laundry_vendor_payouts" ADD CONSTRAINT "laundry_vendor_payouts_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "laundry_vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

