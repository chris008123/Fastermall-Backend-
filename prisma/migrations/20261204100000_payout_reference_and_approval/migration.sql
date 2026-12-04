-- Cash-outs: transfer reference and who paid it, and a second admin's
-- approval above CASH_OUT_SECOND_APPROVAL_ABOVE_PESEWAS (4 Dec 2026).
-- Nullable columns only.
-- AlterTable
ALTER TABLE "payout_requests" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "paidById" TEXT,
ADD COLUMN     "transferReference" TEXT;
