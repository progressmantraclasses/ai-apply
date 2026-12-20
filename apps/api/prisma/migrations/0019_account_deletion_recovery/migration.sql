-- Scheduled user account deletion with 30-day recovery window
ALTER TABLE "users"
  ADD COLUMN "deletion_requested_at" TIMESTAMP(3),
  ADD COLUMN "scheduled_deletion_at" TIMESTAMP(3);

CREATE INDEX "users_scheduled_deletion_at_idx" ON "users"("scheduled_deletion_at");
