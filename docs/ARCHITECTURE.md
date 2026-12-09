# ApplyPilot — System Architecture & Technical Specification

## 1. High-Level System Architecture

ApplyPilot uses a **modular monolith** architecture in NestJS backed by BullMQ background workers, PostgreSQL 16, Redis 7, two separate Next.js 15 web surfaces (`web` for Candidates & Recruiters on port `3000`, `admin` for Operators on port `3001`), and a Manifest V3 Chrome Extension (`extension`) sharing typed contracts via workspace packages.

```mermaid
flowchart LR
  subgraph Client["Client & Control Surfaces"]
    Web["Web App — Candidate & Recruiter Portal\nNext.js 15 + React 19 (Port 3000)"]
    Admin["Standalone Admin Console\nNext.js 15 + React 19 (Port 3001)"]
    Ext["Chrome Extension (MV3)\nPopup + Side Panel + Content Scripts"]
  end

  subgraph Core["Backend Core (Port 4000 · /api/v1)"]
    API["NestJS 10 REST API\nSwagger (/api/docs) · Throttler · Surface Interceptor"]
    Auth["Auth & RBAC Guards\nJwtAuthGuard · AdminGuard · RecruiterGuard"]
    Modules["Domain Modules\nprofiles · resumes · jobs · job-sources · matching\napplications · ats · ai · billing · recruiter · admin · notifications"]
    Queue["BullMQ Producer"]
  end

  subgraph Async["Workers & Integrations"]
    Worker["BullMQ Worker Process"]
    AI["Multi-Provider AI Router\nGemini -> Groq -> NVIDIA -> OpenAI -> Mock + BYOK"]
    Sources["ATS Importers & Bulk Sync Engine\n24 ATS Platforms (Internshala Excluded)"]
    Storage["Storage Abstraction (Local / S3-ready)"]
  end

  subgraph Data["Data & State Layer"]
    PG[("PostgreSQL 16\nPrisma 6 + pg_trgm + Keyset Indexes")]
    Redis[("Redis 7\nBullMQ Queues · Telemetry Cache · Recruiter OTP")]
  end

  Web -->|"REST + JWT + Google OAuth"| API
  Admin -->|"REST + Admin JWT (Password Only)"| API
  Ext -->|"REST + JWT + X-Client-Surface: EXTENSION"| API
  Ext <-->|"Semantic DOM Autofill & Board Capture"| TargetATS["20+ ATS Portals"]

  API --> Auth --> Modules
  Modules --> PG
  Modules --> Storage
  Modules --> Queue --> Redis
  Modules --> AI
  Modules --> Sources
  Redis --> Worker
  Worker --> PG
  Worker --> AI
  Worker --> Sources
  Worker --> Storage
```

---

## 2. Tech Stack & Workspace Packages

### Applications (`apps/`)

| Workspace | Port | Stack & Responsibilities |
|---|---|---|
| `@applypilot/web` | `3000` | **Next.js 15, React 19, Tailwind CSS, TanStack Query v5, React Hook Form, Zod**. Houses separate outside auth (`Candidate` Google/Email + `Recruiter / Startup` Company Email + 6-digit OTP), Candidate Dashboard (Overview, Live Job Board, Discover, Recommended, Applications, Resumes, Profile, Automation, Integrations, Pricing, BYOK AI Keys), and dedicated Recruiter Portal (`/recruiter`). |
| `@applypilot/admin` | `3001` | **Next.js 15, React 19, Tailwind CSS**. Standalone Admin God-View Console (never hosted inside `apps/web`, no Google OAuth). Provides Overview telemetry, 10L+ scale Users Directory (cursor pagination + trigram search + inline User Dossier), **Recruiters & Apps** directory, **Job Board** CRUD (`View` / `Edit` / `Delete`), dedicated **ATS Sync** console (linkless filter-based bulk sync + single URL/token sync), Payments Ledger, and unified Activity Log. |
| `@applypilot/api` | `4000` | **NestJS 10, Prisma 6, BullMQ 5, ioredis, Passport JWT, bcryptjs, Nodemailer (SMTP), pdf-parse, mammoth, Swagger UI**. Serves REST API under `/api/v1` and runs the standalone BullMQ background worker (`dist/worker.js`). |
| `@applypilot/extension` | — | **Chrome Manifest V3, React 19, TypeScript, esbuild**. Multi-ATS page detection, semantic field filling with AI dropdown/Q&A fallback, final-review Approval Gate, and community Job Board capture. |

