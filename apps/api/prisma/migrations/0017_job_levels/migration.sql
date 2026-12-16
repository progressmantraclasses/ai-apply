-- Job type and experience level, derived from title / employment type / description (see packages/config job-level).
ALTER TABLE "jobs"
  ADD COLUMN "job_type" TEXT,
  ADD COLUMN "career_level" TEXT,
  ADD COLUMN "min_experience" DOUBLE PRECISION,
  ADD COLUMN "max_experience" DOUBLE PRECISION,
  ADD COLUMN "fresher_friendly" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "jobs_job_type_idx" ON "jobs"("job_type");
CREATE INDEX "jobs_career_level_idx" ON "jobs"("career_level");
CREATE INDEX "jobs_fresher_friendly_job_type_idx" ON "jobs"("fresher_friendly", "job_type");
