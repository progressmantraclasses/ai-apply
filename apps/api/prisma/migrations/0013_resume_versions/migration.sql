-- Tailored / generated resume versions derived from an uploaded resume.
ALTER TABLE "resumes" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'ORIGINAL';
ALTER TABLE "resumes" ADD COLUMN "parent_resume_id" UUID;
ALTER TABLE "resumes" ADD COLUMN "job_id" UUID;
ALTER TABLE "resumes" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

CREATE INDEX "resumes_user_id_parent_resume_id_job_id_idx" ON "resumes"("user_id", "parent_resume_id", "job_id");
