-- Per-event invoice send mode: IMMEDIATE (default, at registration) or BATCH
-- (created and emailed later from the registrants page).
CREATE TYPE "EventInvoiceSendMode" AS ENUM ('IMMEDIATE', 'BATCH');

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "invoiceSendMode" "EventInvoiceSendMode" NOT NULL DEFAULT 'IMMEDIATE';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "invoiceSentAt" TIMESTAMP(3);
