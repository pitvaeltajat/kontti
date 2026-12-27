-- Bearer capability required by the payment endpoint. Additive, nullable and
-- unique; existing orders keep a NULL token and are not resumable.
ALTER TABLE "Order" ADD COLUMN "paymentAccessToken" TEXT;
CREATE UNIQUE INDEX "Order_paymentAccessToken_key" ON "Order"("paymentAccessToken");
