ALTER TABLE "jobs"
  ADD COLUMN IF NOT EXISTS "is_board_active" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "ats_platform" TEXT,
  ADD COLUMN IF NOT EXISTS "community_fill_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "last_filled_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "jobs_is_board_active_expires_at_idx" ON "jobs" ("is_board_active", "expires_at");
CREATE INDEX IF NOT EXISTS "jobs_ats_platform_is_board_active_idx" ON "jobs" ("ats_platform", "is_board_active");
