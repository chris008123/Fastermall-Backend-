-- Partners can delete their own account (personal data wiped, row kept).
-- Nullable column only.
-- AlterTable
ALTER TABLE "staff_users" ADD COLUMN     "deletedAt" TIMESTAMP(3);

