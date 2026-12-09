ALTER TABLE "jobs"
  ADD COLUMN IF NOT EXISTS "custom_questions" JSONB;
