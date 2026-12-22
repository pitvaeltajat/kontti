-- Payment reminders an admin has approved and sent for an overdue invoice.
ALTER TABLE "Order" ADD COLUMN "reminderCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "reminderSentAt" TIMESTAMP(3);
ALTER TABLE "KammiBooking" ADD COLUMN "reminderCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "reminderSentAt" TIMESTAMP(3);
