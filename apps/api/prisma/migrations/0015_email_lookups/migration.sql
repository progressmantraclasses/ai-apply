-- CreateEnum
CREATE TYPE "EmailLookupKind" AS ENUM ('VERIFY', 'DOMAIN');

-- CreateTable
CREATE TABLE "email_lookups" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "EmailLookupKind" NOT NULL,
    "query" TEXT NOT NULL,
    "units" INTEGER NOT NULL DEFAULT 1,
    "result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_lookups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "email_lookups_user_id_created_at_idx" ON "email_lookups"("user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "email_lookups" ADD CONSTRAINT "email_lookups_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
