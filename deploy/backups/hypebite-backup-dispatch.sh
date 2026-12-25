#!/usr/bin/env bash
# Safe root queue dispatcher: picks up requested manual backups & DR tests from PostgreSQL.
# Prevents the unprivileged web app user from ever executing root shell commands directly.
set -euo pipefail

DB_NAME="hypebite"
REQ_BK="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT id FROM backup_runs WHERE status='requested' ORDER BY started_at ASC LIMIT 1;" 2>/dev/null | tr -d '[:space:]' || true)"
if [ -n "$REQ_BK" ] && [[ "$REQ_BK" =~ ^[a-zA-Z0-9_-]+$ ]]; then
  sudo -u postgres psql -d "$DB_NAME" -c "DELETE FROM backup_runs WHERE id='${REQ_BK}' AND status='requested';" >/dev/null 2>&1 || true
  /usr/local/bin/hypebite-backup.sh manual >/var/log/hypebite-backup.log 2>&1 || true
fi

REQ_DR="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT id FROM dr_recovery_tests WHERE status='requested' ORDER BY started_at ASC LIMIT 1;" 2>/dev/null | tr -d '[:space:]' || true)"
if [ -n "$REQ_DR" ]; then
  # Strictly validate ID characters to prevent injection
  if [[ "$REQ_DR" =~ ^[a-zA-Z0-9_-]+$ ]]; then
    /usr/local/bin/hypebite-dr-test.sh "$REQ_DR" >/var/log/hypebite-dr-test.log 2>&1 || true
  fi
fi
