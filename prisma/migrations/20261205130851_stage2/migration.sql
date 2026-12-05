-- CreateTable
CREATE TABLE "CourierAccount" (
    "shop" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "credentialsEncrypted" TEXT,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("shop", "code")
);

-- CreateTable
CREATE TABLE "AppSettings" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "stuckDays" INTEGER NOT NULL DEFAULT 4,
    "trackingWindowDays" INTEGER NOT NULL DEFAULT 60,
    "updatedAt" DATETIME NOT NULL
);
