-- Section-level visibility condition, same JSONB shape as ItemQuestion.showIf.
ALTER TABLE "QuestionSection" ADD COLUMN "showIf" JSONB;
