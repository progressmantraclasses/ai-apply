-- 0009: Job approval gate, sync group categorization, and canonical deduplication key

DO $$ BEGIN
  CREATE TYPE "JobApprovalStatus" AS ENUM ('APPROVED', 'PENDING_APPROVAL', 'REJECTED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "approval_status" "JobApprovalStatus" NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3);
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "approved_by_admin_id" UUID;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "approval_notes" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "sync_group" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "canonical_key" TEXT;

-- Backfill canonical_key safely only for unique normalized URLs (leave colliding legacy rows NULL to avoid migration failure)
WITH norm AS (
  SELECT
    id,
    LOWER(REGEXP_REPLACE(SPLIT_PART("application_url", '#', 1), '/+$', '')) AS clean_url
  FROM "jobs"
  WHERE "canonical_key" IS NULL AND "application_url" IS NOT NULL
),
counts AS (
  SELECT clean_url, COUNT(*) AS cnt FROM norm GROUP BY clean_url
)
UPDATE "jobs" j
SET "canonical_key" = 'url:' || n.clean_url
FROM norm n
JOIN counts c ON c.clean_url = n.clean_url
WHERE j.id = n.id AND c.cnt = 1;

CREATE UNIQUE INDEX IF NOT EXISTS "jobs_canonical_key_key" ON "jobs"("canonical_key");
CREATE INDEX IF NOT EXISTS "jobs_approval_status_is_board_active_idx" ON "jobs"("approval_status", "is_board_active");
CREATE INDEX IF NOT EXISTS "jobs_sync_group_created_at_idx" ON "jobs"("sync_group", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "jobs_posted_at_idx" ON "jobs"("posted_at" DESC);
