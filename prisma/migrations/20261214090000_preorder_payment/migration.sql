-- Paying for a pre-order (decided 12 Dec 2026): accepting a quote makes a
-- marketplace commitment order. The admin picks the weight class when
-- quoting, which sets the fee; an accepted quote not paid in 48 hours lapses.
-- AlterEnum
ALTER TYPE "PreOrderStatus" ADD VALUE 'EXPIRED';

-- AlterTable
ALTER TABLE "pre_order_requests" ADD COLUMN     "commitmentFee" DECIMAL(10,2),
ADD COLUMN     "massClass" "MassClass";

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "preOrderId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "orders_preOrderId_key" ON "orders"("preOrderId");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_preOrderId_fkey" FOREIGN KEY ("preOrderId") REFERENCES "pre_order_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
