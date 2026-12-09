# Scaling ApplyPilot

## Honest capacity model
"1M concurrent users" is an **infrastructure** target, not a code property. The code is now stateless and
horizontally scalable; reaching 1M needs the infra below. Real concurrency is far lower than registered users:
~1M *concurrent connections* ≈ 30–60k req/s at typical think-time, i.e. **~60–150 API pods**, not one box.

| Tier | Users (registered) | Concurrent | Setup |
|------|-------------------|-----------|-------|
| 1 | up to ~50k | ~2k | single VM, `docker-compose.yml` as-is |
| 2 | ~500k | ~25k | `docker-compose.scale.yml`, 4–8 API replicas, PgBouncer, S3, managed Postgres |
| 3 | millions | 100k–1M | Kubernetes + HPA, Postgres primary + read replicas, Redis cluster, CDN, queue workers |

## What the code now does
- **Stateless API** – no local state; JWT; uploads via S3 driver (`STORAGE_DRIVER=s3`).
- **Redis rate limiting** (shared across replicas) + stricter limits on auth endpoints; nginx edge limits.
- **No DB hit per request for auth** – 30s identity cache (`AUTH_CACHE_TTL_MS`). Deactivation takes ≤30s.
- **No writes on read path** – job-expiry pruning moved to the worker (was running inside `GET /jobs`).
- **Job board cached** (`BOARD_CACHE_TTL_SECONDS`, 20s) with single-flight; deep pagination capped at page 200.
- **last-seen writes** gated to 1/min/user across all replicas (Redis `SET NX`), bounded memory.
- **Race-safe applications** – unique `(user_id, job_id)`; upserts/idempotent create.
- **Retention worker** (leader-locked, batched): tokens, notifications, AI generations (90d), sessions (180d).
- Graceful shutdown, trust-proxy, keep-alive > LB timeout, `/health/live` (liveness) vs `/health` (readiness), body limits, swagger off in prod.
- **DB**: FK indexes, per-user list indexes, trigram search (title/company/location/description), partial index for active board.

## Run the scaled stack
```bash
npm i @aws-sdk/client-s3 -w @applypilot/api       # needed for STORAGE_DRIVER=s3
docker compose -f docker-compose.yml -f docker-compose.scale.yml up -d --build --scale api=6 --scale worker=2
```
Migrations run through `MIGRATE_DATABASE_URL` (direct), runtime goes through PgBouncer (transaction mode).

## Before you go past ~50k users (not done in code – needs decisions/infra)
1. **Managed Postgres** (RDS/Cloud SQL/Neon) with a **read replica**; route `GET /jobs*` + admin analytics to it.
2. **Partition** `ai_generations`, `automation_sessions`, `application_events` by month once >50M rows (retention then = `DROP PARTITION`).
3. **Real search** (Postgres FTS / Meilisearch / OpenSearch) instead of `ILIKE` once jobs > ~2M.
4. **CDN** in front of the web app and job board; cache `GET /jobs/board` at the edge for anonymous traffic.
5. **AI cost/limits**: per-user daily AI quotas + queue AI calls; provider rate limits (429s) are your real bottleneck, not the DB.
6. **Observability**: `pg_stat_statements` (enabled in the scale compose), Prometheus/Grafana, Sentry; alert on p95, pool wait, Redis memory.
7. **Load test**: `k6 run infrastructure/k6/load-test.js` — ramp in steps and fix the first bottleneck each time.

## Known trade-offs
- Auth identity cache means a role change/deactivation can lag ≤30s per replica.
- Redis down ⇒ rate limiting fails open and caches fall back to per-pod memory (service stays up).
- `jobs_description_trgm_idx` is large; on a big existing table create it with `CREATE INDEX CONCURRENTLY` manually first.
