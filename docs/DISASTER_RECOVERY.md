# HypeBite Billing — Disaster Recovery & Backup Guide

## Backup Coverage & Important Separation

### Covered Automatically on the Billing VPS
- **PostgreSQL (`hypebite`)** every 6 hours (`00:00, 06:00, 12:00, 18:00 UTC`):
  - Customer accounts, roles, onboarding status, Discord profiles
  - Invoices, line items, billing snapshots, quotes
  - Payments, payment orders, webhook events, refunds, disputes
  - Wallet balances and immutable `wallet_transactions` ledger
  - Referral codes, attributions, commissions, SLA claims
  - Hosting services metadata, catalog, deployment mappings, lifecycle policies
  - Knowledge Base articles, categories, versions, support tickets, announcements
- **Application Configuration** (daily, weekly, monthly, and manual):
  - Nginx vhosts (`/etc/nginx/sites-available/billing.hypebite.host`, `pterodactyl.conf`)
  - Systemd service units (`hypebite-billing-auth`, `hypebite-billing-worker`, `hypebite-ptero-bridge`, `pteroq`)
  - Cron definitions (`/etc/cron.d/`)
  - Pterodactyl local bridge code (`/opt/hypebite-billing/deploy/`)
- **Secrets Archive** (stored **separately**, root-only `0600`, **never** downloadable from the Admin Panel):
  - `/opt/hypebite-billing/.env`
  - `/opt/hypebite-billing/deploy/ptero-bridge/bridge.token`

### NOT Covered by Billing Backups
> **Important:** Customer game-server files (Minecraft worlds, plugins, bot source code, container volumes) live on **Pterodactyl Wings nodes** and are **NOT** included in billing PostgreSQL backups. Configure separate node/Wings volume backups (or Pterodactyl panel S3/local backup limits) for customer server data.

## Encryption & Retention
- **Cipher**: OpenSSL `AES-256-CBC` with `PBKDF2` (`100,000` iterations, `SHA-256`), salted.
- **Key location**: `/etc/hypebite/backup.key` (`0400 root:root`). Store an offline copy in a password manager. Without this key, encrypted backups **cannot** be restored.
- **Integrity**: Every archive has a companion `.sha256` file verified automatically after creation via `sha256sum -c` and stream decrypt + `pg_restore --list` / `tar -tzf` (zero plaintext written to disk).
- **Default Retention** (configurable in `/admin/backups`):
  - `6h` backups: `48 hours`
  - `daily` backups: `14 days`
  - `weekly` backups: `8 weeks`
  - `monthly` backups: `12 months`
- **Pruning Safety**: Expired backups are never removed unless at least 2 verified database backups exist.

## Environment Variable Placeholders (`/opt/hypebite-billing/.env`)
```env
# Optional private Discord webhook for backup/DR/low-disk alerts
BACKUP_DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/<ID>/<TOKEN>
```

## Enabling Off-site Backups (`rclone`)
1. Run `rclone config` as `root` and configure an encrypted remote (e.g., Cloudflare R2, Backblaze B2, or S3).
2. Open **Admin → Backups**, set `offsite_remote` (for example `r2:hypebite-backups`), and enable **Off-site upload**.
3. Trigger **Run Manual Backup** and confirm `offsite_status` reports `uploaded`.

## Rebuilding on a Replacement VPS
1. Provision Ubuntu 24.04 with PostgreSQL 16, Node.js 22+, Nginx, and Certbot/Cloudflare Origin cert.
2. Create the `hypebite` PostgreSQL role (non-superuser) and empty `hypebite` database.
3. Copy `/etc/hypebite/backup.key`, latest `hypebite-*.pgdump.enc`, `hypebite-config-*.tar.gz.enc`, and `hypebite-secrets-*.tar.gz.enc` to the new host.
4. Verify checksums:
   ```bash
   sha256sum -c hypebite-*.pgdump.enc.sha256
   ```
5. Decrypt and restore PostgreSQL (without touching any other DB):
   ```bash
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -md sha256 \
     -pass file:/etc/hypebite/backup.key -in hypebite-<tier>-<ts>.pgdump.enc \
     | sudo -u postgres pg_restore --no-owner --no-acl --exit-on-error -d hypebite
   ```
6. Verify row counts and wallet-ledger invariant:
   ```bash
   sudo -u postgres psql -d hypebite -c "SELECT count(*) FROM schema_migrations;"
   sudo -u postgres psql -d hypebite -c "SELECT count(*) FROM user_wallets w WHERE w.balance_paise <> COALESCE((SELECT sum(t.amount_paise) FROM wallet_transactions t WHERE t.user_id = w.user_id), 0);"
   ```
7. Restore configs and secrets archive into `/opt/hypebite-billing`, `/etc/nginx`, `/etc/systemd/system`, and `/etc/cron.d`, keeping `.env` at `0600 hypebite:hypebite`.
8. Clone/deploy the app build (`dist` and `dist-server`), reinstall `node_modules` (`npm ci --omit=dev`), and run `systemctl daemon-reload && systemctl enable --now hypebite-billing-auth hypebite-billing-worker nginx`.
9. Point DNS to the new VPS and verify `GET https://billing.hypebite.host/api/health` returns `{"ok":true}`.

## Automated Weekly DR Verification
- Cron executes `/usr/local/bin/hypebite-dr-test.sh` every Sunday at `04:30 UTC` (and owners can queue an on-demand test from `/admin/backups`).
- Restores into an isolated temporary DB (`hypebite_dr_test_<ts>`), verifies migrations, table counts, wallet balance vs. ledger sum, FK orphan checks, and config archive decryption, records measured restore time, updates estimated RTO, and always drops the temporary DB on exit.
