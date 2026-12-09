-- 0010: Saved company career pages for 1-by-1 & bulk testing + syncing

CREATE TABLE IF NOT EXISTS "career_pages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "url" TEXT NOT NULL,
  "company_name" TEXT NOT NULL,
  "platform" TEXT NOT NULL DEFAULT 'CUSTOM_CAREER_URL',
  "sync_group" TEXT,
  "default_categories" JSONB,
  "default_keyword" TEXT,
  "default_location" TEXT,
  "default_emp_type" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "last_tested_at" TIMESTAMP(3),
  "last_test_ok" BOOLEAN,
  "last_test_jobs_count" INTEGER,
  "last_test_message" TEXT,
  "last_synced_at" TIMESTAMP(3),
  "last_synced_inserted" INTEGER,
  "last_synced_skipped" INTEGER,
  "total_synced_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "career_pages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "career_pages_url_key" ON "career_pages"("url");
CREATE INDEX IF NOT EXISTS "career_pages_is_active_updated_at_idx" ON "career_pages"("is_active", "updated_at" DESC);
CREATE INDEX IF NOT EXISTS "career_pages_platform_idx" ON "career_pages"("platform");
