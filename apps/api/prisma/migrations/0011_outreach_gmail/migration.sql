-- 0011: Recruiter outreach (LinkedIn DM + Gmail email) with per-user Gmail connection

DO $$ BEGIN
  CREATE TYPE "OutreachChannel" AS ENUM ('EMAIL', 'LINKEDIN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "OutreachStatus" AS ENUM ('DRAFT', 'SENT', 'FAILED', 'COPIED', 'TEST_SENT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "gmail_connections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "google_email" TEXT NOT NULL,
  "refresh_token_enc" TEXT NOT NULL,
  "access_token_enc" TEXT,
  "access_expires_at" TIMESTAMP(3),
  "scope" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "gmail_connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "gmail_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "gmail_connections_user_id_key" ON "gmail_connections"("user_id");

CREATE TABLE IF NOT EXISTS "outreach_messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "channel" "OutreachChannel" NOT NULL,
  "status" "OutreachStatus" NOT NULL DEFAULT 'DRAFT',
  "recipient_name" TEXT,
  "recipient_email" TEXT,
  "recipient_linkedin" TEXT,
  "company" TEXT,
  "role_title" TEXT,
  "context_kind" TEXT,
  "context_text" TEXT,
  "source_url" TEXT,
  "subject" TEXT,
  "body" TEXT NOT NULL,
  "attach_resume" BOOLEAN NOT NULL DEFAULT false,
  "resume_id" UUID,
  "gmail_message_id" TEXT,
  "error" TEXT,
  "ai_provider" TEXT,
  "sent_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "outreach_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "outreach_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "outreach_messages_user_id_created_at_idx" ON "outreach_messages"("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "outreach_messages_user_id_recipient_email_idx" ON "outreach_messages"("user_id", "recipient_email");
