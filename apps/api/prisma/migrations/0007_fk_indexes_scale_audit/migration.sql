-- 0007: Scale audit (target ~20k users)
-- Postgres does NOT auto-index foreign keys. Without these, every parent DELETE
-- (cascade) and every child lookup by FK does a sequential scan.

-- FK indexes
CREATE INDEX IF NOT EXISTS "job_matches_job_id_idx" ON "job_matches" ("job_id");
CREATE INDEX IF NOT EXISTS "applications_profile_id_idx" ON "applications" ("profile_id");
CREATE INDEX IF NOT EXISTS "applications_resume_id_idx" ON "applications" ("resume_id");
CREATE INDEX IF NOT EXISTS "automation_sessions_job_id_idx" ON "automation_sessions" ("job_id");
CREATE INDEX IF NOT EXISTS "automation_sessions_application_id_idx" ON "automation_sessions" ("application_id");
CREATE INDEX IF NOT EXISTS "ai_generations_application_id_idx" ON "ai_generations" ("application_id");
CREATE INDEX IF NOT EXISTS "profile_skills_skill_id_idx" ON "profile_skills" ("skill_id");
CREATE INDEX IF NOT EXISTS "payment_transactions_subscription_id_idx" ON "payment_transactions" ("subscription_id");

-- Hot user-facing list queries ("my applications", "my notifications", "my AI history")
CREATE INDEX IF NOT EXISTS "applications_user_id_created_at_idx" ON "applications" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "notifications_user_id_created_at_idx" ON "notifications" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "ai_generations_user_id_created_at_idx" ON "ai_generations" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "job_matches_job_id_match_score_idx" ON "job_matches" ("job_id", "match_score" DESC);

-- Token cleanup jobs (DELETE ... WHERE expires_at < now())
CREATE INDEX IF NOT EXISTS "refresh_tokens_expires_at_idx" ON "refresh_tokens" ("expires_at");
CREATE INDEX IF NOT EXISTS "password_reset_tokens_expires_at_idx" ON "password_reset_tokens" ("expires_at");

-- Trigram search for job location (used by Discover filters)
CREATE INDEX IF NOT EXISTS "jobs_location_trgm_idx" ON "jobs" USING GIN ("location" gin_trgm_ops);

-- Remove redundant / useless indexes (pure write overhead)
-- jobs.created_at is a prefix-duplicate of (created_at DESC, id DESC)
DROP INDEX IF EXISTS "jobs_created_at_idx";
-- plain btree on title/company_name can't serve ILIKE '%x%'; trigram GIN indexes already do
DROP INDEX IF EXISTS "jobs_title_idx";
DROP INDEX IF EXISTS "jobs_company_name_idx";
DROP INDEX IF EXISTS "jobs_location_idx";
-- 3-value low-cardinality column, planner never picks it
DROP INDEX IF EXISTS "users_auth_provider_idx";
-- covered by the (user_id, ...) composite indexes above
DROP INDEX IF EXISTS "refresh_tokens_user_id_idx" ;
CREATE INDEX IF NOT EXISTS "refresh_tokens_user_id_revoked_at_idx" ON "refresh_tokens" ("user_id", "revoked_at");
