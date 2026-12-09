# ApplyPilot

AI-powered universal job discovery, transparent resume-to-job matching, guarded ATS autofill, startup hiring portal, and standalone admin console.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete system architecture diagrams, tech stack breakdown, database schema, security boundaries, and full `/api/v1` API reference.

---

## Core Capabilities

- **Candidate Dashboard (`apps/web`, port `3000`)**: Candidate onboarding, structured profile & immutable PDF/DOCX resume management, transparent weighted job matching, live expiring Job Board, 1-click platform apply, application tracker, BYOK AI keys, and Razorpay INR subscription plans (`FREE`, `STARTER ₹49`, `PRO ₹1,999`, `MAX ₹2,999` with monthly, 3-month pass & yearly cycles).
- **Startup / Recruiter Portal (`apps/web`, `/recruiter`)**: Separate outside sign-in/register toggle using **official company work email + 6-digit OTP** (blocks personal domains like Gmail/Yahoo/Outlook, allows multiple accounts per `@company` domain and surfaces existing domain recruiters). Enforces a **₹20,000/month minimum stipend/salary** and supports both direct `OUR_PLATFORM` applications and `EXTERNAL_PORTAL` redirects.
- **Standalone Admin Console (`apps/admin`, port `3001`)**: Isolated operator UI with password-only admin login (`USER`/`RECRUITER`/`ADMIN` RBAC), Redis-cached God-View telemetry, cursor-paginated Users & Payments (`10L+` scale with `pg_trgm` trigram search), unified Activity Log, **Recruiters & Applications** view, multi-page **Job Board** CRUD (View / Edit / Delete), and **Multi-ATS Sync** (24 ATS platforms + linkless filter-based bulk sync; **Internshala excluded**).
- **Chrome Extension MV3 (`apps/extension`)**: Semantic multi-ATS form detection & autofill (Greenhouse, Lever, Ashby, Workday, LinkedIn, Naukri, Unstop, Superset, SmartRecruiters, Workable, etc.), user-controlled approval flow, BYOK AI Q&A, and live Job Board capture on autofill.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Monorepo & Language** | npm Workspaces, TypeScript `5.7.3`, Node.js `>= 20` |
| **Candidate & Recruiter Web (`apps/web`)** | Next.js `15` (App Router), React `19`, Tailwind CSS `3.4`, TanStack Query `v5`, React Hook Form + Zod, Lucide Icons, Google Identity Services |
| **Standalone Admin Console (`apps/admin`)** | Next.js `15` (App Router), React `19`, Tailwind CSS `3.4`, Lucide Icons |
| **Backend API & Worker (`apps/api`)** | NestJS `10`, Prisma `6` ORM, BullMQ `5`, `ioredis`, Passport JWT, `bcryptjs`, Throttler (`300 req/min`), `pdf-parse`, `mammoth`, Swagger UI |
| **Chrome Extension (`apps/extension`)** | Manifest V3, React `19`, TypeScript, `esbuild` bundler, Chrome Side Panel / Popup / Content Scripts |
| **Database & Cache** | PostgreSQL `16` (`pg_trgm` extension, keyset cursor indexes), Redis `7` (queues, telemetry cache, OTP state) |
| **AI Providers** | Automatic failover chain: Gemini -> Groq -> NVIDIA NIM -> OpenAI-Compatible -> Mock (supports user BYOK API keys) |
| **Auth & Payments** | JWT Access + Rotating Refresh Tokens, Google OAuth 2.0 (Candidate web only), Recruiter Email + OTP (Resend / dev preview), Razorpay INR Orders & Webhooks |
| **Testing** | Jest `29`, ts-jest, Supertest |

---

## Monorepo Structure

```text
applypilot/
├── apps/
│   ├── web/            # Next.js 15 Candidate Dashboard & Outside Auth + Recruiter Portal (port 3000)
│   ├── admin/          # Standalone Next.js 15 Admin God-View Console (port 3001)
│   ├── api/            # NestJS 10 REST API (/api/v1, Swagger /api/docs), BullMQ Worker & Prisma 6
│   └── extension/      # Manifest V3 Chrome Extension (React 19 + esbuild)
├── packages/
│   ├── shared-types/   # Shared TypeScript interfaces, enums & DTO contracts
│   ├── validation/     # Shared Zod validation schemas across API, Web & Admin
│   ├── ats-adapters/   # Modular ATS detection & DOM/job extraction adapters
│   └── config/         # Pricing catalog, curated ATS boards, work-email guards & queue names
├── docs/
│   └── ARCHITECTURE.md # System architecture diagrams, ER diagram, and complete API reference
├── infrastructure/
│   └── postgres/       # PostgreSQL init scripts (pg_trgm, etc.)
└── docker-compose.yml
```

---

## Running Locally

### Option A: Hybrid (PostgreSQL + Redis in Docker, Node Services Local — Recommended)

1. Copy `.env.example` to `.env` and fill in optional keys (`GEMINI_API_KEY`, `GROQ_API_KEY`, `GOOGLE_CLIENT_ID`, `RAZORPAY_KEY_ID`, `RESEND_API_KEY`).
2. Start PostgreSQL & Redis:
   ```bash
   docker compose up -d postgres redis
   ```
3. Install dependencies, build workspace packages, apply migrations & seed:
   ```bash
   npm install
   npm run build:packages
   npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma
   npm run prisma:seed --workspace=@applypilot/api
   ```
4. Build and start services (or run `dev:*` scripts in separate terminals):
   ```bash
   npm run dev:api
   npm run dev:worker
   npm run dev:web
   npm run dev:admin
   ```

### Option B: Full Docker Compose

```bash
cp .env.example .env
docker compose up --build -d
docker compose exec api npx prisma migrate deploy
docker compose exec api npx prisma db seed
```

### Service Ports & Seed Accounts

| Service | URL / Port |
|---|---|
| Candidate & Recruiter Web App | http://localhost:3000 (Recruiter Portal: `/recruiter`, Job Board: `/job-board`) |
| Standalone Admin Console | http://localhost:3001 |
| Backend API & Swagger Docs | http://localhost:4000/api/v1 (Docs: http://localhost:4000/api/docs) |
| PostgreSQL 16 | `127.0.0.1:5433` (or `5432` inside Docker; DB: `applypilot`) |
| Redis 7 | `127.0.0.1:6379` |

- **Seeded Demo Candidate**: `demo@applypilot.local` / `DemoPass123!`

---

## Chrome Extension Setup

```bash
npm run build:packages
npm run build --workspace=@applypilot/extension
```

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `apps/extension/dist`.

---

## Verification & Tests

```bash
npm run build:packages
cd apps/api && npx jest --runInBand --forceExit --testPathIgnorePatterns=api.integration.spec.ts
```
