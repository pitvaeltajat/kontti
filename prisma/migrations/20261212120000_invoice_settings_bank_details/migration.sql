-- Self-issued invoices print the troop's own bank account instead of a
-- Stripe-issued virtual account. Empty defaults keep existing rows valid.
ALTER TABLE "InvoiceSettings"
    ADD COLUMN "iban" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "bic" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "accountHolder" TEXT NOT NULL DEFAULT '';