### Shared Packages (`packages/`)

| Package | Purpose |
|---|---|
| `@applypilot/shared-types` | Canonical enums (`UserRole`, `JobApplicationMode`, `AutomationMode`, `PlanCode`, `BillingCycle`, etc.) and TypeScript response contracts. |
| `@applypilot/validation` | Shared Zod schemas (`auth`, `recruiterOtp*`, `recruiterPostJobSchema`, `adminBulkSyncAtsSchema`, `profiles`, `applications`, `billing`). |
| `@applypilot/ats-adapters` | Modular ATS detection and metadata extraction adapters. |
| `@applypilot/config` | Subscription pricing (`STARTER ₹49`, `PRO ₹1,999`, `MAX ₹2,999` + `3_MONTH_PASS` & `YEARLY`), free/personal domain blocklist (`FREE_PERSONAL_EMAIL_DOMAINS`, `isCompanyWorkEmail`), `MIN_RECRUITER_STIPEND_INR = 20000`, `ADMIN_SYNC_ATS_PLATFORMS`, and `CURATED_ATS_BOARD_TOKENS`. |

---

## 3. Architectural Principles & Security Boundaries

1. **Strict Surface & Role Separation**:
   - **Candidate (`USER`)**: Uses `apps/web` (`/` and candidate routes) and `apps/extension`. Cannot access `/admin/*` or `/recruiter/*`. Candidate dashboard never displays Recruiter navigation links.
   - **Recruiter (`RECRUITER`)**: Signs in/registers outside on the main auth toggle via **company work email + 6-digit OTP** (`POST /api/v1/auth/recruiter/otp/request` & `verify`) or password. Free/personal domains (`gmail.com`, `yahoo.*`, `outlook.com`, `hotmail.com`, `proton.me`, etc.) are rejected; unlimited recruiter accounts are permitted per `@company` domain and existing `@company` domain recruiters are surfaced via `check-domain`. Minimum posted stipend/salary is enforced at `>= ₹20,000/month`.
   - **Admin (`ADMIN`)**: Password-only login via `/api/v1/auth/login` or `/api/v1/auth/admin/login` on standalone port `3001`; Google Sign-In is explicitly blocked for `ADMIN` accounts.
2. **Client Surface Telemetry**:
   - `ClientSurfaceInterceptor` reads `X-Client-Surface` (`WEB` vs `EXTENSION`) and stamps `lastWebSeenAt` / `lastExtensionSeenAt` / `lastClientSurface` in PostgreSQL so Admin sees live Web vs Extension usage per user.
3. **High-Scale Admin Telemetry (`10L+` Users)**:
   - Keyset cursor pagination (`createdAt + id` base64 cursors) instead of large `OFFSET` scans, `pg_trgm` GIN indexes for fast email/name search, estimated table counts (`reltuples`), and Redis TTL caching on `god-view` metrics.
4. **Job Board Lifecycle & Sync Policy**:
   - Extension-filled jobs and synced jobs carry `expiresAt` and `isBoardActive`; expired jobs are automatically pruned/hidden from the active Job Board.
   - **Internshala Exclusion Policy**: `INTERNSHALA` and `internshala.com` URLs/tokens are blocked across single-board sync and linkless bulk ATS sync (`400 BadRequestException`).
5. **Automation Safety & AI Grounding**:
   - Default `APPROVAL` automation mode stages values without auto-submitting; external job HTML/DOM is sanitized and never trusted as instructions; no CAPTCHA/MFA bypassing; AI never fabricates resume facts and flags missing data.

---

## 4. Database Schema & Migrations (`apps/api/prisma`)

