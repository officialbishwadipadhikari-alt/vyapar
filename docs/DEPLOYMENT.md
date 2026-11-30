# VyaparOS Nepal — Production Deployment Guide (`DEPLOYMENT.md`)

## 1. Docker Compose Production Stack
The repository includes a complete multi-container production topology in `docker-compose.yml`:
- **`postgres`** (`postgres:16-alpine`) — Persistent relational database with healthcheck.
- **`redis`** (`redis:7-alpine`) — Ephemeral cache & worker coordination store.
- **`api`** (`infrastructure/docker/Dockerfile.api`) — Fastify `/api/v1` server running Prisma PostgreSQL client.
- **`worker`** (`infrastructure/docker/Dockerfile.worker`) — Background operational sweep daemon (batch expiry, low stock, cheque maturity, license renewals).
- **`web`** (`infrastructure/docker/Dockerfile.web`) — Compiled Vite PWA static assets.
- **`nginx`** (`infrastructure/nginx/nginx.conf`) — Reverse proxy serving static SPA assets with gzip compression and routing `/api/` and `/docs` to `api:4000`.

## 2. Launching with Docker Compose
```bash
cp .env.example .env
# Edit .env to set strong JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, and POSTGRES_PASSWORD

docker compose up -d --build
```

## 3. Backups, Restore & Monitoring
- **Automated Backups:** Run `./infrastructure/scripts/backup.sh` via cron to create timestamped compressed database dumps under `./backups/`.
- **Disaster Recovery:** Restore any snapshot via `./infrastructure/scripts/restore.sh ./backups/<snapshot_file>`.
- **Health & Monitoring:**
  - Liveness probe: `GET /api/v1/health`
  - Prometheus scrape template: `infrastructure/monitoring/prometheus.yml`
  - Continuous Integration: `.github/workflows/ci.yml` runs typechecks, unit/integration tests, and production builds on every push/PR.
