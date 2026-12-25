#!/usr/bin/env bash
# Manual rollback to a specified or previous healthy release.
# Usage: ./scripts/release-rollback.sh [release_version]
set -euo pipefail

APP_ROOT="/opt/hypebite-billing"
RELEASES_DIR="${APP_ROOT}/releases"
TARGET_VER="${1:-}"

if [ -z "$TARGET_VER" ]; then
  CURRENT="$(basename "$(readlink -f "${APP_ROOT}/current" 2>/dev/null || echo '')")"
  TARGET_VER="$(ls -1dt "${RELEASES_DIR}"/* | xargs -n1 basename | grep -v "^${CURRENT}$" | head -n 1)"
fi

TARGET_PATH="${RELEASES_DIR}/${TARGET_VER}"
if [ ! -d "$TARGET_PATH" ]; then
  echo "[rollback] Release not found: ${TARGET_PATH}"
  exit 1
fi

echo "[rollback] Switching to ${TARGET_VER} (database migrations are NOT destructively reversed)..."
ln -sfn "$TARGET_PATH" "${APP_ROOT}/current"
ln -sfn "${TARGET_PATH}/dist" "${APP_ROOT}/dist"
ln -sfn "${TARGET_PATH}/dist-server" "${APP_ROOT}/dist-server"
systemctl restart hypebite-billing-auth hypebite-billing-worker
sleep 3
curl -fsS --max-time 5 http://127.0.0.1:3080/api/health
echo ""
echo "[rollback] Rolled back cleanly to ${TARGET_VER}."