### Migrations Applied
1. `0001_init` — Core users, profiles, education/experience/skills/projects/certs/achievements, resumes, job sources, jobs, matches, applications, answers, events, automation sessions, AI generations, notifications.
2. `0002_admin_google_billing` — `UserRole`, `AuthProvider`, `googleId`, `displayName`, `avatarUrl`, `Subscription`, `PaymentTransaction`.
3. `0003_client_surface_tracking` — `lastWebSeenAt`, `lastExtensionSeenAt`, `lastClientSurface`.
4. `0004_scale_indexes_and_activity` — Keyset composite indexes and `pg_trgm` trigram search indexes.
5. `0005_job_board_expiry` — `atsPlatform`, `expiresAt`, `isBoardActive`, `communityFillCount`, `lastFilledAt`.
6. `0006_recruiter_and_board_controls` — `RECRUITER` role, `JobApplicationMode` (`OUR_PLATFORM`, `EXTERNAL_PORTAL`), `companyDomain`, `companyName`, `recruiterUserId`.
7. `0007_recruiter_custom_questions` — `customQuestions` JSONB column on `jobs` for Google Forms-style recruiter screening questions.

### ER Diagram

```mermaid
erDiagram
  users ||--o{ refresh_tokens : has
  users ||--o{ password_reset_tokens : has
  users ||--|| user_settings : configures
  users ||--o{ subscriptions : subscribes
  users ||--o{ payment_transactions : pays
  users ||--o{ candidate_profiles : owns
  users ||--o{ resumes : uploads
  users ||--o{ job_matches : receives
  users ||--o{ applications : submits
  users ||--o{ automation_sessions : runs
  users ||--o{ ai_generations : triggers
  users ||--o{ notifications : receives
  users ||--o{ jobs : posts_as_recruiter

  subscriptions ||--o{ payment_transactions : bills

  candidate_profiles ||--o{ educations : has
  candidate_profiles ||--o{ experiences : has
  candidate_profiles ||--o{ profile_skills : links
  skills ||--o{ profile_skills : referenced_by
  candidate_profiles ||--o{ projects : has
  candidate_profiles ||--o{ certifications : has
  candidate_profiles ||--o{ achievements : has
  candidate_profiles ||--o{ resumes : associates
  candidate_profiles ||--o{ job_matches : evaluated_for
  candidate_profiles ||--o{ applications : used_in

  job_sources ||--o{ jobs : ingests
  jobs ||--o{ job_matches : matched_in
  jobs ||--o{ applications : targeted_by
  jobs ||--o{ automation_sessions : inspected_in

  resumes ||--o{ applications : attached_to

  applications ||--o{ application_answers : stores
  applications ||--o{ application_events : logs
  applications ||--o{ automation_sessions : links
  applications ||--o{ ai_generations : references
```

---

## 5. Monorepo Folder Structure

