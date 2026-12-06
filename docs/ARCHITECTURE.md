# ApplyPilot — System Architecture & Technical Specification

## 1. Detailed System Architecture

ApplyPilot is designed as a **modular monolith** backed by asynchronous BullMQ workers, a Next.js SaaS dashboard, and a Manifest V3 Chrome browser extension sharing strongly-typed contracts via workspace packages.

```mermaid
flowchart LR
  subgraph Client["Client Surfaces"]
    Web["Next.js Dashboard (Port 3000)"]
    Ext["Chrome Extension (MV3)"]
  end

  subgraph Core["Backend Modular Monolith (Port 4000)"]
    API["NestJS REST API (/api/v1)"]
    Auth["Auth & RBAC/Ownership Guards"]
    Modules["Domain Modules: Profiles, Resumes, Jobs, Matching, Applications, ATS, AI"]
    Queue["BullMQ Producer"]
  end

  subgraph Async["Background Processing"]
    Worker["BullMQ Worker Process"]
    AI["AI Provider Abstraction (Mock | Gemini | OpenAI-Compatible)"]
    Sources["Job Source Adapters (Greenhouse, Lever, Ashby, Workday, LinkedIn)"]
    Storage["File Storage Abstraction (Local Volume -> S3-ready)"]
  end

  subgraph Data["Data Layer"]
    PG[("PostgreSQL 16 (applypilot)")]
    Redis[("Redis 7 (Queues & Rate Limit)")]
  end

  Web -->|"HTTPS / REST + JWT"| API
  Ext -->|"REST + JWT + ATS Context"| API
  Ext <-->|"Content Script / DOM Inspection"| TargetATS["ATS Portals (Greenhouse, Lever, Ashby, Workday, LinkedIn)"]
  API --> Auth --> Modules
  Modules --> PG
  Modules --> Storage
  Modules --> Queue --> Redis
  Redis --> Worker
  Worker --> PG
  Worker --> AI
  Worker --> Sources
  Worker --> Storage
```

### Architectural Principles
- **Modular Monolith**: All domain modules (`auth`, `users`, `profiles`, `resumes`, `jobs`, `job-sources`, `matching`, `applications`, `ats`, `ai`, `notifications`) live inside `apps/api` with clean dependency injection and service/repository separation.
- **Worker Separation**: Heavy or external tasks (resume text extraction/parsing, job feed ingestion, batch job matching, AI answer generation, notifications) run in a dedicated BullMQ worker entry point sharing the same Prisma and service layer.
- **Safety & Trust Boundaries**:
  - Default automation mode is **Approval Mode**: forms are analyzed and filled, answers are staged for review, and submission requires explicit user confirmation.
  - External job descriptions and webpage DOM content are treated as **untrusted input** (sanitized, never interpolated into system prompts as instructions, never executed as code).
  - No CAPTCHA solving, MFA bypassing, credential harvesting, or anti-bot evasion. LinkedIn and Workday rely on user-directed assistance inside the user's own authenticated browser session.
  - AI never fabricates experience, skills, education, or salary; missing fields are flagged for user input.
  - Original uploaded resumes are immutable; any AI-assisted tailoring is stored separately and never overwrites the original file.

---

## 2. Complete Database ER Diagram

