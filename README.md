# ApplyPilot

AI-powered universal job discovery, transparent resume-to-job matching, guarded ATS autofill, and centralized application tracking platform.

## Architecture Overview

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete system architecture, Mermaid ER diagram, API specification, security boundaries, and phase-wise roadmap.

- `apps/api`: NestJS REST API (`/api/v1`, Swagger `/api/docs`), Prisma ORM, BullMQ workers
- `apps/web`: Next.js 15 + React + Tailwind CSS + TanStack Query SaaS dashboard
- `apps/extension`: Manifest V3 Chrome browser extension (React + TypeScript + `@applypilot/ats-adapters`)
- `packages/shared-types`: Shared TypeScript interfaces & DTO contracts
- `packages/validation`: Zod schemas shared across API, web, and extension
- `packages/ats-adapters`: Modular ATS adapters (Greenhouse, Lever, Ashby, Workday, LinkedIn)
- `packages/config`: Shared configuration constants and queue names

## Local Development (Docker Compose)

1. Copy environment variables:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL, Redis, API, Worker, and Web:
   ```bash
   docker compose up --build -d
   ```
3. Run database migrations & seed:
   ```bash
   docker compose exec api npx prisma migrate deploy
   docker compose exec api npx prisma db seed
   ```
4. View logs or stop services:
   ```bash
   docker compose logs -f
   docker compose down
   ```

### Local Ports
- Web Dashboard: http://localhost:3000
- Backend API: http://localhost:4000/api/v1 (Swagger: http://localhost:4000/api/docs)
- PostgreSQL: `127.0.0.1:5432` (database: `applypilot`)
- Redis: `127.0.0.1:6379`

### Seeded Demo Account
- Email: `demo@applypilot.local`
- Password: `DemoPass123!`

## Chrome Extension Setup (Developer Mode)

1. Build packages and extension bundle:
   ```bash
   npm run build:packages
   npm run build --workspace=@applypilot/extension
   ```
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select `apps/extension/dist`.

## Roadmap Status
- [x] Phase 1: Foundation (Monorepo, Docker Compose, Prisma schema & initial migration, Auth & JWT rotation, Web shell)
- [x] Phase 2: Candidate Management (Profiles CRUD, PDF/DOCX resume upload & structured parser, immutable storage)
- [x] Phase 3: Job Discovery (Greenhouse, Lever, Ashby, Workday, LinkedIn adapters, URL import, public board sync, deduplication)
- [x] Phase 4: AI Engine (Mock/Gemini/OpenAI provider abstraction, transparent weighted matching, anti-fabrication answer assistant)
- [x] Phase 5: Chrome Extension (Manifest V3 popup, background worker, content scripts, 8 extension screens)
- [x] Phase 6 & 7: Application Tracking Dashboard & LinkedIn User-Directed Assistance
- [x] Phase 8: Unit, ATS Adapter & Supertest Integration Tests
