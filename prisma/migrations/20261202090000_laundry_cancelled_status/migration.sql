-- Laundry orders nobody paid for are now cancelled automatically, like
-- marketplace and food orders. Adds one enum value; existing rows unchanged.
ALTER TYPE "LaundryStatus" ADD VALUE 'CANCELLED';
