#!/usr/bin/env bash
# HypeBite Billing — Automated Compressed, Encrypted & Verified Backup Script
# Usage: hypebite-backup.sh [6h|daily|weekly|monthly|manual|config|check]
# Secrets stay in /etc/hypebite/backup.key (0400 root:root) and NEVER appear in logs.
set -euo pipefail
umask 077

MODE="${1:-6h}"
BACKUP_ROOT="/var/backups/hypebite-encrypted"
DB_DIR="${BACKUP_ROOT}/db"
CFG_DIR="${BACKUP_ROOT}/config"
SEC_DIR="${BACKUP_ROOT}/secrets"
KEY_FILE="/etc/hypebite/backup.key"
ENV_FILE="/opt/hypebite-billing/.env"
LOCK_FILE="/var/lock/hypebite-backup.lock"
DB_NAME="hypebite"
TS="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "$DB_DIR" "$CFG_DIR" "$SEC_DIR" /etc/hypebite
chmod 700 "$BACKUP_ROOT" "$DB_DIR" "$CFG_DIR" "$SEC_DIR" /etc/hypebite

# Prevent overlapping runs
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "[backup] Another backup job is already running; skipping."
  exit 0
fi

# Generate dedicated backup encryption key once if missing
if [ ! -f "$KEY_FILE" ]; then
  openssl rand -base64 48 > "$KEY_FILE"
  chmod 400 "$KEY_FILE"
fi

sql_escape() {
  printf '%s' "$1" | sed "s/'/''/g"
}

send_discord_alert() {
  local title="$1"
  local msg="$2"
  local color="$3"
  local enabled webhook
  enabled="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT discord_alerts_enabled FROM backup_settings WHERE id='default';" 2>/dev/null || echo 'f')"
  [ "$enabled" = "t" ] || return 0
  webhook=""
  if [ -f "$ENV_FILE" ]; then
    webhook="$(grep -E '^BACKUP_DISCORD_WEBHOOK_URL=' "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '"' || true)"
  fi
  [ -n "$webhook" ] || return 0
  local payload
  payload="$(node -e "console.log(JSON.stringify({allowed_mentions:{parse:[]},embeds:[{title:process.argv[1],description:process.argv[2],color:Number(process.argv[3]),timestamp:new Date().toISOString()}]}))" "$title" "$msg" "$color" 2>/dev/null || true)"
  [ -n "$payload" ] || return 0
  curl -fsS -m 10 -H "Content-Type: application/json" -d "$payload" "$webhook" >/dev/null 2>&1 || true
}

get_setting() {
  sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT ${1} FROM backup_settings WHERE id='default';" 2>/dev/null | tr -d '[:space:]'
}

disk_check() {
  local threshold used_pct
  threshold="$(get_setting low_disk_threshold_pct)"
  threshold="${threshold:-85}"
  used_pct="$(df --output=pcent / | tail -n1 | tr -dc '0-9')"
  if [ "${used_pct:-0}" -ge "$threshold" ]; then
    send_discord_alert "HypeBite Backup Warning: Low Disk Space" "Root filesystem is at ${used_pct}% (threshold: ${threshold}%)." 15105570
    echo "[backup] WARN: disk usage ${used_pct}% >= ${threshold}%"
  fi
}

# Missed backup monitor mode
if [ "$MODE" = "check" ]; then
  disk_check
  missed_hrs="$(get_setting missed_backup_alert_hours)"
  missed_hrs="${missed_hrs:-8}"
  stale="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT count(*) FROM backup_runs WHERE status IN ('verified','success') AND tier IN ('6h','daily','weekly','monthly','manual') AND completed_at >= now() - interval '${missed_hrs} hours';" 2>/dev/null || echo '0')"
  if [ "${stale:-0}" = "0" ]; then
    send_discord_alert "HypeBite Backup Alert: Missed Scheduled Backup" "No verified database backup completed in the last ${missed_hrs} hours." 15158332
  fi
  exit 0
