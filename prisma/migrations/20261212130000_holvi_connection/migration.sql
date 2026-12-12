-- CreateEnum
CREATE TYPE "HolviConnectionStatus" AS ENUM ('CONNECTED', 'NEEDS_REAUTH', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "HolviPaymentStatus" AS ENUM ('UNMATCHED', 'MATCHED', 'PARTIAL', 'DISMISSED');

-- CreateTable
CREATE TABLE "HolviConnection" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "refreshTokenEnc" TEXT NOT NULL,
    "accessTokenEnc" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "accountUuid" TEXT NOT NULL,
    "companyUuid" TEXT,
    "workspaceHandle" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "connectedByEmail" TEXT,
    "status" "HolviConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
    "lastReconciledAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HolviConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HolviPayment" (
    "id" TEXT NOT NULL,
    "transactionUuid" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "direction" TEXT NOT NULL DEFAULT 'in',
    "bookingDate" DATE NOT NULL,
    "valueDate" DATE,
    "structuredReference" TEXT,
    "unstructuredReference" TEXT,
    "counterpartyName" TEXT,
    "status" "HolviPaymentStatus" NOT NULL DEFAULT 'UNMATCHED',
    "matchedOrderId" TEXT,
    "matchedAt" TIMESTAMP(3),
    "matchedByEmail" TEXT,
    "dismissedAt" TIMESTAMP(3),
    "dismissedByEmail" TEXT,
    "raw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HolviPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HolviPayment_transactionUuid_key" ON "HolviPayment"("transactionUuid");

-- CreateIndex
CREATE INDEX "HolviPayment_status_bookingDate_idx" ON "HolviPayment"("status", "bookingDate");

-- CreateIndex
CREATE INDEX "HolviPayment_matchedOrderId_idx" ON "HolviPayment"("matchedOrderId");

-- AddForeignKey
ALTER TABLE "HolviPayment" ADD CONSTRAINT "HolviPayment_matchedOrderId_fkey" FOREIGN KEY ("matchedOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
