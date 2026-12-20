-- Link health + company type on jobs
ALTER TABLE "jobs"
  ADD COLUMN "link_status" TEXT,
  ADD COLUMN "link_checked_at" TIMESTAMP(3),
  ADD COLUMN "company_type" TEXT;

-- Per-user relevance feedback (thumbs up / down / dismiss) used to tune recommendations
CREATE TABLE "job_feedback" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "job_id" UUID NOT NULL,
  "signal" TEXT NOT NULL,
  "reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "job_feedback_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "job_feedback_user_id_job_id_key" ON "job_feedback"("user_id", "job_id");
CREATE INDEX "job_feedback_user_id_signal_idx" ON "job_feedback"("user_id", "signal");
ALTER TABLE "job_feedback" ADD CONSTRAINT "job_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "job_feedback" ADD CONSTRAINT "job_feedback_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Saved searches (in-app job alerts)
CREATE TABLE "saved_searches" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "filters" JSONB NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "last_checked_at" TIMESTAMP(3),
  "last_notified_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "saved_searches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "saved_searches_user_id_is_active_idx" ON "saved_searches"("user_id", "is_active");
ALTER TABLE "saved_searches" ADD CONSTRAINT "saved_searches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Auto-apply rules (queue matching jobs automatically; user still reviews before submit)
CREATE TABLE "auto_apply_rules" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "min_match_score" INTEGER NOT NULL DEFAULT 80,
  "job_types" JSONB,
  "locations" JSONB,
  "min_stipend" INTEGER,
  "min_salary" INTEGER,
  "max_per_day" INTEGER NOT NULL DEFAULT 10,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "auto_apply_rules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "auto_apply_rules_user_id_is_active_idx" ON "auto_apply_rules"("user_id", "is_active");
ALTER TABLE "auto_apply_rules" ADD CONSTRAINT "auto_apply_rules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
