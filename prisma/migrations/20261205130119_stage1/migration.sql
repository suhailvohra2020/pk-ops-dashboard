-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "legacyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "orderNumber" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "shopifyUpdatedAt" DATETIME NOT NULL,
    "processedAt" DATETIME,
    "cancelledAt" DATETIME,
    "cancelReason" TEXT,
    "closedAt" DATETIME,
    "financialStatus" TEXT,
    "fulfillmentStatus" TEXT,
    "paymentType" TEXT NOT NULL,
    "gateways" TEXT NOT NULL,
    "customerName" TEXT,
    "phone" TEXT,
    "phoneDigits" TEXT,
    "city" TEXT,
    "province" TEXT,
    "address" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'PKR',
    "subtotal" REAL NOT NULL DEFAULT 0,
    "discounts" REAL NOT NULL DEFAULT 0,
    "shippingCharged" REAL NOT NULL DEFAULT 0,
    "tax" REAL NOT NULL DEFAULT 0,
    "total" REAL NOT NULL DEFAULT 0,
    "currentTotal" REAL NOT NULL DEFAULT 0,
    "refunded" REAL NOT NULL DEFAULT 0,
    "note" TEXT,
    "tags" TEXT,
    "courierCode" TEXT,
    "trackingNumber" TEXT,
    "deliveryStatus" TEXT NOT NULL DEFAULT 'UNFULFILLED',
    "syncedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "LineItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "variantId" TEXT,
    "productId" TEXT,
    "title" TEXT NOT NULL,
    "variantTitle" TEXT,
    "sku" TEXT,
    "quantity" INTEGER NOT NULL,
    "currentQuantity" INTEGER NOT NULL,
    "unitPrice" REAL NOT NULL,
    "totalDiscount" REAL NOT NULL DEFAULT 0,
    CONSTRAINT "LineItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Shipment" (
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Shipment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ShipmentEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shipmentId" TEXT NOT NULL,
    "at" DATETIME NOT NULL,
    "status" TEXT NOT NULL,
    "rawStatus" TEXT NOT NULL,
    "location" TEXT,
    "reason" TEXT,
    CONSTRAINT "ShipmentEvent_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orderId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "reasonCategory" TEXT,
    "reasonText" TEXT,
    "reasonSource" TEXT,
    CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SyncState" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "initialImportDoneAt" DATETIME,
    "bulkOperationId" TEXT,
    "bulkStartedAt" DATETIME,
    "lastOrderSyncAt" DATETIME,
    "lastRunAt" DATETIME,
    "lastResult" TEXT,
    "lastError" TEXT,
    "lockedUntil" DATETIME
);

-- CreateIndex
CREATE INDEX "Order_shop_createdAt_idx" ON "Order"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "Order_deliveryStatus_idx" ON "Order"("deliveryStatus");

-- CreateIndex
CREATE INDEX "Order_courierCode_idx" ON "Order"("courierCode");

-- CreateIndex
CREATE INDEX "Order_city_idx" ON "Order"("city");

-- CreateIndex
CREATE INDEX "Order_phoneDigits_idx" ON "Order"("phoneDigits");

-- CreateIndex
CREATE INDEX "Order_orderNumber_idx" ON "Order"("orderNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Order_shop_legacyId_key" ON "Order"("shop", "legacyId");

-- CreateIndex
CREATE INDEX "LineItem_orderId_idx" ON "LineItem"("orderId");

-- CreateIndex
CREATE INDEX "LineItem_variantId_idx" ON "LineItem"("variantId");

-- CreateIndex
CREATE INDEX "Shipment_trackingNumber_idx" ON "Shipment"("trackingNumber");

-- CreateIndex
CREATE INDEX "Shipment_courierCode_status_idx" ON "Shipment"("courierCode", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_orderId_trackingNumber_key" ON "Shipment"("orderId", "trackingNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentEvent_shipmentId_at_rawStatus_key" ON "ShipmentEvent"("shipmentId", "at", "rawStatus");

-- CreateIndex
CREATE INDEX "Refund_orderId_idx" ON "Refund"("orderId");

-- CreateIndex
CREATE INDEX "Refund_createdAt_idx" ON "Refund"("createdAt");
