-- Registration questions redesign, phase 1: sections, richer questions and a
-- reusable template library. Additive only - nothing is dropped.
--
-- NOTE: adding a value to an enum is one-way. Postgres cannot remove 'DIETARY'
-- from "QuestionType" without recreating the type, so this migration is not
-- reversible in place.

-- AlterEnum
ALTER TYPE "QuestionType" ADD VALUE 'DIETARY';

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "questionsInitialized" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ItemQuestion" ADD COLUMN     "helpText" TEXT,
ADD COLUMN     "minSelections" INTEGER,
ADD COLUMN     "maxSelections" INTEGER,
ADD COLUMN     "showIf" JSONB,
ADD COLUMN     "sectionId" TEXT,
ADD COLUMN     "defaultKey" TEXT;

-- CreateTable
CREATE TABLE "QuestionSection" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "defaultKey" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuestionSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestionTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "payload" JSONB NOT NULL,
    "createdByEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuestionTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ItemQuestion_sectionId_idx" ON "ItemQuestion"("sectionId");

-- CreateIndex
CREATE INDEX "QuestionSection_itemId_idx" ON "QuestionSection"("itemId");

-- AddForeignKey
ALTER TABLE "ItemQuestion" ADD CONSTRAINT "ItemQuestion_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "QuestionSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestionSection" ADD CONSTRAINT "QuestionSection_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
