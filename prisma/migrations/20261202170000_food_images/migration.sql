-- Uploaded photos for food vendors and menu items. Nullable columns only.
-- AlterTable
ALTER TABLE "food_vendors" ADD COLUMN     "imagePath" TEXT,
ADD COLUMN     "thumbnailPath" TEXT,
ADD COLUMN     "thumbnailUrl" TEXT;

-- AlterTable
ALTER TABLE "menu_items" ADD COLUMN     "imagePath" TEXT,
ADD COLUMN     "thumbnailPath" TEXT,
ADD COLUMN     "thumbnailUrl" TEXT;

