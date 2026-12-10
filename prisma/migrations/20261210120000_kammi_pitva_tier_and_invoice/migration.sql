-- Kammi: third free tier (PITVA), awaiting-confirmation status, and invoice
-- fields mirroring Order. Adding an enum value is one-way; Postgres cannot
-- remove it without recreating the type.
ALTER TYPE "KammiTier" ADD VALUE 'PITVA';
ALTER TYPE "BookingStatus" ADD VALUE 'AWAITING_CONFIRMATION';

ALTER TABLE "KammiBooking"
    ADD COLUMN "stripeCustomerId" TEXT,
    ADD COLUMN "stripeInvoiceId" TEXT,
    ADD COLUMN "invoiceNumber" TEXT,
    ADD COLUMN "invoiceDueAt" TIMESTAMP(3),
    ADD COLUMN "invoiceSentAt" TIMESTAMP(3),
    ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "KammiBooking_stripeInvoiceId_key" ON "KammiBooking"("stripeInvoiceId");
CREATE UNIQUE INDEX "KammiBooking_invoiceNumber_key" ON "KammiBooking"("invoiceNumber");
