-- AlterTable
ALTER TABLE "CourierAccount" ADD COLUMN "codFeeFlat" REAL;
ALTER TABLE "CourierAccount" ADD COLUMN "codFeePercent" REAL;
ALTER TABLE "CourierAccount" ADD COLUMN "defaultReturn" REAL;
ALTER TABLE "CourierAccount" ADD COLUMN "defaultShipping" REAL;

-- CreateTable
CREATE TABLE "SettlementImport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "csv" TEXT,
    "mapping" TEXT,
    "rows" INTEGER NOT NULL DEFAULT 0,
    "matched" INTEGER NOT NULL DEFAULT 0,
    "unmatched" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AppSettings" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "stuckDays" INTEGER NOT NULL DEFAULT 4,
    "trackingWindowDays" INTEGER NOT NULL DEFAULT 60,
    "paymentDueDays" INTEGER NOT NULL DEFAULT 7,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_AppSettings" ("shop", "stuckDays", "trackingWindowDays", "updatedAt") SELECT "shop", "stuckDays", "trackingWindowDays", "updatedAt" FROM "AppSettings";
DROP TABLE "AppSettings";
ALTER TABLE "new_AppSettings" RENAME TO "AppSettings";
CREATE TABLE "new_Shipment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "courierCode" TEXT NOT NULL,
    "trackingNumber" TEXT NOT NULL,
    "trackingCompany" TEXT,
    "trackingUrl" TEXT,
    "fulfillmentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'BOOKED',
    "rawStatus" TEXT,
    "statusSource" TEXT NOT NULL DEFAULT 'SHOPIFY',
    "bookedAt" DATETIME,
    "deliveredAt" DATETIME,
    "lastEventAt" DATETIME,
    "lastCheckedAt" DATETIME,
    "lastError" TEXT,
    "isStuck" BOOLEAN NOT NULL DEFAULT false,
    "codAmount" REAL,
    "shippingCharge" REAL,
    "returnCharge" REAL,
    "codFee" REAL,
    "codPaid" BOOLEAN NOT NULL DEFAULT false,
    "codPaidAmount" REAL,
    "codPaidAt" DATETIME,
    "paymentRef" TEXT,
    "chargeSource" TEXT,
    "courierPaymentStatus" TEXT,
    "lastPaymentCheckAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Shipment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Shipment" ("bookedAt", "codAmount", "codFee", "courierCode", "createdAt", "deliveredAt", "fulfillmentId", "id", "isStuck", "lastCheckedAt", "lastError", "lastEventAt", "orderId", "rawStatus", "returnCharge", "shippingCharge", "status", "statusSource", "trackingCompany", "trackingNumber", "trackingUrl", "updatedAt") SELECT "bookedAt", "codAmount", "codFee", "courierCode", "createdAt", "deliveredAt", "fulfillmentId", "id", "isStuck", "lastCheckedAt", "lastError", "lastEventAt", "orderId", "rawStatus", "returnCharge", "shippingCharge", "status", "statusSource", "trackingCompany", "trackingNumber", "trackingUrl", "updatedAt" FROM "Shipment";
DROP TABLE "Shipment";
ALTER TABLE "new_Shipment" RENAME TO "Shipment";
CREATE INDEX "Shipment_trackingNumber_idx" ON "Shipment"("trackingNumber");
CREATE INDEX "Shipment_courierCode_status_idx" ON "Shipment"("courierCode", "status");
CREATE UNIQUE INDEX "Shipment_orderId_trackingNumber_key" ON "Shipment"("orderId", "trackingNumber");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "SettlementImport_shop_createdAt_idx" ON "SettlementImport"("shop", "createdAt");
