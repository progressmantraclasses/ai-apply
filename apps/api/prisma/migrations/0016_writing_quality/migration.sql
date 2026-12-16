-- CreateTable
CREATE TABLE "answer_bank_entries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "question" TEXT NOT NULL,
    "normalized_question" TEXT NOT NULL,
    "question_type" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "company_name" TEXT,
    "job_title" TEXT,
    "use_count" INTEGER NOT NULL DEFAULT 0,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "answer_bank_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_templates" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "intent" TEXT NOT NULL DEFAULT 'COLD',
    "subject" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cover_letters" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "profile_id" UUID,
    "job_id" UUID,
    "resume_id" UUID,
    "company_name" TEXT NOT NULL,
    "job_title" TEXT NOT NULL,
    "variant" TEXT NOT NULL DEFAULT 'FULL',
    "tone" TEXT,
    "text" TEXT NOT NULL,
    "original_text" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "edited" BOOLEAN NOT NULL DEFAULT false,
    "quality" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cover_letters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_feedback" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "ref_id" TEXT,
    "edit_ratio" DOUBLE PRECISION,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "answer_bank_entries_user_id_question_type_idx" ON "answer_bank_entries"("user_id", "question_type");
CREATE INDEX "answer_bank_entries_user_id_updated_at_idx" ON "answer_bank_entries"("user_id", "updated_at" DESC);
CREATE INDEX "email_templates_user_id_idx" ON "email_templates"("user_id");
CREATE INDEX "cover_letters_user_id_created_at_idx" ON "cover_letters"("user_id", "created_at" DESC);
CREATE INDEX "cover_letters_job_id_idx" ON "cover_letters"("job_id");
CREATE INDEX "ai_feedback_user_id_kind_created_at_idx" ON "ai_feedback"("user_id", "kind", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "answer_bank_entries" ADD CONSTRAINT "answer_bank_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "email_templates" ADD CONSTRAINT "email_templates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cover_letters" ADD CONSTRAINT "cover_letters_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_feedback" ADD CONSTRAINT "ai_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
