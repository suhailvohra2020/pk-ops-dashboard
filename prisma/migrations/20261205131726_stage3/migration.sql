-- AlterTable
ALTER TABLE "Order" ADD COLUMN "detailsSyncedAt" DATETIME;
ALTER TABLE "Order" ADD COLUMN "returnStatus" TEXT;

-- CreateTable
CREATE TABLE "RefundLineItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "refundId" TEXT NOT NULL,
    "lineItemId" TEXT,
    "title" TEXT NOT NULL,
    "sku" TEXT,
    "quantity" INTEGER NOT NULL,
    "amount" REAL NOT NULL,
    "restockType" TEXT,
    "restocked" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "RefundLineItem_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Return" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "shopifyReturnId" TEXT,
    "shipmentId" TEXT,
    "name" TEXT,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "reasonNote" TEXT,
    "items" TEXT,
    "startedAt" DATETIME NOT NULL,
    "closedAt" DATETIME,
    "receivedBack" BOOLEAN NOT NULL DEFAULT false,
    "restockedManual" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Return_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Return_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Refund" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "shopifyReturnId" TEXT,
    "restocked" BOOLEAN NOT NULL DEFAULT false,
    "reasonCategory" TEXT,
    "reasonText" TEXT,
    "reasonSource" TEXT,
    CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Refund" ("amount", "createdAt", "id", "note", "orderId", "reasonCategory", "reasonSource", "reasonText") SELECT "amount", "createdAt", "id", "note", "orderId", "reasonCategory", "reasonSource", "reasonText" FROM "Refund";
DROP TABLE "Refund";
ALTER TABLE "new_Refund" RENAME TO "Refund";
CREATE INDEX "Refund_orderId_idx" ON "Refund"("orderId");
CREATE INDEX "Refund_createdAt_idx" ON "Refund"("createdAt");
CREATE INDEX "Refund_reasonCategory_idx" ON "Refund"("reasonCategory");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "RefundLineItem_refundId_idx" ON "RefundLineItem"("refundId");

-- CreateIndex
CREATE UNIQUE INDEX "Return_shopifyReturnId_key" ON "Return"("shopifyReturnId");

-- CreateIndex
CREATE UNIQUE INDEX "Return_shipmentId_key" ON "Return"("shipmentId");

-- CreateIndex
CREATE INDEX "Return_orderId_idx" ON "Return"("orderId");

-- CreateIndex
CREATE INDEX "Return_source_startedAt_idx" ON "Return"("source", "startedAt");
