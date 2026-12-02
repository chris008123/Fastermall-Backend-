-- A commitment order cancelled by the customer keeps its delivery fee.
-- Column with a default only.
-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "feeForfeited" BOOLEAN NOT NULL DEFAULT false;
