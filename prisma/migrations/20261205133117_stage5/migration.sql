-- CreateTable
CREATE TABLE "ProductCost" (
    "shop" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "productTitle" TEXT NOT NULL,
    "variantTitle" TEXT,
    "sku" TEXT,
    "manualCost" REAL,
    "shopifyCost" REAL,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("shop", "variantId")
);

-- CreateIndex
CREATE INDEX "ProductCost_shop_sku_idx" ON "ProductCost"("shop", "sku");
