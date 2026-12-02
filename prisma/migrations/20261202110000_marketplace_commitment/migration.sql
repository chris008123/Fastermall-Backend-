-- Marketplace commitment (agreed 20 Nov / 2 Dec 2026): the delivery fee is
-- paid online at checkout by weight class, the items on delivery.
-- New type, columns with defaults and a nullable column only.
CREATE TYPE "MassClass" AS ENUM ('NORMAL', 'MEDIUM', 'HEAVY');

ALTER TABLE "products" ADD COLUMN "massClass" "MassClass" NOT NULL DEFAULT 'NORMAL';

ALTER TABLE "orders" ADD COLUMN "amountDueOnDelivery" DECIMAL(10,2) NOT NULL DEFAULT 0;

ALTER TABLE "payments" ADD COLUMN "balanceOrderId" TEXT;
CREATE UNIQUE INDEX "payments_balanceOrderId_key" ON "payments"("balanceOrderId");
ALTER TABLE "payments" ADD CONSTRAINT "payments_balanceOrderId_fkey" FOREIGN KEY ("balanceOrderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