```text
applypilot/
├── apps/
│   ├── web/                       # Candidate Dashboard, Outside Auth & Recruiter Portal (Port 3000)
│   │   └── src/
│   │       ├── app/               # /, /job-board, /recruiter, /discover, /recommended, /applications, /resumes, /profile, /automation, /integrations, /pricing, /settings
│   │       ├── components/        # AuthScreen, SidebarShell, AppGate, OnboardingWizard, UI primitives
│   │       └── lib/               # API client with auto token refresh
│   ├── admin/                     # Standalone Admin Console (Port 3001)
│   │   └── src/
│   │       ├── app/               # / (God-View workspace), /users/[id]
│   │       ├── components/        # AdminShell, UserDetailPanel, AdminRecruitersPanel, AdminJobBoardPanel, AdminAtsSyncPanel, ActivityLogPanel
│   │       └── lib/               # Admin API client
│   ├── api/                       # NestJS 10 REST API + BullMQ Worker + Prisma 6 (Port 4000)
│   │   ├── prisma/                # schema.prisma, migrations/ (0001..0006), seed.ts
│   │   ├── src/
│   │   │   ├── auth/              # AuthController, AuthService (Local/Google/Admin/Recruiter OTP), JwtStrategy, AdminGuard, RecruiterGuard
│   │   │   ├── admin/             # God-view, cursor users/payments, activity log, job CRUD, bulk/single ATS sync, recruiters & apps
│   │   │   ├── recruiter/         # Startup job posting (>= ₹20k), applicant review & hiring status updates
│   │   │   ├── billing/           # Plans catalog, Razorpay order creation, verification & webhook
│   │   │   ├── jobs/              # Discovery, Live Job Board, extension fill capture, 1-click OUR_PLATFORM apply
│   │   │   ├── job-sources/       # 24 ATS importers + linkless filter-based bulk sync engine
│   │   │   ├── profiles/          # Candidate profiles & nested entities
│   │   │   ├── resumes/           # Upload, immutable storage, PDF/DOCX parse
│   │   │   ├── matching/          # Transparent rule + skill-weighted matching
│   │   │   ├── applications/      # Tracker, status transitions, events, answers
│   │   │   ├── ats/               # Platform registry, detect, extract, autofill, validate, submit
│   │   │   ├── ai/                # Multi-provider AI router + BYOK key decryption & testing
│   │   │   ├── notifications/     # User & recruiter notifications
│   │   │   ├── mailer/            # Global SMTP (Nodemailer) + Resend + dev mail delivery
│   │   │   ├── users/             # User automation & AI settings
│   │   │   ├── queue/             # BullMQ + ioredis provider
│   │   │   ├── storage/           # Local/S3 file abstraction
│   │   │   ├── prisma/            # PrismaService
│   │   │   ├── common/            # Guards, ZodValidationPipe, ClientSurfaceInterceptor, AI key utils
│   │   │   ├── main.ts            # API bootstrap
│   │   │   └── worker.ts          # BullMQ worker bootstrap
│   │   └── test/                  # Unit & integration Jest specs
│   └── extension/                 # Chrome Extension MV3 (Popup, Side Panel, Background, Content Scripts)
├── packages/
│   ├── shared-types/
│   ├── validation/
│   ├── ats-adapters/
│   └── config/
├── docs/
│   └── ARCHITECTURE.md
├── infrastructure/
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 6. Complete API Specification (`/api/v1`)

All endpoints except public auth/billing-plans/health checks require `Authorization: Bearer <accessToken>`. Swagger UI is available at `/api/docs`.

### Health & System

| Method & Path | Access | Purpose |
|---|---|---|
| `GET /api/v1/health` | Public | Liveness + PostgreSQL & Redis readiness check |

### Authentication & Recruiter Onboarding

| Method & Path | Access | Purpose |
|---|---|---|
| `POST /api/v1/auth/register` | Public | Register candidate user + default settings & starter profile |
| `POST /api/v1/auth/login` | Public | Email/password sign-in returning JWT access + rotating refresh token |
| `POST /api/v1/auth/admin/login` | Public | Admin password sign-in (`ADMIN` role required) |
| `GET /api/v1/auth/google/config` | Public | Check whether Google OAuth client ID is configured |
| `POST /api/v1/auth/google` | Public | Verify Google ID token / auth code & sign in or auto-register candidate |
| `GET /api/v1/auth/recruiter/check-domain` | Public | Validate company work email & return existing recruiters for `@domain` |
| `POST /api/v1/auth/recruiter/otp/request` | Public | Request 6-digit Redis OTP for recruiter login or profile registration |
| `POST /api/v1/auth/recruiter/otp/verify` | Public | Verify 6-digit OTP and issue `RECRUITER` JWT session |
| `POST /api/v1/auth/recruiter/auth` | Public | Password-based auto login/register for company email recruiters |
| `POST /api/v1/auth/recruiter/login` | Public | Password-based recruiter login |
| `POST /api/v1/auth/recruiter/register` | Public | Password-based recruiter registration |
| `POST /api/v1/auth/refresh` | Public | Rotate refresh token and return new JWT pair |
| `POST /api/v1/auth/logout` | Auth | Revoke user refresh tokens |
| `POST /api/v1/auth/forgot-password` | Public | Issue password reset token |
| `POST /api/v1/auth/reset-password` | Public | Complete password reset |
| `GET /api/v1/auth/me` | Auth | Current authenticated user summary + sanitized settings |

### Settings, Profiles, Resumes & Notifications

| Method & Path | Access | Purpose |
|---|---|---|
| `GET /api/v1/settings` | Auth | Read automation mode, AI provider preference & masked BYOK key status |
| `PATCH /api/v1/settings` | Auth | Update automation mode, AI provider, and encrypted personal AI keys |
| `GET /api/v1/profiles` | Auth | List user candidate profiles |
| `POST /api/v1/profiles` | Auth | Create candidate profile |
| `GET /api/v1/profiles/:id` | Auth | Read profile with education, experience, skills, projects, certifications, achievements |
| `PATCH /api/v1/profiles/:id` | Auth | Update profile & nested records |
| `DELETE /api/v1/profiles/:id` | Auth | Delete candidate profile |
| `POST /api/v1/resumes/upload` | Auth | Upload PDF/DOCX resume + enqueue parse job |
| `GET /api/v1/resumes` | Auth | List uploaded resumes |
| `GET /api/v1/resumes/:id` | Auth | Resume metadata & parsed text |
| `GET /api/v1/resumes/:id/file` | Auth | Stream/download stored resume file |
| `PATCH /api/v1/resumes/:id` | Auth | Update resume metadata / default flag |
| `DELETE /api/v1/resumes/:id` | Auth | Delete resume |
| `POST /api/v1/resumes/:id/parse` | Auth | Trigger structured resume parsing |
| `GET /api/v1/notifications` | Auth | List user/recruiter notifications |
| `PATCH /api/v1/notifications/:id/read` | Auth | Mark notification read |

### Jobs, Live Job Board, Matching & Applications

| Method & Path | Access | Purpose |
|---|---|---|
| `GET /api/v1/jobs` | Auth | Paginated job search with filters |
| `GET /api/v1/jobs/board` | Auth | Live active non-expired Job Board (extension captures, ATS syncs, recruiter roles) |
| `POST /api/v1/jobs/record-extension-fill` | Auth | Capture/update job form on Job Board when filled via Chrome Extension |
| `POST /api/v1/jobs` | Auth | Manually create/upsert normalized job |
| `GET /api/v1/jobs/:id` | Auth | Job detail & source info |
| `POST /api/v1/jobs/search` | Auth | Body-based job search |
| `POST /api/v1/jobs/import-url` | Auth | Import job posting from public URL |
| `POST /api/v1/jobs/:id/apply-on-platform` | Auth | 1-click ApplyPilot direct apply for `OUR_PLATFORM` jobs |
| `POST /api/v1/jobs/sync` | Auth | Sync Greenhouse / Lever / Ashby single board |
| `POST /api/v1/matching/analyze/:jobId` | Auth | Score job against candidate profile & resume |
| `GET /api/v1/matching/recommendations` | Auth | Ranked job recommendations with transparent skill breakdown |
| `GET /api/v1/applications/overview` | Auth | Candidate dashboard counters & recent activity |
| `GET /api/v1/applications` | Auth | List candidate applications |
| `POST /api/v1/applications` | Auth | Create/stage application |
| `GET /api/v1/applications/:id` | Auth | Application detail, answers & event timeline |
| `PATCH /api/v1/applications/:id/status` | Auth | Transactional status transition + event log |
| `GET /api/v1/applications/:id/events` | Auth | Application event history |
| `POST /api/v1/applications/:id/answers` | Auth | Save/approve custom question answers |

### AI Engine & ATS Automation Engine

| Method & Path | Access | Purpose |
|---|---|---|
| `POST /api/v1/ai/generate-answer` | Auth | Generate profile-grounded form answer + missing field flags |
| `POST /api/v1/ai/fill-form` | Auth | Semantic AI batch form field mapping |
| `POST /api/v1/ai/select-option` | Auth | AI-assisted dropdown option selector |
| `POST /api/v1/ai/analyze-job` | Auth | Structured job requirement extraction |
| `POST /api/v1/ai/parse-resume` | Auth | Structured resume text extraction |
| `POST /api/v1/ai/match-job` | Auth | Qualitative AI match assessment |
| `POST /api/v1/ai/test-key` | Auth | Validate user BYOK Gemini/Groq/NVIDIA/OpenAI key |
| `GET /api/v1/ats/supported` | Auth | List supported ATS platforms & capabilities |
| `POST /api/v1/ats/detect` | Auth | Detect ATS platform from URL/DOM signature |
| `POST /api/v1/ats/extract-job` | Auth | Normalize ATS job DOM payload |
| `POST /api/v1/ats/autofill` | Auth | Generate field autofill plan from profile + resume |
| `POST /api/v1/ats/validate` | Auth | Validate required form fields |
| `POST /api/v1/ats/submit` | Auth | Record user-approved application submission |

### Billing & Subscriptions (INR)

| Method & Path | Access | Purpose |
|---|---|---|
| `GET /api/v1/billing/plans` | Public | Return `STARTER`, `PRO`, `MAX` pricing across Monthly / 3-Month Pass / Yearly |
| `GET /api/v1/billing/status` | Auth | Active plan status & payment history |
| `POST /api/v1/billing/create-order` | Auth | Create Razorpay checkout order (with test-mode support) |
| `POST /api/v1/billing/verify` | Auth | Verify Razorpay payment signature & activate subscription |
| `POST /api/v1/billing/webhook/razorpay` | Public | Razorpay webhook handler (HMAC verified) |

### Startup / Recruiter Portal (`RecruiterGuard`: `RECRUITER` | `ADMIN`)

| Method & Path | Access | Purpose |
|---|---|---|
| `GET /api/v1/recruiter/jobs` | Recruiter | Paginated company recruiter job listings (`MY_COMPANY` / `MY_POSTS` only) |
| `GET /api/v1/recruiter/analytics` | Recruiter | Recruiter pipeline funnel, shortlist rate, avg match score & skill analytics |
| `POST /api/v1/recruiter/jobs` | Recruiter | Post job (`salaryMin >= 20000`, `OUR_PLATFORM`/`EXTERNAL_PORTAL`, `customQuestions`) |
| `PATCH /api/v1/recruiter/jobs/:id` | Recruiter | Edit own company job posting |
| `DELETE /api/v1/recruiter/jobs/:id` | Recruiter | Delete own company job posting |
| `GET /api/v1/recruiter/jobs/:id/applicants` | Recruiter | View candidates, profiles, skills & resumes for a job |
| `PATCH /api/v1/recruiter/applications/:id/status` | Recruiter | Update candidate hiring status (`SHORTLISTED`, `INTERVIEW`, `OFFER`, `REJECTED`, etc.) |

### Standalone Admin Console (`AdminGuard`: `ADMIN` only)

| Method & Path | Access | Purpose |
|---|---|---|
| `GET /api/v1/admin/god-view` | Admin | Redis-cached platform overview (users, 24h Web/Ext usage, revenue, jobs, AI) |
| `GET /api/v1/admin/users` | Admin | Keyset cursor-paginated user search with role/surface/status/plan filters |
| `GET /api/v1/admin/users/:id` | Admin | Complete user dossier, Web vs Extension activity & recent records |
| `PATCH /api/v1/admin/users/:id` | Admin | Suspend/activate user, change role or display name |
| `POST /api/v1/admin/users/:id/grant-plan` | Admin | Manually grant plan tier + duration to user |
| `GET /api/v1/admin/payments` | Admin | Cursor-paginated INR payments ledger |
| `GET /api/v1/admin/activity` | Admin | Unified chronological activity log across Web, Extension & System |
| `GET /api/v1/admin/ats/platforms` | Admin | List 24 syncable ATS platforms + curated board catalog (`INTERNSHALA` excluded) |
| `GET /api/v1/admin/jobs` | Admin | Paginated multi-page Job Board directory with feed/status/ATS filters |
| `GET /api/v1/admin/jobs/:id` | Admin | Inspect job details & applicants |
| `PATCH /api/v1/admin/jobs/:id` | Admin | Edit job fields, active state, expiry or application mode |
| `DELETE /api/v1/admin/jobs/:id` | Admin | Delete job posting |
| `POST /api/v1/admin/jobs/sync` | Admin | Sync single ATS board token or career URL (Internshala blocked) |
| `POST /api/v1/admin/jobs/bulk-sync` | Admin | Linkless filter-based bulk ATS/feed scrape & sync (Internshala blocked) |
| `POST /api/v1/admin/jobs/scrape-preview` | Admin | Scrape Remotive, Arbeitnow, Jobicy, ATS boards, or career URLs with filters and return preview listings |
| `POST /api/v1/admin/jobs/sync-scraped` | Admin | Persist user-selected scraped listings into the live Job Board |
| `GET /api/v1/admin/recruiters` | Admin | Paginated list of registered company recruiters & posting metrics |
| `GET /api/v1/admin/recruiters/:id` | Admin | Inspect recruiter company, posted jobs & received applications |
| `GET /api/v1/admin/recruiter-applications` | Admin | Paginated global list of all candidate applications submitted to recruiters |
| `PATCH /api/v1/admin/recruiter-applications/:id/status` | Admin | Update application status on a recruiter-posted job |
| `GET /api/v1/admin/smtp/status` | Admin | Return active SMTP/Resend/dev mail driver status |
| `POST /api/v1/admin/smtp/test` | Admin | Verify SMTP connection and send a live test email |
