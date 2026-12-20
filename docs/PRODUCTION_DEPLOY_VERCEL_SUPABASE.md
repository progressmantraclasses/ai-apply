# Production Deploy Guide: Vercel (Web + Admin) + Production API + Supabase PostgreSQL

Architecture:
- **Candidate Web App** (`apps/web`) → **Vercel** (`https://applyjobs.in`)
- **Admin Panel** (`apps/admin`) → **Vercel** (`https://admin.applyjobs.in`)
- **Production API & BullMQ Worker** (`apps/api`) → **Render / Railway / Fly.io / VPS** (`https://api.applyjobs.in`)
  - *Why not Vercel for the API?* Vercel serverless functions do not support persistent BullMQ workers, `setInterval` career schedulers, local file uploads, or outbound SMTP port 25. Keep `apps/api` on Docker (`apps/api/Dockerfile`).
- **Database** → **Supabase PostgreSQL**
- **Redis** → **Upstash Redis** (free tier) or **Render / Railway Redis** (`REDIS_URL` supports `rediss://` TLS automatically)

---

## Step 1: Supabase PostgreSQL Setup

1. Create a Supabase project (choose **Mumbai / `ap-south-1`** for India latency).
2. Open **Project Settings → Database → Connection string**.
3. Copy **two** strings (URL-encode special chars in password like `@` → `%40`, `#` → `%23`):
   - **`DATABASE_URL`** → **Transaction Pooler** (`port 6543`):
     ```env
     postgresql://postgres.<REF>:<PASS>@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require&connection_limit=15&pool_timeout=20
     ```
   - **`MIGRATE_DATABASE_URL`** → **Session Pooler** (`port 5432` — IPv4-safe!):
     ```env
     postgresql://postgres.<REF>:<PASS>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require
     ```
     > **Important:** Supabase's free direct host (`db.<ref>.supabase.co:5432`) is IPv6-only. Use the **Session Pooler (`pooler.supabase.com:5432`)** for `MIGRATE_DATABASE_URL` so Render/Railway IPv4 deploys succeed.

4. Run migrations against Supabase (automatic on Docker boot via `apps/api/Dockerfile`, or run once locally):
   ```powershell
   $env:DATABASE_URL="postgresql://postgres.<REF>:<PASS>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require"
   npx --workspace=@applypilot/api prisma migrate deploy
   ```

---

## Step 2: Deploy Production API + Worker (Render / Railway)

Using the included [`render.yaml`](../render.yaml) Blueprint (or manual Docker deploy using `apps/api/Dockerfile`):
1. Connect GitHub repo → deploy `applyjobs-api` (`web`) and `applyjobs-worker` (`worker`).
2. Copy all env vars from [`apps/api/.env.production.example`](../apps/api/.env.production.example) (or use the gitignored local `apps/api/.env.production` generated on your machine).
3. Ensure **`CORS_ORIGIN`** includes both Vercel production domains:
   ```env
   CORS_ORIGIN=https://applyjobs.in,https://www.applyjobs.in,https://admin.applyjobs.in
   ```
4. Verify live API health:
   ```
   GET https://api.applyjobs.in/api/v1/health
   -> { "status": "ok", "services": { "database": "up", "redis": "up" } }
   ```
5. **Storage note:** For multi-replica deploys or ephemeral disks, switch `STORAGE_DRIVER=s3` (Cloudflare R2 or Supabase Storage S3 endpoint) after installing `npm i @aws-sdk/client-s3 -w @applypilot/api`.
6. **Email validator note:** Cloud containers (Render/Railway) typically block outbound Port 25, so set `EMAIL_SMTP_PROBE_ENABLED=false` on cloud APIs unless using a VPS with Port 25 open — and add `ZEROBOUNCE_API_KEY` / `HUNTER_API_KEY` / `MILLIONVERIFIER_API_KEY` / `REACHER_API_URL` for live Zoho/Outlook/Gmail checks.

---

## Step 3: Deploy Web App on Vercel

1. Vercel → **Add New Project** → select this repo.
2. **Root Directory:** `apps/web` (`vercel.json` is already configured).
3. Add env vars from [`apps/web/.env.production.example`](../apps/web/.env.production.example):
   - `NEXT_PUBLIC_API_URL=https://api.applyjobs.in/api/v1`
   - `NEXT_PUBLIC_WEB_URL=https://applyjobs.in`
   - `NEXT_PUBLIC_SITE_URL=https://applyjobs.in`
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID=<your-google-client-id>`
4. Deploy → assign custom domain `applyjobs.in` (and `www.applyjobs.in`).

---

## Step 4: Deploy Admin App on Vercel

1. Vercel → **Add New Project** → select the **same** repo again.
2. **Root Directory:** `apps/admin` (`vercel.json` is already configured).
3. Add env vars from [`apps/admin/.env.production.example`](../apps/admin/.env.production.example):
   - `NEXT_PUBLIC_API_URL=https://api.applyjobs.in/api/v1`
   - `NEXT_PUBLIC_WEB_URL=https://applyjobs.in`
   - *(Do NOT add Google Sign-In env vars to Admin.)*
4. Deploy → assign custom domain `admin.applyjobs.in`.

---

## Step 5: Post-Deploy Checklist

- **Google Cloud Console OAuth Client:**
  - Authorized JavaScript origins: `https://applyjobs.in`, `https://www.applyjobs.in`
  - Authorized redirect URIs:
    - `https://api.applyjobs.in/api/v1/auth/google/callback`
    - `https://api.applyjobs.in/api/v1/outreach/gmail/callback`
- **Razorpay Dashboard:**
  - Switch to Live keys (`rzp_live_...`), set `PAYMENT_TEST_MODE=false`, configure webhook URL `https://api.applyjobs.in/api/v1/billing/webhook`.
- **Seed admin account on Supabase** (run once with `MIGRATE_DATABASE_URL` exported as `DATABASE_URL` — never commit credentials!).
- **Chrome Extension:** rebuild with `VITE_API_URL=https://api.applyjobs.in/api/v1` and add the published extension ID to `EXTENSION_IDS` on the API.
