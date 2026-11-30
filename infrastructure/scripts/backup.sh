#!/usr/bin/env bash
set -euo pipefail

# VyaparOS Nepal — Daily PostgreSQL Backup Script (Supabase Session Pooler / Direct Postgres)
# Schedule via cron (runs daily at 02:15 NPT / 20:30 UTC):
#   30 20 * * * cd /opt/vyapar-os && set -a && source .env && set +a && ./infrastructure/scripts/backup.sh >> /var/log/vyaparos-backup.log 2>&1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

BACKUP_DIR="${BACKUP_DIR:-${REPO_ROOT}/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET_DB_URL="${DIRECT_URL:-${DATABASE_URL:-}}"

if [[ -z "${TARGET_DB_URL}" ]]; then
  echo "[backup] ERROR: DIRECT_URL (preferred, port 5432) or DATABASE_URL must be set." >&2
  exit 1
fi

umask 077
mkdir -p "${BACKUP_DIR}"

if command -v pg_dump >/dev/null 2>&1; then
  OUT_FILE="${BACKUP_DIR}/vyaparos-${TIMESTAMP}.sql.gz"
  pg_dump "${TARGET_DB_URL}" --no-owner --no-acl --clean --if-exists | gzip -9 > "${OUT_FILE}"
  chmod 600 "${OUT_FILE}"
  echo "[backup] pg_dump completed: ${OUT_FILE} ($(wc -c < "${OUT_FILE}") bytes)"
else
  OUT_FILE="${BACKUP_DIR}/vyaparos-${TIMESTAMP}.vyaparbackup.json.gz"
  node "${SCRIPT_DIR}/db-backup-verify.mjs" --mode=backup --out="${OUT_FILE}"
  chmod 600 "${OUT_FILE}"
  echo "[backup] Node logical PostgreSQL backup completed: ${OUT_FILE}"
fi

# Prune local backups older than RETENTION_DAYS
find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name "vyaparos-*.sql.gz" -o -name "vyaparos-*.vyaparbackup.json.gz" \) -mtime "+${RETENTION_DAYS}" -delete

# Optional off-box object storage upload (AWS S3 / Cloudflare R2 / Backblaze B2)
if [[ -n "${BACKUP_S3_URI:-}" ]]; then
  if command -v aws >/dev/null 2>&1; then
    aws s3 cp "${OUT_FILE}" "${BACKUP_S3_URI%/}/$(basename "${OUT_FILE}")" ${BACKUP_S3_ENDPOINT:+--endpoint-url "${BACKUP_S3_ENDPOINT}"}
    echo "[backup] Uploaded off-box copy to ${BACKUP_S3_URI}"
  else
    echo "[backup] WARN: BACKUP_S3_URI set but aws CLI is not installed." >&2
  fi
fi
