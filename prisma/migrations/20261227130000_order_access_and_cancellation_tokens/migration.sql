-- Customer order-page capability and reusable cancellation-link token. Additive,
-- nullable and unique; existing orders keep NULL tokens and are not affected.
ALTER TABLE "Order" ADD COLUMN "orderAccessToken" TEXT;
ALTER TABLE "Order" ADD COLUMN "cancellationToken" TEXT;
ALTER TABLE "Order" ADD COLUMN "cancellationTokenExpiresAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN "cancellationLinkSentAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Order_orderAccessToken_key" ON "Order"("orderAccessToken");
CREATE UNIQUE INDEX "Order_cancellationToken_key" ON "Order"("cancellationToken");
