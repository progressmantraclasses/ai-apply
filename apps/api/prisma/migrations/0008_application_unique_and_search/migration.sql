-- 0008: one application per (user, job) + hot-path search indexes

-- 1) De-duplicate existing rows (keep the submitted one, else the oldest) and re-point children.
WITH ranked AS (
  SELECT id, user_id, job_id,
         FIRST_VALUE(id) OVER (
           PARTITION BY user_id, job_id
           ORDER BY (submitted_at IS NULL), created_at ASC, id ASC
         ) AS keeper_id
  FROM "applications"
), dupes AS (
  SELECT id, keeper_id FROM ranked WHERE id <> keeper_id
)
UPDATE "application_events" e SET "application_id" = d.keeper_id FROM dupes d WHERE e."application_id" = d.id;

WITH ranked AS (
  SELECT id, FIRST_VALUE(id) OVER (PARTITION BY user_id, job_id ORDER BY (submitted_at IS NULL), created_at ASC, id ASC) AS keeper_id
  FROM "applications"
), dupes AS (SELECT id, keeper_id FROM ranked WHERE id <> keeper_id)
UPDATE "application_answers" a SET "application_id" = d.keeper_id FROM dupes d WHERE a."application_id" = d.id;

WITH ranked AS (
  SELECT id, FIRST_VALUE(id) OVER (PARTITION BY user_id, job_id ORDER BY (submitted_at IS NULL), created_at ASC, id ASC) AS keeper_id
  FROM "applications"
), dupes AS (SELECT id, keeper_id FROM ranked WHERE id <> keeper_id)
UPDATE "automation_sessions" s SET "application_id" = d.keeper_id FROM dupes d WHERE s."application_id" = d.id;

WITH ranked AS (
  SELECT id, FIRST_VALUE(id) OVER (PARTITION BY user_id, job_id ORDER BY (submitted_at IS NULL), created_at ASC, id ASC) AS keeper_id
  FROM "applications"
), dupes AS (SELECT id, keeper_id FROM ranked WHERE id <> keeper_id)
UPDATE "ai_generations" g SET "application_id" = d.keeper_id FROM dupes d WHERE g."application_id" = d.id;

DELETE FROM "applications" a
USING (
  SELECT id, FIRST_VALUE(id) OVER (PARTITION BY user_id, job_id ORDER BY (submitted_at IS NULL), created_at ASC, id ASC) AS keeper_id
  FROM "applications"
) r
WHERE a.id = r.id AND r.id <> r.keeper_id;

-- 2) Enforce it (also makes upserts race-safe under concurrency)
CREATE UNIQUE INDEX IF NOT EXISTS "applications_user_id_job_id_key" ON "applications" ("user_id", "job_id");
-- (user_id, status) + (user_id, created_at) cover user lists; the unique index now also covers job lookups per user.

-- 3) Job board hot path: default feed is "active, newest first"
CREATE INDEX IF NOT EXISTS "jobs_board_active_created_idx"
  ON "jobs" ("created_at" DESC, "id" DESC) WHERE "is_board_active" = true;

-- 4) Board search `q` also scans description; trigram index avoids a full table scan.
--    (On a very large table build this manually with CREATE INDEX CONCURRENTLY.)
CREATE INDEX IF NOT EXISTS "jobs_description_trgm_idx" ON "jobs" USING GIN ("description" gin_trgm_ops);