```mermaid
erDiagram
  users ||--o{ refresh_tokens : has
  users ||--o{ password_reset_tokens : has
  users ||--|| user_settings : configures
  users ||--o{ candidate_profiles : owns
  users ||--o{ resumes : uploads
  users ||--o{ job_matches : receives
  users ||--o{ applications : submits
  users ||--o{ automation_sessions : runs
  users ||--o{ ai_generations : triggers
  users ||--o{ notifications : receives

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

## 3. Monorepo Folder Structure

```text
applypilot/
├── apps/
│   ├── web/                       # Next.js 15 (App Router, Tailwind, shadcn-style UI, TanStack Query)
│   │   ├── src/
│   │   │   ├── app/
│   │   │   ├── components/
│   │   │   └── lib/
│   │   ├── Dockerfile
│   │   └── package.json
│   ├── api/                       # NestJS REST API + BullMQ Worker + Prisma
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   ├── migrations/
│   │   │   └── seed.ts
│   │   ├── src/
│   │   │   ├── auth/
│   │   │   ├── users/
│   │   │   ├── profiles/
│   │   │   ├── resumes/
│   │   │   ├── jobs/
│   │   │   ├── job-sources/
│   │   │   ├── matching/
│   │   │   ├── applications/
│   │   │   ├── ats/
│   │   │   ├── ai/
│   │   │   ├── notifications/
│   │   │   ├── queue/
│   │   │   ├── storage/
│   │   │   ├── prisma/
│   │   │   ├── common/
│   │   │   ├── main.ts
│   │   │   └── worker.ts
│   │   ├── test/
│   │   ├── Dockerfile
│   │   └── package.json
│   └── extension/                 # Chrome Extension (Manifest V3, React, TypeScript, Vite)
│       ├── src/
│       │   ├── popup/
│       │   ├── background/
│       │   ├── content/
│       │   ├── adapters/
│       │   ├── components/
│       │   └── lib/
│       ├── public/manifest.json
│       └── package.json
├── packages/
│   ├── shared-types/              # Shared TypeScript interfaces, enums, DTO contracts
│   ├── validation/                # Shared Zod schemas (auth, profiles, jobs, applications, ATS)
│   ├── ats-adapters/              # Modular ATS adapters (Greenhouse, Lever, Ashby, Workday, LinkedIn)
│   └── config/                    # Environment & shared constants/config helpers
├── infrastructure/
│   ├── docker/
│   └── postgres/
├── docs/
│   └── ARCHITECTURE.md
├── docker-compose.yml
├── .env.example
├── README.md
└── package.json
```

---

## 4. API Specification (`/api/v1`)

All endpoints except auth login/register/refresh/forgot-password and health checks require `Authorization: Bearer <accessToken>`. Swagger UI is exposed at `/api/docs`.

| Domain | Method & Path | Purpose |
|---|---|---|
| Health | `GET /api/v1/health` | Liveness + PostgreSQL & Redis readiness check |
| Auth | `POST /api/v1/auth/register` | Register user (Argon2 hash) + default settings |
| Auth | `POST /api/v1/auth/login` | Issue JWT access token + rotating refresh token |
| Auth | `POST /api/v1/auth/refresh` | Rotate refresh token and issue new token pair |
| Auth | `POST /api/v1/auth/logout` | Revoke refresh token(s) |
| Auth | `POST /api/v1/auth/forgot-password` | Generate password reset token (logged in dev / email hook) |
| Auth | `POST /api/v1/auth/reset-password` | Reset password with valid token |
| Auth | `GET /api/v1/auth/me` | Return authenticated user + settings |
| Settings | `GET/PATCH /api/v1/settings` | Read/update automation mode (`AUTOFILL`, `APPROVAL`, `RESTRICTED_AUTOMATION`) & AI provider |
| Profiles | `GET/POST /api/v1/profiles` | List / create candidate profiles |
| Profiles | `GET/PATCH/DELETE /api/v1/profiles/:id` | Read / update / delete profile + nested education, experience, skills, projects, certifications, achievements |
| Resumes | `POST /api/v1/resumes/upload` | Upload PDF/DOCX (size & MIME validated) + enqueue parse job |
| Resumes | `GET /api/v1/resumes` | List user resumes |
| Resumes | `GET/PATCH/DELETE /api/v1/resumes/:id` | Get resume details, set default, or delete |
| Resumes | `POST /api/v1/resumes/:id/parse` | Trigger/re-run structured resume parsing |
| Jobs | `GET /api/v1/jobs` | Paginated jobs list with filters |
| Jobs | `POST /api/v1/jobs` | Manually create normalized job |
| Jobs | `GET /api/v1/jobs/:id` | Job details + match summary |
| Jobs | `POST /api/v1/jobs/search` | Search & filter jobs |
| Jobs | `POST /api/v1/jobs/import-url` | Import & normalize job from URL via source adapter |
| Jobs | `POST /api/v1/jobs/sync` | Sync public feeds for Greenhouse/Lever/Ashby boards |
| Matching | `POST /api/v1/matching/analyze/:jobId` | Score job transparently against candidate profile & resume |
| Matching | `GET /api/v1/matching/recommendations` | Ranked job recommendations with transparent breakdown |
| Applications | `GET /api/v1/applications` | Filterable application tracker list |
| Applications | `POST /api/v1/applications` | Create/stage application record |
| Applications | `GET /api/v1/applications/:id` | Application detail, answers, and timeline events |
| Applications | `PATCH /api/v1/applications/:id/status` | Transactional status transition + event log |
| Applications | `GET /api/v1/applications/:id/events` | Application audit/history timeline |
| Applications | `POST /api/v1/applications/:id/answers` | Save/approve application answers |
| AI | `POST /api/v1/ai/match-job` | AI-assisted qualitative relevance summary |
| AI | `POST /api/v1/ai/generate-answer` | Profile-grounded answer generation + missing field detection |
| AI | `POST /api/v1/ai/parse-resume` | Structured extraction from resume text |
| AI | `POST /api/v1/ai/analyze-job` | Extract structured requirements & skills from job description |
| ATS | `GET /api/v1/ats/supported` | List supported ATS platforms & capabilities |
| ATS | `POST /api/v1/ats/detect` | Detect ATS platform from URL/DOM signature |
| ATS | `POST /api/v1/ats/extract-job` | Normalize extracted ATS job payload |
| ATS | `POST /api/v1/ats/autofill` | Build field-mapping plan from profile + resume + answers |
| ATS | `POST /api/v1/ats/validate` | Validate required fields & flag missing data |
| ATS | `POST /api/v1/ats/submit` | Policy-enforced submission recording (requires explicit user approval) |
| Notifications | `GET /api/v1/notifications` | List notifications & follow-up reminders |
| Notifications | `PATCH /api/v1/notifications/:id/read` | Mark notification read |

---

## 5. Phase-Wise Implementation Plan

1. **Phase 1 — Foundation**: Monorepo workspaces, shared packages, Docker Compose (Postgres 16, Redis 7, API, Worker, Web), Prisma schema & initial migration, seed script, NestJS API with Auth (register, login, refresh, logout, forgot/reset password, JWT guards, Swagger, rate limiting), Next.js dashboard shell with login/register & theme toggle.
2. **Phase 2 — Candidate Management**: Full Candidate Profile CRUD (personal info, preferences, education, experience, skills, projects, certifications, achievements), Resume upload (PDF/DOCX, local volume storage abstraction), PDF/DOCX text extraction & structured parsing pipeline (sync + BullMQ worker), Web UI for Profile & Resumes.
3. **Phase 3 — Job Discovery**: Job source adapters (`Greenhouse`, `Lever`, `Ashby`, `Workday`, `LinkedIn`, `Manual`), public board sync for Greenhouse/Lever/Ashby, URL import & normalization, duplicate detection (`source_id + external_job_id`), Web UI for Discover Jobs.
4. **Phase 4 — AI Engine**: Provider abstraction (`MockAIProvider`, `GeminiProvider`, `OpenAICompatibleProvider`), transparent rule-based + skill-weighted Job Matching engine, profile-grounded answer generation with anti-fabrication & missing-field detection, `ai_generations` audit table, Web UI for Recommended Jobs & Match Breakdown.
5. **Phase 5 — Chrome Extension & ATS Engine**: `@applypilot/ats-adapters` (`Greenhouse`, `Lever`, `Ashby`, `Workday`, `LinkedIn` with semantic/label-based selectors), Manifest V3 Chrome extension (Popup, Background service worker, Content script, Login, Job Detected, Match Details, Autofill Assistant, Review, Completed, Unsupported ATS screens).
6. **Phase 6 & 7 — Application Tracking & LinkedIn Assistance**: Transactional status transitions, notes, follow-up reminders, interview details, status history timeline, Overview analytics widgets, Automation Settings (Autofill / Approval / Restricted Automation), Integrations & Settings pages, user-directed LinkedIn Easy Apply assistance.
7. **Phase 8 — Quality & Testing**: Unit tests (Jest), API integration tests (Supertest), E2E / UI smoke tests (Playwright), security verification, performance tuning, final README & verification report.
