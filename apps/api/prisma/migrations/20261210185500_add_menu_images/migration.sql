-- CreateTable
CREATE TABLE "MenuImage" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MenuImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MenuImage_restaurantId_idx" ON "MenuImage"("restaurantId");

-- AddForeignKey
ALTER TABLE "MenuImage" ADD CONSTRAINT "MenuImage_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill starter menu items with bundled food photos when missing
UPDATE "MenuItem"
SET "imageUrl" = CASE "name"
  WHEN 'Doro Wat' THEN '/images/menu/doro-wat.jpg'
  WHEN 'Tibs' THEN '/images/menu/tibs.jpg'
  WHEN 'Shiro' THEN '/images/menu/shiro.jpg'
  WHEN 'Injera' THEN '/images/menu/injera.jpg'
  WHEN 'Macchiato' THEN '/images/menu/macchiato.jpg'
  ELSE "imageUrl"
END
WHERE ("imageUrl" IS NULL OR btrim("imageUrl") = '')
  AND "name" IN ('Doro Wat', 'Tibs', 'Shiro', 'Injera', 'Macchiato');
