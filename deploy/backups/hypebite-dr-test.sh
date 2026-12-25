#!/usr/bin/env bash
# HypeBite Billing — Isolated Disaster Recovery Restore Verification
# NEVER touches or overwrites the production 'hypebite' database.
# Never sends emails, Discord DMs, payment calls, or provisioning commands.
set -euo pipefail
umask 077

BACKUP_ROOT="/var/backups/hypebite-encrypted"
DB_DIR="${BACKUP_ROOT}/db"
CFG_DIR="${BACKUP_ROOT}/config"
KEY_FILE="/etc/hypebite/backup.key"
LOCK_FILE="/var/lock/hypebite-dr-test.lock"
DB_NAME="hypebite"
ENV_FILE="/opt/hypebite-billing/.env"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
TMPDB="hypebite_dr_test_${TS}"
TMPDB="${TMPDB,,}"
TEST_ID="${1:-dr_${TS}}"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[dr-test] Another DR test is already running; skipping."
  exit 0
fi

cleanup() {
  sudo -u postgres psql -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TMPDB}' AND pid <> pg_backend_pid();" >/dev/null 2>&1 || true
  sudo -u postgres psql -c "DROP DATABASE IF EXISTS \"${TMPDB}\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

send_discord_alert() {
  local title="$1" msg="$2" color="$3" enabled webhook payload
  enabled="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT discord_alerts_enabled FROM backup_settings WHERE id='default';" 2>/dev/null || echo 'f')"
  [ "$enabled" = "t" ] || return 0
  webhook=""
  [ -f "$ENV_FILE" ] && webhook="$(grep -E '^BACKUP_DISCORD_WEBHOOK_URL=' "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '"' || true)"
  [ -n "$webhook" ] || return 0
  payload="$(node -e "console.log(JSON.stringify({allowed_mentions:{parse:[]},embeds:[{title:process.argv[1],description:process.argv[2],color:Number(process.argv[3]),timestamp:new Date().toISOString()}]}))" "$title" "$msg" "$color" 2>/dev/null || true)"
  [ -n "$payload" ] && curl -fsS -m 10 -H "Content-Type: application/json" -d "$payload" "$webhook" >/dev/null 2>&1 || true
}

LATEST_ROW="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT id || '|' || filename FROM backup_runs WHERE status='verified' AND tier IN ('6h','daily','weekly','monthly','manual') AND filename IS NOT NULL ORDER BY completed_at DESC LIMIT 1;")"
if [ -z "$LATEST_ROW" ]; then
  echo "[dr-test] No verified encrypted backup found."
  exit 1
fi
BK_ID="${LATEST_ROW%%|*}"
BK_FILE="${LATEST_ROW#*|}"
BK_PATH="${DB_DIR}/${BK_FILE}"

if [ ! -f "$BK_PATH" ] || [ ! -f "$KEY_FILE" ]; then
  echo "[dr-test] Missing backup file or encryption key."
  exit 1
fi

sudo -u postgres psql -d "$DB_NAME" -c "INSERT INTO dr_recovery_tests (id,backup_run_id,backup_filename,status,started_at) VALUES ('${TEST_ID}','${BK_ID}','${BK_FILE}','running',now()) ON CONFLICT (id) DO UPDATE SET backup_run_id='${BK_ID}',backup_filename='${BK_FILE}',status='running',started_at=now();" >/dev/null

T0="$(date +%s%3N)"
# Verify checksum first
if ! (cd "$DB_DIR" && sha256sum -c "${BK_FILE}.sha256" >/dev/null 2>&1); then
  sudo -u postgres psql -d "$DB_NAME" -c "UPDATE dr_recovery_tests SET status='failed',error_message='SHA-256 checksum verification failed.',completed_at=now() WHERE id='${TEST_ID}';" >/dev/null
  send_discord_alert "HypeBite DR Test FAILED" "Checksum mismatch on ${BK_FILE}." 15158332
  exit 1
fi

# Create isolated temp DB and restore decrypted backup stream (zero plaintext on disk!)
sudo -u postgres createdb "$TMPDB"
if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -pass "file:${KEY_FILE}" -in "$BK_PATH" \
  | sudo -u postgres pg_restore --no-owner --no-acl --exit-on-error -d "$TMPDB"; then
  sudo -u postgres psql -d "$DB_NAME" -c "UPDATE dr_recovery_tests SET status='failed',error_message='pg_restore failed into isolated database.',completed_at=now() WHERE id='${TEST_ID}';" >/dev/null
  send_discord_alert "HypeBite DR Test FAILED" "Restore failed for ${BK_FILE}." 15158332
  exit 1
fi

