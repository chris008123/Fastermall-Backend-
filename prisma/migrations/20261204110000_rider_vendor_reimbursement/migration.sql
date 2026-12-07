-- Food: what the rider paid the restaurant, and when it was paid back into
-- their balance (4 Dec 2026). Nullable columns only.
-- AlterTable
ALTER TABLE "deliveries" ADD COLUMN     "vendorPaidAmount" DECIMAL(10,2),
ADD COLUMN     "vendorPaidAt" TIMESTAMP(3),
ADD COLUMN     "vendorReimbursedAt" TIMESTAMP(3);
