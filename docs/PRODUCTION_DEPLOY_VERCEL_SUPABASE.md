# Production Deploy Guide: All 3 Apps on Vercel + Supabase PostgreSQL + Redis + ImageKit

All three apps deploy as **separate Vercel projects** from the same monorepo:

| App | Vercel Root Directory | Production Domain | Config |
| --- | --- | --- | --- |
| **Candidate Web App** | `apps/web` | `https://jobspirit.shivamtiwari.me` | `apps/web/vercel.json` |
| **Admin Panel** | `apps/admin` | `https://admin.shivamtiwari.me` *(or your admin subdomain)* | `apps/admin/vercel.json` |
| **Production API (NestJS)** | `apps/api` | `https://api.shivamtiwari.me` | `apps/api/vercel.json` + `apps/api/src/main.ts` |

External services:
- **Database:** **Supabase PostgreSQL** (`Transaction Pooler :6543` for runtime + `Session Pooler :5432` for migrations)
- **Redis:** **Redis Cloud (`rediss://` TLS)** (`30 MB` plan is plenty for ~100 users, `noeviction`)
- **File Storage:** **ImageKit** (`STORAGE_DRIVER=imagekit`, private files with signed URLs)

---

## Step 1: Supabase PostgreSQL Migrations

1. Copy both pooler strings from **Supabase → Project Settings → Database → Connection string** (no surrounding double quotes `"`):
   - **`DATABASE_URL`** → Transaction Pooler (`port 6543`, `?pgbouncer=true&sslmode=require&connection_limit=15&pool_timeout=20`)
   - **`MIGRATE_DATABASE_URL`** → Session Pooler (`port 5432`, `?sslmode=require`, IPv4-safe!)
2. Run Prisma migrations **once from your local machine** before deploying (never inside a Vercel serverless cold start):
   ```powershell
   $env:DATABASE_URL="postgresql://postgres.<REF>:<PASS>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require"
   npx --workspace=@applypilot/api prisma migrate deploy
   ```

---

## Step 2: Deploy Production API on Vercel (`apps/api`)

1. Vercel → **Add New Project** → select this repo.
2. **Root Directory:** `apps/api` (`apps/api/vercel.json` uses Vercel's native `nestjs` preset with `src/main.ts`, monorepo install, shared package builds, `prisma generate`, and `tsc`).
   - Leave any manual **Install Command** / **Build Command** / **Output Directory** overrides **blank** in Vercel Settings.
3. Add env vars from [`apps/api/.env.production.example`](../apps/api/.env.production.example) (and your local gitignored `apps/api/.env.production` — **never wrap values in double quotes `"`**!):
   - `NODE_ENV=production`
   - `DATABASE_URL` (Supabase `:6543`)
   - `REDIS_URL` (Redis Cloud `rediss://...`)
   - `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AI_KEYS_ENCRYPTION_SECRET` *(from your rotated 512-bit keys)*
   - `STORAGE_DRIVER=imagekit`, `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`, `IMAGEKIT_FOLDER=/applyjobs`, `IMAGEKIT_PRIVATE_FILES=true`
   - `CORS_ORIGIN=https://jobspirit.shivamtiwari.me,https://admin.shivamtiwari.me` *(include your exact admin URL, no trailing slashes)*
   - `API_PUBLIC_URL=https://api.shivamtiwari.me`, `NEXT_PUBLIC_WEB_URL=https://jobspirit.shivamtiwari.me`
   - `ENABLE_CAREER_SCHEDULER=0` *(Vercel serverless does not run persistent `setInterval` timers)*
   - `EMAIL_SMTP_PROBE_ENABLED=false` *(Vercel serverless blocks outbound Port 25 — use free API keys / Reacher URL)*
   - Google OAuth, Razorpay live keys, SMTP, AI keys
4. Deploy → verify:
   ```
   GET https://api.shivamtiwari.me/api/v1/health
   -> { "status": "ok", "services": { "database": "up", "redis": "up" } }
   ```

---

## Step 3: Deploy Web App on Vercel (`apps/web`)

1. Vercel → **Add New Project** → same repo → **Root Directory:** `apps/web`.
2. Add env vars from [`apps/web/.env.production.example`](../apps/web/.env.production.example):
   - `NEXT_PUBLIC_API_URL=https://api.shivamtiwari.me/api/v1`
   - `NEXT_PUBLIC_WEB_URL=https://jobspirit.shivamtiwari.me`
   - `NEXT_PUBLIC_SITE_URL=https://jobspirit.shivamtiwari.me`
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID=<your-google-client-id>`
3. Deploy → assign `jobspirit.shivamtiwari.me`.

---

## Step 4: Deploy Admin App on Vercel (`apps/admin`)

1. Vercel → **Add New Project** → same repo → **Root Directory:** `apps/admin`.
2. Add env vars from [`apps/admin/.env.production.example`](../apps/admin/.env.production.example):
   - `NEXT_PUBLIC_API_URL=https://api.shivamtiwari.me/api/v1`
   - `NEXT_PUBLIC_WEB_URL=https://jobspirit.shivamtiwari.me`
   - *(No Google Sign-In vars on Admin.)*
3. Deploy → assign your admin domain.

---

## Step 5: Honest Vercel Serverless Notes

- **Resume upload & AI parsing:** Works natively on Vercel because `ResumesService.upload()` already runs `parseResume()` inline and stores private files in **ImageKit**.
- **Background `worker.ts` (BullMQ consumer):** Vercel serverless does not run persistent Node daemons. Queued notifications / retention sweeps / expiry sweeps won't run automatically unless you later host `node dist/worker.js` on a small VPS/container or trigger admin endpoints via **Vercel Cron**.
- **Outbound Port 25:** Blocked on Vercel serverless, so keep `EMAIL_SMTP_PROBE_ENABLED=false` and add `ZEROBOUNCE_API_KEY` / `HUNTER_API_KEY` / `MILLIONVERIFIER_API_KEY` / `ABSTRACT_EMAIL_API_KEY` (or external `REACHER_API_URL`).
- **Google OAuth & Razorpay:**
  - Google Cloud Console Authorized JavaScript origins: `https://jobspirit.shivamtiwari.me`
  - Redirect URIs: `https://api.shivamtiwari.me/api/v1/auth/google/callback`, `https://api.shivamtiwari.me/api/v1/outreach/gmail/callback`
  - Razorpay webhook: `https://api.shivamtiwari.me/api/v1/billing/webhook` (with `PAYMENT_TEST_MODE=false`)
- **Chrome Extension:** Build with `VITE_API_URL=https://api.shivamtiwari.me/api/v1`, `VITE_WEB_URL=https://jobspirit.shivamtiwari.me`, and set `EXTENSION_IDS` on the API.