fi

# Auto-promote tier for scheduled 6h backups
TIER="$MODE"
if [ "$MODE" = "6h" ]; then
  hour="$(date -u +%H)"
  dom="$(date -u +%d)"
  dow="$(date -u +%u)"
  if [ "$hour" = "00" ] && [ "$dom" = "01" ]; then
    TIER="monthly"
  elif [ "$hour" = "00" ] && [ "$dow" = "7" ]; then
    TIER="weekly"
  elif [ "$hour" = "00" ]; then
    TIER="daily"
  fi
fi

disk_check

run_offsite() {
  local file="$1"
  local remote_sub="$2"
  local offsite_on offsite_remote
  offsite_on="$(get_setting offsite_enabled)"
  offsite_remote="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT offsite_remote FROM backup_settings WHERE id='default';" 2>/dev/null || true)"
  if [ "$offsite_on" != "t" ] || [ -z "$offsite_remote" ]; then
    echo "disabled"
    return 0
  fi
  if rclone copy "$file" "${offsite_remote}/${remote_sub}/" --retries 2 >/dev/null 2>&1; then
    if [ -f "${file}.sha256" ]; then
      rclone copy "${file}.sha256" "${offsite_remote}/${remote_sub}/" --retries 2 >/dev/null 2>&1 || true
    fi
    echo "uploaded"
  else
    send_discord_alert "HypeBite Backup Warning: Off-site Upload Failed" "Failed uploading $(basename "$file") to configured remote." 15105570
    echo "failed"
  fi
}

backup_config_and_secrets() {
  local cfg_name="hypebite-config-${TS}.tar.gz.enc"
  local cfg_path="${CFG_DIR}/${cfg_name}"
  local sec_name="hypebite-secrets-${TS}.tar.gz.enc"
  local sec_path="${SEC_DIR}/${sec_name}"
  local cfg_id="bk_cfg_${TS}"
  local sec_id="bk_sec_${TS}"
  local t0 t1 dur size sha off_st

  t0="$(date +%s%3N)"
  sudo -u postgres psql -d "$DB_NAME" -c "INSERT INTO backup_runs (id,tier,filename,encrypted,status,started_at) VALUES ('${cfg_id}','config','${cfg_name}',true,'running',now());" >/dev/null
  if tar -czf - \
      /etc/nginx/sites-available/billing.hypebite.host \
      /etc/nginx/sites-enabled/pterodactyl.conf \
      /etc/systemd/system/hypebite-billing-auth.service \
      /etc/systemd/system/hypebite-billing-worker.service \
      /etc/systemd/system/hypebite-ptero-bridge.service \
      /etc/systemd/system/pteroq.service \
      /etc/cron.d/ \
      /opt/hypebite-billing/deploy/ \
      /opt/hypebite-ptero-bridge/ \
      2>/dev/null \
    | openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -salt -pass "file:${KEY_FILE}" -out "$cfg_path"; then
    sha="$(sha256sum "$cfg_path" | awk '{print $1}')"
    printf '%s  %s\n' "$sha" "$cfg_name" > "${cfg_path}.sha256"
    chmod 600 "$cfg_path" "${cfg_path}.sha256"
    # Verify archive decrypts and lists cleanly
    if openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -pass "file:${KEY_FILE}" -in "$cfg_path" | tar -tzf - >/dev/null 2>&1; then
      size="$(stat -c%s "$cfg_path")"
      t1="$(date +%s%3N)"; dur=$((t1 - t0))
      off_st="$(run_offsite "$cfg_path" "config")"
      sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='verified',size_bytes=${size},sha256='${sha}',offsite_status='${off_st}',duration_ms=${dur},verified_at=now(),completed_at=now(),expires_at=now()+interval '14 days' WHERE id='${cfg_id}';" >/dev/null
    else
      sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='corrupted',error_message='Config archive verification failed.',completed_at=now() WHERE id='${cfg_id}';" >/dev/null
      send_discord_alert "HypeBite Backup Alert: Corruption Detected" "Config archive ${cfg_name} failed integrity verification." 15158332
    fi
  else
    sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='failed',error_message='Config archive creation failed.',completed_at=now() WHERE id='${cfg_id}';" >/dev/null
  fi

  # Secrets archive stored SEPARATELY (root-only 0600, never exposed in dashboard downloads)
  t0="$(date +%s%3N)"
  sudo -u postgres psql -d "$DB_NAME" -c "INSERT INTO backup_runs (id,tier,filename,encrypted,status,started_at) VALUES ('${sec_id}','secrets','${sec_name}',true,'running',now());" >/dev/null
  if tar -czf - "$ENV_FILE" /etc/hypebite-ptero-bridge/bridge.token 2>/dev/null \
    | openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -salt -pass "file:${KEY_FILE}" -out "$sec_path"; then
    sha="$(sha256sum "$sec_path" | awk '{print $1}')"
    printf '%s  %s\n' "$sha" "$sec_name" > "${sec_path}.sha256"
    chmod 600 "$sec_path" "${sec_path}.sha256"
    if openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -pass "file:${KEY_FILE}" -in "$sec_path" | tar -tzf - >/dev/null 2>&1; then
      size="$(stat -c%s "$sec_path")"
      t1="$(date +%s%3N)"; dur=$((t1 - t0))
      off_st="$(run_offsite "$sec_path" "secrets")"
      sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='verified',size_bytes=${size},sha256='${sha}',offsite_status='${off_st}',duration_ms=${dur},verified_at=now(),completed_at=now(),expires_at=now()+interval '14 days' WHERE id='${sec_id}';" >/dev/null
    else
      sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='corrupted',error_message='Secrets archive verification failed.',completed_at=now() WHERE id='${sec_id}';" >/dev/null
    fi
  else
    sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='failed',error_message='Secrets archive creation failed.',completed_at=now() WHERE id='${sec_id}';" >/dev/null
  fi
}

