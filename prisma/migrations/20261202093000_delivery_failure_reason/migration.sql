-- Partners can say why a delivery failed. Nullable column only.
ALTER TABLE "deliveries" ADD COLUMN "failureReason" TEXT;
