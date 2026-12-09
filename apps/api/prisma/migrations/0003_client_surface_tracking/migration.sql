ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "last_web_seen_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "last_extension_seen_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "last_client_surface" TEXT;
