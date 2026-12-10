-- The Kammi payment-link flow is removed; these columns are now dead.
ALTER TABLE "KammiBooking" DROP COLUMN "paymentToken";
ALTER TABLE "KammiBooking" DROP COLUMN "paymentReminderCount";
