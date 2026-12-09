-- Enable PostgreSQL trigram extension for sub-10ms ILIKE search across 1M+ users and jobs
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Trigram GIN indexes for instant partial email / name / job search
CREATE INDEX IF NOT EXISTS "users_email_trgm_idx" ON "users" USING GIN ("email" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "users_display_name_trgm_idx" ON "users" USING GIN ("display_name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "jobs_title_trgm_idx" ON "jobs" USING GIN ("title" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "jobs_company_name_trgm_idx" ON "jobs" USING GIN ("company_name" gin_trgm_ops);

-- Keyset pagination & filter indexes across core high-volume tables
CREATE INDEX IF NOT EXISTS "users_created_at_id_idx" ON "users" ("created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "users_role_created_at_idx" ON "users" ("role", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "users_is_active_created_at_idx" ON "users" ("is_active", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "users_last_extension_seen_at_idx" ON "users" ("last_extension_seen_at" DESC);
CREATE INDEX IF NOT EXISTS "users_last_web_seen_at_idx" ON "users" ("last_web_seen_at" DESC);
CREATE INDEX IF NOT EXISTS "users_auth_provider_idx" ON "users" ("auth_provider");

CREATE INDEX IF NOT EXISTS "subscriptions_status_ends_at_idx" ON "subscriptions" ("status", "ends_at");

CREATE INDEX IF NOT EXISTS "payment_transactions_created_at_id_idx" ON "payment_transactions" ("created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "payment_transactions_status_created_at_idx" ON "payment_transactions" ("status", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "jobs_created_at_id_idx" ON "jobs" ("created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "applications_created_at_id_idx" ON "applications" ("created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "applications_status_created_at_idx" ON "applications" ("status", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "automation_sessions_started_at_id_idx" ON "automation_sessions" ("started_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "automation_sessions_platform_started_at_idx" ON "automation_sessions" ("platform", "started_at" DESC);

CREATE INDEX IF NOT EXISTS "ai_generations_created_at_id_idx" ON "ai_generations" ("created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "ai_generations_provider_created_at_idx" ON "ai_generations" ("provider", "created_at" DESC);
