-- Partner account deletion waits 48 hours after the request (decided 3 Dec 2026).
-- Nullable columns and one with a default.
-- AlterTable
ALTER TABLE "staff_users" ADD COLUMN     "deletionForfeitsBalance" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "deletionRequestedAt" TIMESTAMP(3),
ADD COLUMN     "deletionScheduledFor" TIMESTAMP(3);
