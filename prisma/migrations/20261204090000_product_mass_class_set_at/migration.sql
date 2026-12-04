-- When an admin last set a product's weight class (4 Dec 2026). Null = never
-- checked; the marketplace commitment can't be switched on while any are null.
-- AlterTable
ALTER TABLE "products" ADD COLUMN     "massClassSetAt" TIMESTAMP(3);