# Verification checks strictly inside isolated temp DB
MIGS="$(sudo -u postgres psql -d "$TMPDB" -tAc "SELECT count(*) FROM schema_migrations;" | tr -d '[:space:]')"
USERS="$(sudo -u postgres psql -d "$TMPDB" -tAc "SELECT count(*) FROM \"user\";" | tr -d '[:space:]')"
INVS="$(sudo -u postgres psql -d "$TMPDB" -tAc "SELECT count(*) FROM invoices;" | tr -d '[:space:]')"
PAYS="$(sudo -u postgres psql -d "$TMPDB" -tAc "SELECT count(*) FROM payments;" | tr -d '[:space:]')"
SVCS="$(sudo -u postgres psql -d "$TMPDB" -tAc "SELECT count(*) FROM services;" | tr -d '[:space:]')"

# Wallet balance vs immutable ledger sum check
WALLET_DIFF="$(sudo -u postgres psql -d "$TMPDB" -tAc "SELECT count(*) FROM user_wallets w WHERE w.balance_paise <> COALESCE((SELECT sum(t.amount_paise) FROM wallet_transactions t WHERE t.user_id = w.user_id), 0);" | tr -d '[:space:]')"
WALLET_OK="true"
[ "${WALLET_DIFF:-0}" != "0" ] && WALLET_OK="false"

# Foreign key / orphan consistency checks
FK_VIOLS="$(sudo -u postgres psql -d "$TMPDB" -tAc "
  SELECT (
    (SELECT count(*) FROM invoices i LEFT JOIN \"user\" u ON u.id = i.user_id WHERE u.id IS NULL) +
    (SELECT count(*) FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE i.id IS NULL) +
    (SELECT count(*) FROM wallet_transactions t LEFT JOIN \"user\" u ON u.id = t.user_id WHERE u.id IS NULL)
  );" | tr -d '[:space:]')"

# Verify latest encrypted config archive decrypts cleanly
CFG_OK="false"
CFG_LATEST="$(ls -1t "${CFG_DIR}"/hypebite-config-*.tar.gz.enc 2>/dev/null | head -n1 || true)"
if [ -n "$CFG_LATEST" ]; then
  if openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -pass "file:${KEY_FILE}" -in "$CFG_LATEST" | tar -tzf - >/dev/null 2>&1; then
    CFG_OK="true"
  fi
fi

T1="$(date +%s%3N)"
DUR=$((T1 - T0))

FINAL_STATUS="passed"
if [ "$WALLET_OK" != "true" ] || [ "${FK_VIOLS:-0}" != "0" ]; then
  FINAL_STATUS="failed"
fi

SUMMARY="$(node -e "console.log(JSON.stringify({isolatedDb:process.argv[1],backupFile:process.argv[2],migrations:Number(process.argv[3]),users:Number(process.argv[4]),invoices:Number(process.argv[5]),payments:Number(process.argv[6]),services:Number(process.argv[7]),walletMismatches:Number(process.argv[8]),fkViolations:Number(process.argv[9]),configArchiveOk:process.argv[10]==='true',durationMs:Number(process.argv[11])}))" "$TMPDB" "$BK_FILE" "$MIGS" "$USERS" "$INVS" "$PAYS" "$SVCS" "$WALLET_DIFF" "$FK_VIOLS" "$CFG_OK" "$DUR")"
SUMMARY_ESC="$(printf '%s' "$SUMMARY" | sed "s/'/''/g")"

sudo -u postgres psql -d "$DB_NAME" -c "UPDATE dr_recovery_tests SET status='${FINAL_STATUS}',duration_ms=${DUR},migrations_count=${MIGS},users_count=${USERS},invoices_count=${INVS},payments_count=${PAYS},services_count=${SVCS},wallet_balance_matches_ledger=${WALLET_OK},fk_violations_count=${FK_VIOLS},config_archive_ok=${CFG_OK},summary_json='${SUMMARY_ESC}'::jsonb,completed_at=now() WHERE id='${TEST_ID}';" >/dev/null

# Update estimated RTO based on latest measured restore time (with safety margin)
RTO_SEC=$(( (DUR / 1000) + 120 ))
sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_settings SET estimated_rto_seconds=${RTO_SEC},updated_at=now() WHERE id='default';" >/dev/null

echo "[dr-test] ${FINAL_STATUS^^} ${BK_FILE} in ${DUR}ms | migs=${MIGS} users=${USERS} invs=${INVS} pays=${PAYS} svcs=${SVCS} wallet_ok=${WALLET_OK} fk_viols=${FK_VIOLS} cfg_ok=${CFG_OK}"
if [ "$FINAL_STATUS" = "passed" ]; then
  send_discord_alert "HypeBite DR Test PASSED" "Restored ${BK_FILE} into isolated DB in ${DUR}ms (migrations=${MIGS}, users=${USERS}, invoices=${INVS}, payments=${PAYS}, wallet_ok=${WALLET_OK}, fk_violations=${FK_VIOLS})." 3066993
else
  send_discord_alert "HypeBite DR Test FAILED" "Discrepancies found restoring ${BK_FILE}: wallet_ok=${WALLET_OK}, fk_violations=${FK_VIOLS}." 15158332
  exit 1
fi
