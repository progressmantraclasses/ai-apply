-- Public pre-launch waitlist & student/daily willingness-to-pay survey entries
CREATE TABLE "waitlist_entries" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "role_status" TEXT NOT NULL DEFAULT 'STUDENT',
    "preferred_plan" TEXT NOT NULL DEFAULT 'FREE_DAILY',
    "willingness_to_pay" TEXT NOT NULL,
    "notes" TEXT,
    "source" TEXT NOT NULL DEFAULT 'landing',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "waitlist_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "waitlist_entries_email_key" ON "waitlist_entries"("email");
CREATE INDEX "waitlist_entries_created_at_idx" ON "waitlist_entries"("created_at" DESC);
CREATE INDEX "waitlist_entries_preferred_plan_idx" ON "waitlist_entries"("preferred_plan");
CREATE INDEX "waitlist_entries_willingness_to_pay_idx" ON "waitlist_entries"("willingness_to_pay");
