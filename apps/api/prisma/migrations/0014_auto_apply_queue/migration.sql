-- CreateEnum
CREATE TYPE "AutoApplyResumeMode" AS ENUM ('DEFAULT', 'SELECTED', 'TAILORED');

-- CreateEnum
CREATE TYPE "AutoApplyQueueStatus" AS ENUM ('QUEUED', 'RUNNING', 'FILLED', 'NEEDS_USER', 'APPLIED', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "auto_apply_queue_items" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "profile_id" UUID,
    "resume_mode" "AutoApplyResumeMode" NOT NULL DEFAULT 'DEFAULT',
    "resume_id" UUID,
    "tailored_resume_id" UUID,
    "status" "AutoApplyQueueStatus" NOT NULL DEFAULT 'QUEUED',
    "position" INTEGER NOT NULL DEFAULT 0,
    "filled_count" INTEGER NOT NULL DEFAULT 0,
    "total_fields" INTEGER NOT NULL DEFAULT 0,
    "missing_fields" JSONB,
    "warnings" JSONB,
    "tab_url" TEXT,
    "error_message" TEXT,
    "used_normal_fallback" BOOLEAN NOT NULL DEFAULT false,
    "upgrade_suggested" BOOLEAN NOT NULL DEFAULT false,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auto_apply_queue_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "auto_apply_queue_items_user_id_status_position_idx" ON "auto_apply_queue_items"("user_id", "status", "position");

-- CreateIndex
CREATE UNIQUE INDEX "auto_apply_queue_items_user_id_job_id_key" ON "auto_apply_queue_items"("user_id", "job_id");

-- AddForeignKey
ALTER TABLE "auto_apply_queue_items" ADD CONSTRAINT "auto_apply_queue_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auto_apply_queue_items" ADD CONSTRAINT "auto_apply_queue_items_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auto_apply_queue_items" ADD CONSTRAINT "auto_apply_queue_items_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "candidate_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auto_apply_queue_items" ADD CONSTRAINT "auto_apply_queue_items_resume_id_fkey" FOREIGN KEY ("resume_id") REFERENCES "resumes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
