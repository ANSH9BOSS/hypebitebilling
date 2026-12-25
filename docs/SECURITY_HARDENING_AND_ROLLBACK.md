# HypeBite Security Hardening, Observability & Rollback Runbook

## 1. Secret Rotation Checklist (Do NOT commit real values)
No secrets were found in frontend `dist/` bundles or source files (`0` hits). Because credentials were shared earlier in chat history during initial setup, rotate these items at your convenience:
- **Discord Bot Token** (`DISCORD_BOT_TOKEN`) — Discord Developer Portal → Bot → Reset Token
- **Discord OAuth Client Secret** (`DISCORD_CLIENT_SECRET`) — Discord Developer Portal → OAuth2 → Reset Secret
- **Pterodactyl Application API Key** (`PTERODACTYL_APP_KEY`) — Panel → Admin → API Credentials (note: local Unix-socket bridge avoids needing long-lived keys for core operations)
- **GitHub Personal Access Token** — GitHub → Settings → Developer settings → Tokens (fine-grained repo-only recommended)

## 2. Password Hashing Migration (Argon2id)
- New passwords and password resets use **Argon2id** (`m=19456 KiB`, `t=2`, `p=1`, automatic unique salt).
- Legacy Better Auth `scrypt` hashes remain 100% readable; after a successful sign-in, hashes are transparently rehashed to Argon2id in place without forcing password resets or breaking Discord OAuth accounts.

## 3. RBAC Roles & Protection
- `user.role` remains strictly `customer` | `owner` for full backward compatibility.
- Granular roles (`owner`, `administrator`, `manager`, `support_agent`, `billing_manager`, `infrastructure_manager`, `read_only_auditor`, `customer`) and 18 permissions are managed at `/admin/rbac`.
- Existing Owners are auto-linked to `role_owner` and protected against removal/restriction.
- Revoking a role immediately invalidates that user's active sessions.

## 4. Rollback Procedures
### Billing VPS (`billing.hypebite.host`)
- **Automated release deploy**: `./scripts/release-deploy.sh /tmp/release.tar.gz <git-sha>`
  - Runs smoke test against `http://127.0.0.1:3080/api/health`.
  - Automatically rolls back to the previous healthy release if health fails (loop-guarded by `/tmp/hypebite-rollback-active`).
- **Manual rollback**: `./scripts/release-rollback.sh [release-version]`
- **Database safety**: Destructive migrations are never auto-reversed; financial records are never overwritten.

### Main Marketing Website (`www.hypebite.host`, Vercel)
- Instant rollback via Vercel Dashboard → Deployments → select previous healthy production deploy → **Promote to Production** (or `vercel rollback`).

## 5. Log Rotation (`/etc/logrotate.d/hypebite-billing`)
Journald structured JSON logs from Pino are automatically rotated by systemd-journald (`MaxRetentionSec=14day`, `SystemMaxUse=500M`).
