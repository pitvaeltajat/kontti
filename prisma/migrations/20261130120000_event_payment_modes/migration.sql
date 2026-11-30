-- Per-event payment modes: INSTANT (default online), FREE and INVOICE.
CREATE TYPE "EventPaymentMode" AS ENUM ('INSTANT', 'FREE', 'INVOICE');

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "invoiceDueDate" TIMESTAMP(3),
ADD COLUMN     "invoiceTermDays" INTEGER,
ADD COLUMN     "paymentMode" "EventPaymentMode" NOT NULL DEFAULT 'INSTANT';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "invoiceNumber" TEXT;

-- CreateTable
CREATE TABLE "InvoiceSettings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "legalName" TEXT NOT NULL DEFAULT '',
    "businessId" TEXT NOT NULL DEFAULT '',
    "vatStatus" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "postal" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "website" TEXT NOT NULL DEFAULT '',
    "vatNote" TEXT NOT NULL DEFAULT '',
    "refPrefix" TEXT NOT NULL DEFAULT '',
    "termDays" INTEGER NOT NULL DEFAULT 14,
    "footer" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "InvoiceSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Order_invoiceNumber_key" ON "Order"("invoiceNumber");

-- Sequential invoice numbers are allocated with nextval(), independent of any
-- table row, so two invoices can never share a number.
CREATE SEQUENCE IF NOT EXISTS "InvoiceNumber_seq";
