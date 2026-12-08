-- Questions that change an event's price, phase 1: option price deltas, a
-- NUMBER unit price and a per-participant price. Additive only - nothing is
-- dropped. Existing participants inherit their order line's price.

-- AlterTable
ALTER TABLE "ItemQuestion" ADD COLUMN "unitPriceCents" INTEGER;

-- AlterTable
ALTER TABLE "Participant" ADD COLUMN "priceCents" INTEGER NOT NULL DEFAULT 0;

-- Backfill each participant with the price of its order line.
UPDATE "Participant" p SET "priceCents" = ol."priceCents" FROM "OrderLine" ol WHERE p."orderLineId" = ol."id";
