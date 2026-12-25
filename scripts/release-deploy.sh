#!/usr/bin/env bash
# Versioned atomic release deploy with smoke tests & automatic rollback (loop-guarded).
# Usage: ./scripts/release-deploy.sh <tarball_path> <release_version>
set -euo pipefail

TARBALL="${1:?tarball path required}"
VERSION="${2:?release version required}"
APP_ROOT="/opt/hypebite-billing"
RELEASES_DIR="${APP_ROOT}/releases"
RELEASE_PATH="${RELEASES_DIR}/${VERSION}"
CURRENT_LINK="${APP_ROOT}/current"
LOCK_FILE="/tmp/hypebite-deploy.lock"
ROLLBACK_FLAG="/tmp/hypebite-rollback-active"

exec 9>"$LOCK_FILE"
flock -n 9 || { echo "[deploy] Another deploy is already running."; exit 1; }

if [ -f "$ROLLBACK_FLAG" ]; then
  echo "[deploy] Rollback guard active ($ROLLBACK_FLAG). Clear after investigating before retrying."
  exit 1
fi

mkdir -p "$RELEASES_DIR" "$RELEASE_PATH"
PREV_TARGET="$(readlink -f "$CURRENT_LINK" 2>/dev/null || true)"
PREV_VERSION="$(basename "${PREV_TARGET:-none}")"

echo "[deploy] Extracting release ${VERSION}..."
tar -xzf "$TARBALL" -C "$RELEASE_PATH"

echo "[deploy] Installing production dependencies..."
cd "$RELEASE_PATH"
ln -sfn "${APP_ROOT}/.env" "${RELEASE_PATH}/.env"
npm install --omit=dev --no-audit --no-fund --loglevel=warn

echo "[deploy] Running backward-compatible database migrations..."
set -a; source "${APP_ROOT}/.env"; set +a
node dist-server/scripts/migrate.js

echo "[deploy] Swapping release symlink ${PREV_VERSION} -> ${VERSION}..."
ln -sfn "$RELEASE_PATH" "$CURRENT_LINK"
ln -sfn "$RELEASE_PATH/dist" "${APP_ROOT}/dist"
ln -sfn "$RELEASE_PATH/dist-server" "${APP_ROOT}/dist-server"

systemctl restart hypebite-billing-auth hypebite-billing-worker

echo "[deploy] Running health smoke tests..."
HEALTH_OK=0
for i in 1 2 3 4 5 6; do
  if curl -fsS --max-time 5 http://127.0.0.1:3080/api/health | grep -q '"ok":true'; then
    HEALTH_OK=1
    break
  fi
  sleep 2
done

if [ "$HEALTH_OK" -ne 1 ]; then
  echo "[deploy] HEALTH CHECK FAILED! Rolling back automatically to ${PREV_VERSION}..."
  touch "$ROLLBACK_FLAG"
  if [ -n "$PREV_TARGET" ] && [ -d "$PREV_TARGET" ]; then
    ln -sfn "$PREV_TARGET" "$CURRENT_LINK"
    ln -sfn "${PREV_TARGET}/dist" "${APP_ROOT}/dist"
    ln -sfn "${PREV_TARGET}/dist-server" "${APP_ROOT}/dist-server"
    systemctl restart hypebite-billing-auth hypebite-billing-worker
  fi
  echo "[deploy] Automatic rollback complete. Investigate before clearing ${ROLLBACK_FLAG}."
  exit 1
fi

echo "[deploy] Release ${VERSION} is HEALTHY. Keeping last 5 releases."
ls -1dt "${RELEASES_DIR}"/* | tail -n +6 | xargs -r rm -rf