if [ "$MODE" = "config" ]; then
  backup_config_and_secrets
  exit 0
fi

# Database backup with retry (up to 2 attempts)
RUN_ID="bk_${TIER}_${TS}"
FILENAME="hypebite-${TIER}-${TS}.pgdump.enc"
FILEPATH="${DB_DIR}/${FILENAME}"

# Retention expiry calculation
case "$TIER" in
  6h)      EXP_SQL="now() + (SELECT keep_6h_hours FROM backup_settings WHERE id='default') * interval '1 hour'" ;;
  daily)   EXP_SQL="now() + (SELECT keep_daily_days FROM backup_settings WHERE id='default') * interval '1 day'" ;;
  weekly)  EXP_SQL="now() + (SELECT keep_weekly_weeks FROM backup_settings WHERE id='default') * interval '1 week'" ;;
  monthly) EXP_SQL="now() + (SELECT keep_monthly_months FROM backup_settings WHERE id='default') * interval '1 month'" ;;
  *)       EXP_SQL="now() + interval '14 days'" ;;
esac

T0="$(date +%s%3N)"
sudo -u postgres psql -d "$DB_NAME" -c "INSERT INTO backup_runs (id,tier,filename,encrypted,status,started_at,expires_at) VALUES ('${RUN_ID}','${TIER}','${FILENAME}',true,'running',now(),${EXP_SQL});" >/dev/null

