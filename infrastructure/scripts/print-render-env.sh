#!/usr/bin/env bash
# Prints the exact values you must paste into Render's Environment tab.
# Reads them from apps/api/.env so nothing has to be retyped by hand.
set -euo pipefail
ENV_FILE="$(cd "$(dirname "$0")/../../apps/api" && pwd)/.env"
for key in DATABASE_URL DIRECT_URL JWT_ACCESS_SECRET JWT_REFRESH_SECRET OTP_HMAC_SECRET; do
  value="$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d= -f2-)"
  value="${value%\"}"; value="${value#\"}"   # strip surrounding quotes
  if [ -z "$value" ]; then echo "# ${key} is MISSING in apps/api/.env"; else echo "${key}=${value}"; fi
done
