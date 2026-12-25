# HypeBite Local Pterodactyl Integration Bridge & Production Payment Guide

## 1. Local Unix-Socket Bridge Architecture
- **Code:** `deploy/ptero-bridge/bridge.php` → installed at `/opt/hypebite-ptero-bridge/bridge.php` (outside `/var/www/pterodactyl` so panel upgrades remain safe).
- **Service:** `hypebite-ptero-bridge.service` (`User=www-data`, `Group=hypebite`, `ProtectSystem=strict`, `NoNewPrivileges=true`).
- **Transport:** Restricted Unix domain socket `/run/hypebite-ptero-bridge/bridge.sock` (`srw-rw---- 1 www-data hypebite`). **Zero public TCP ports.**
- **Authentication:** Two-layer local auth:
  1. OS Unix directory/socket ACL (`0750` dir / `0660` socket owned by `www-data:hypebite`).
  2. Timing-safe shared token (`hash_equals`) stored at `/etc/hypebite-ptero-bridge/bridge.token` (`0640 root:hypebite`).
- **No arbitrary code execution:** Fixed `switch ($action)` allowlist; arbitrary SQL, shell commands, and eval are rejected.

### Supported Bridge Operations
- `ping` — health, Laravel/PHP versions, aggregate counts
- `locations.list`, `nodes.list`, `nests.list`, `eggs.get`, `allocations.list`
- `users.findOrCreate` — native `UserCreationService`
- `servers.find`, `servers.list`, `servers.create` — native `ServerCreationService` (idempotent on `external_id`)
- `servers.suspend`, `servers.unsuspend` — native `SuspensionService`
- `servers.updateBuild` — native `BuildModificationService`
- `servers.reinstall` — native `ReinstallServerService`
- `servers.power`, `servers.command`, `servers.resources` — native Wings repositories

### Operations Intentionally Outside the Local Bridge
The following runtime operations require user-scoped Pterodactyl Client API tokens or Wings short-lived JWTs and are **not** executed via the local bridge:
- Interactive browser WebSocket console streaming (`wss://...` tokens)
- Pre-signed backup download URLs and backup creation/restoration
- Database CRUD and Subuser invitation/removal

Configure `PTERODACTYL_CLIENT_KEY` only if you want those browser-initiated features enabled alongside the local bridge.

## 2. Databases & Isolation
- **HypeBite Billing:** PostgreSQL (`hypebite_billing`) — sessions, profiles, catalog, quotes, invoices, payments, refunds, webhooks, provisioning queue, infrastructure cache.
- **Pterodactyl Panel:** MariaDB (`panel`) — accessed exclusively through Pterodactyl's Laravel models and services inside the bridge.

## 3. Cashfree Production Activation Checklist
Production mode stays gated OFF until every item below is complete:
1. Generate **fresh** Cashfree **Production** `Client ID` and `Client Secret` in the Cashfree Dashboard.
2. Confirm merchant **website/domain approval** for `https://billing.hypebite.host`.
3. Register webhook `https://billing.hypebite.host/api/webhooks/cashfree` (Payment + Refund events).
4. Set in `/opt/hypebite-billing/.env` (mode `600`, owner `hypebite:hypebite`):
   ```env
   CASHFREE_ENV=production
   CASHFREE_CLIENT_ID=<FRESH_PROD_CLIENT_ID>
   CASHFREE_CLIENT_SECRET=<FRESH_PROD_CLIENT_SECRET>
   CASHFREE_API_VERSION=2025-01-01
   CASHFREE_LIVE_ENABLED=true
   ```
5. Sandbox and production orders are strictly isolated by `environment`. Sandbox payments can **never** create real `provisioning_jobs`.
6. Enable `PROVISIONING_ENABLED=true` only after configuring verified plan mappings under `/owner` → **Infrastructure** and verifying one test order on a designated test node/account.