SUCCESS=0
LAST_ERR=""
for ATTEMPT in 1 2; do
  if sudo -u postgres pg_dump -Fc --no-owner --no-acl -d "$DB_NAME" \
    | openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -salt -pass "file:${KEY_FILE}" -out "$FILEPATH"; then
    chmod 600 "$FILEPATH"
    SHA="$(sha256sum "$FILEPATH" | awk '{print $1}')"
    printf '%s  %s\n' "$SHA" "$FILENAME" > "${FILEPATH}.sha256"
    chmod 600 "${FILEPATH}.sha256"
    # Automatic integrity verification: verify SHA-256, full AES-256 decrypt (padding check), and pg_restore TOC (zero plaintext on disk)
    # Drain remaining bytes after pg_restore --list reads the custom-format header to avoid SIGPIPE under pipefail.
    if (cd "$DB_DIR" && sha256sum -c "${FILENAME}.sha256" >/dev/null 2>&1) \
      && openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 -pass "file:${KEY_FILE}" -in "$FILEPATH" \
         | (pg_restore --list >/dev/null 2>&1; rc=$?; cat >/dev/null; exit $rc); then
      SIZE="$(stat -c%s "$FILEPATH")"
      T1="$(date +%s%3N)"; DUR=$((T1 - T0))
      OFF_ST="$(run_offsite "$FILEPATH" "db")"
      sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='verified',size_bytes=${SIZE},sha256='${SHA}',offsite_status='${OFF_ST}',duration_ms=${DUR},verified_at=now(),completed_at=now() WHERE id='${RUN_ID}';" >/dev/null
      echo "[backup] VERIFIED ${FILENAME} (${SIZE} bytes, ${DUR}ms, offsite=${OFF_ST})"
      send_discord_alert "HypeBite Backup Verified (${TIER})" "Backup ${FILENAME} completed and verified (${SIZE} bytes in ${DUR}ms, offsite: ${OFF_ST})." 3066993
      SUCCESS=1
      break
    else
      LAST_ERR="Integrity verification failed on attempt ${ATTEMPT}."
      rm -f "$FILEPATH" "${FILEPATH}.sha256"
    fi
  else
    LAST_ERR="pg_dump/encryption failed on attempt ${ATTEMPT}."
    rm -f "$FILEPATH" "${FILEPATH}.sha256"
  fi
  sleep 2
done

if [ "$SUCCESS" -ne 1 ]; then
  ERR_ESC="$(sql_escape "$LAST_ERR")"
  sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='failed',error_message='${ERR_ESC}',completed_at=now() WHERE id='${RUN_ID}';" >/dev/null
  send_discord_alert "HypeBite Backup FAILED (${TIER})" "Database backup failed: ${LAST_ERR}" 15158332
  exit 1
fi

# Daily/weekly/monthly runs also back up configs & encrypted secrets separately
if [ "$TIER" = "daily" ] || [ "$TIER" = "weekly" ] || [ "$TIER" = "monthly" ] || [ "$MODE" = "manual" ]; then
  backup_config_and_secrets
fi

# Safe retention pruning: ONLY delete expired files when at least 1 newer verified DB backup exists
VERIFIED_CNT="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT count(*) FROM backup_runs WHERE status='verified' AND tier IN ('6h','daily','weekly','monthly','manual');" | tr -d '[:space:]')"
if [ "${VERIFIED_CNT:-0}" -ge 2 ]; then
  EXPIRED_ROWS="$(sudo -u postgres psql -d "$DB_NAME" -tAc "SELECT id || '|' || tier || '|' || filename FROM backup_runs WHERE status='verified' AND expires_at IS NOT NULL AND expires_at < now() AND filename IS NOT NULL;")"
  if [ -n "$EXPIRED_ROWS" ]; then
    while IFS='|' read -r eid etier efile; do
      [ -n "$efile" ] || continue
      case "$etier" in
        config)  tpath="${CFG_DIR}/${efile}" ;;
        secrets) tpath="${SEC_DIR}/${efile}" ;;
        *)       tpath="${DB_DIR}/${efile}" ;;
      esac
      rm -f "$tpath" "${tpath}.sha256"
      sudo -u postgres psql -d "$DB_NAME" -c "UPDATE backup_runs SET status='deleted' WHERE id='${eid}';" >/dev/null
    done <<< "$EXPIRED_ROWS"
  fi
fi
