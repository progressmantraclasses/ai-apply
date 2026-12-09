ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'RECRUITER';

DO $$ BEGIN
  CREATE TYPE "JobApplicationMode" AS ENUM ('EXTERNAL_PORTAL', 'OUR_PLATFORM');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "company_domain" TEXT,
  ADD COLUMN IF NOT EXISTS "company_name" TEXT;

CREATE INDEX IF NOT EXISTS "users_company_domain_role_idx" ON "users" ("company_domain", "role");

ALTER TABLE "jobs"
  ADD COLUMN IF NOT EXISTS "recruiter_user_id" UUID,
  ADD COLUMN IF NOT EXISTS "application_mode" "JobApplicationMode" NOT NULL DEFAULT 'EXTERNAL_PORTAL';

DO $$ BEGIN
  ALTER TABLE "jobs"
    ADD CONSTRAINT "jobs_recruiter_user_id_fkey"
    FOREIGN KEY ("recruiter_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE INDEX IF NOT EXISTS "jobs_recruiter_user_id_created_at_idx" ON "jobs" ("recruiter_user_id", "created_at" DESC);
