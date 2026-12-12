-- AlterTable
ALTER TABLE "HolviPayment" ADD COLUMN "matchedKammiBookingId" TEXT;

-- CreateIndex
CREATE INDEX "HolviPayment_matchedKammiBookingId_idx" ON "HolviPayment"("matchedKammiBookingId");

-- AddForeignKey
ALTER TABLE "HolviPayment" ADD CONSTRAINT "HolviPayment_matchedKammiBookingId_fkey" FOREIGN KEY ("matchedKammiBookingId") REFERENCES "KammiBooking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
