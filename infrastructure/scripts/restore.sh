#!/usr/bin/env bash
set -euo pipefail

# VyaparOS Nepal — PostgreSQL Backup Restore & Verification Script
# Usage:
#   DIRECT_URL="postgresql://..." ./infrastructure/scripts/restore.sh backups/vyaparos-20261130T025000Z.sql.gz

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <path-to-backup.sql.gz | path-to-backup.vyaparbackup.json.gz> [--verify-only]" >&2
  exit 1
fi

BACKUP_FILE="$1"
MODE_FLAG="${2:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DB_URL="${DIRECT_URL:-${DATABASE_URL:-}}"

if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "[restore] ERROR: Backup file not found: ${BACKUP_FILE}" >&2
  exit 1
fi

if [[ -z "${TARGET_DB_URL}" ]]; then
  echo "[restore] ERROR: DIRECT_URL or DATABASE_URL must be set." >&2
  exit 1
fi

if [[ "${BACKUP_FILE}" == *.vyaparbackup.json.gz ]] || [[ "${MODE_FLAG}" == "--verify-only" ]]; then
  node "${SCRIPT_DIR}/db-backup-verify.mjs" --mode=verify --file="${BACKUP_FILE}"
  exit 0
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "[restore] ERROR: psql client is required to restore raw .sql.gz dumps (sudo apt-get install -y postgresql-client)." >&2
  exit 1
fi

gunzip -c "${BACKUP_FILE}" | psql "${TARGET_DB_URL}" -v ON_ERROR_STOP=1
echo "[restore] PostgreSQL restore completed successfully from ${BACKUP_FILE}"
