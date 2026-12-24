# HypeBite Billing — API Contract & Security Mapping

Canonical origin: **`https://billing.hypebite.host`**  
All browser requests use relative `/api/...` URLs proxied via nginx to `127.0.0.1:3080`. PostgreSQL listens strictly on `127.0.0.1:5432` / `[::1]:5432`.

## Public & Catalog

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Minimal response: `{ "ok": true }` (503 when DB unreachable). Detailed diagnostics are never exposed. |
| `GET` | `/api/catalog` | Public | Official products, plans, supported cycles/options, and display prices in integer paise. Alias: `/api/storefront/catalog`. |
| `GET` | `/api/catalog/plans/:planId` | Public | Single plan with supported billing options (`checkoutEnabled: false` / `inquiryOnly: true` for VPS/VDS). |

## Authentication & Account Security

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/auth/sign-up/email` | Public | Always creates `role: "customer"`. Queues verification email. |
| `POST` | `/api/auth/sign-in/email` | Public | Issues `HttpOnly; Secure; SameSite=Lax` cookie or returns `{ twoFactorRedirect: true }`. |
| `POST` | `/api/auth/sign-out` | Session | Revokes current session & clears cookie. |
| `GET` | `/api/auth/verify-email` | Public | Single-use verification link token. |
| `POST` | `/api/auth/send-verification-email` | Public | Resends verification email (rate-limited). |
| `POST` | `/api/auth/request-password-reset` | Public | Identical response for known and unknown emails. |
| `POST` | `/api/auth/reset-password` | Public | Single-use expiring token (30m); revokes all existing sessions. |
| `POST` | `/api/auth/two-factor/verify-totp` | MFA Pending | Verifies 6-digit TOTP; account lockout after 10 failures. |
| `GET` | `/api/auth/discord/start` | Public/Session | Modes: `login`, `link`, `replace` (requires recent auth), `join_guild`. Requests `identify email guilds.join` with PKCE S256 + single-use DB `state`. |
| `GET` | `/api/auth/callback/discord` | OAuth State | Registered Discord Developer Portal redirect URI (`https://billing.hypebite.host/api/auth/callback/discord`). |
| `GET` | `/api/me` | Session | Signed-in account + server-derived `onboardingComplete` & `onboardingBlockers`. Legacy alias: `/api/auth/me`. |
| `GET` | `/api/me/sessions` | Session | Lists active sessions for current user only. |
| `DELETE` | `/api/me/sessions/:sessionId` | Session | Revokes owned session (`404` if owned by another user). Legacy alias: `POST /api/account/sessions/:id/revoke`. |
| `POST` | `/api/account/sessions/revoke-others` | Session | Revokes all active sessions except the current device. |
| `GET` | `/api/me/discord` | Session | Linked Discord profile, welcome DM status, and guild membership status (`joined`, `already_member`, `pending_screening`, `missing_scope`, `banned`, `failed`, `not_configured`). |
| `GET` | `/api/account/security` | Session | Account Security overview: user flags (`emailVerified`, `twoFactorEnabled`, `hasPassword`, `isStaff`), `recentAuth`, Discord link & guild status, active sessions (`deviceLabel`, `maskedIp`, `authMethodLabel`, `isCurrent`), recent notification delivery status, and latest formatted security events. |
| `GET` | `/api/account/security/history` | Session | Paginated (`page`, `limit` max `50`) sanitized security history scoped to the current user (no raw IPs, tokens, or internal IDs). |
| `POST` | `/api/account/reauth` | Session | Verifies current password and refreshes `session.recentAuthAt` for sensitive actions. |
| `POST` | `/api/account/password/change` | Session | Rate-limited (`pgRateLimit`). Requires current password + new password (8–128 chars). Calls Better Auth `changePassword` with `revokeOtherSessions: true`, refreshes `recentAuthAt`, logs `auth.password_changed`, and queues security alert (Discord DM + verified email). |
| `POST` | `/api/account/password/set` | Session + Verified Email | Discord-only accounts only (`409 PASSWORD_ALREADY_SET` if credential exists, `403 EMAIL_NOT_VERIFIED` if email unverified). Adds initial password and logs `auth.password_set`. |
| `POST` | `/api/account/email/change-request` | Session + Recent Auth | Rate-limited (`pgRateLimit`). Sends single-use confirmation link to the new email via Better Auth `changeEmail`; current email stays active until verified. Previous verified email is notified when the change completes. |
| `POST` | `/api/account/mfa/enroll` | Session | Password-confirmed TOTP setup. Returns `qrDataUrl`, `manualSecret`, and one-time `backupCodes`. Not marked active until `/mfa/confirm` succeeds. |
| `POST` | `/api/account/mfa/confirm` | Session | Verifies first 6-digit TOTP code, sets `session.mfaVerified = true`, refreshes `recentAuthAt`, and logs `auth.mfa_enrolled`. |
| `POST` | `/api/account/mfa/cancel-enroll` | Session | Discards an abandoned unverified `twoFactor` setup row. |
| `POST` | `/api/account/mfa/disable` | Customer + Recent Auth | Blocked for staff (`403 STAFF_MFA_REQUIRED`). Requires password + valid 6-digit TOTP. Logs `auth.mfa_disabled` and sends email alert. |
| `POST` | `/api/account/mfa/recovery-codes/regenerate` | Session + Recent Auth | Rate-limited (`pgRateLimit`). Requires password + valid 6-digit TOTP. Invalidates previous codes, returns new single-use codes **once** (never logged/emailed/DM'd), logs `auth.mfa_recovery_regenerated`. |
| `POST` | `/api/account/welcome-dm/retry` | Session | Re-queues the Discord welcome DM via the outbox worker (rate-limited, deduplicated). |

### Lost Authenticator & Recovery Codes Process

There is **no** self-service or support shortcut that bypasses MFA or grants staff access.

1. **Customers with recovery codes:** Use a single-use recovery code during sign-in, then open `/account/security` to re-verify, regenerate codes, or re-enroll an authenticator device.
2. **Customers who lost both authenticator and recovery codes:** Open a support ticket from the verified account email (or the linked Discord account) with recent invoice/order details. Only an **owner** with direct VPS/database access may reset the user's `twoFactor` row after out-of-band identity verification, revoking all existing sessions and logging the reset.
3. **Staff accounts (`support`, `admin`, `owner`):** Staff MFA is mandatory and cannot be disabled via the API. Recovery requires out-of-band owner verification and server-side re-enrollment with immediate session revocation.

## Profile & Preferences

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/me/profile` | Session | Personal & billing fields + completion percentage and missing billing fields. Legacy alias: `GET /api/account/profile`. |
| `PATCH` | `/api/me/profile` | Session | Strict whitelist (`firstName`, `lastName`, `phoneCountryCode`, `phoneNumber`, `companyName`, `taxId`, `addressLine1`, `addressLine2`, `city`, `stateRegion`, `postalCode`, `country`). Unknown/forbidden fields rejected (`400`). Email changes stay on the dedicated verified flow. Legacy alias: `PUT /api/account/profile`. |
| `GET` | `/api/me/preferences` | Session | Theme (`obsidian`/`porcelain`/`system`), language (`en`), billing contact preference, optional notification flags (`notifyMarketing` defaults `false`). |
| `PATCH` | `/api/me/preferences` | Session | Strict whitelist. Required security, password reset, and billing messages ignore marketing opt-out. |

Avatar upload is **not** exposed in Profile Settings; avatars are synced read-only from Discord or initials fallback.

## Checkout, Invoices & Services

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/checkout/quote` | Public/Session | Strict schema: accepts `{ planId, location, cycle?, tier?, ramGb?, hours? }` only. Persists authoritative integer-paise INR quote in `checkout_quotes` (15-min expiry). Rejects VPS/VDS (`400 INQUIRY_ONLY`). Legacy alias: `POST /api/storefront/quotes`. |
| `POST` | `/api/invoices` | Onboarding Complete | Requires verified email + linked Discord (+ MFA for staff). Strict schema: `{ quoteId, idempotencyKey? }` + `Idempotency-Key` header. Locks quote row (`FOR UPDATE`), checks ownership, expiry (`410`), and live catalog price (`409 QUOTE_CHANGED`). Atomically inserts **one** unpaid invoice (`status: "awaiting_payment"`, immutable `billing_snapshot_json`) and outbox notifications (`billing.invoice_created` email + Discord DM). No browser endpoint exists to mark an invoice paid or a server online. Legacy alias: `POST /api/storefront/invoices`. |
| `GET` | `/api/invoices` | Session | Paginated (`page`, `limit` max `50`) invoices scoped to `req.authCtx.user.id`. Legacy alias: `GET /api/storefront/invoices`. |
| `GET` | `/api/invoices/:invoiceId` | Session | Single invoice (UUID or `HB-XXXX`) scoped to owner (`404` otherwise). Legacy alias: `GET /api/storefront/invoices/:id`. |
| `GET` | `/api/services` | Session | Paginated service records scoped to current user (supports `?status=`). Returns `renewal_at`, `panel_url`, `specs_json`, `billing_cycle`. |
| `GET` | `/api/services/:serviceId` | Session | Single service scoped to owner (`404` otherwise). |
| `GET` | `/api/dashboard/overview` | Session | Real DB counts (`services`, `pendingQuotes`, `openTickets`, `unpaidInvoices`), `financials` (`unpaidTotalPaise`, `overdueCount`, `INR`), conditional `actionItems`, recent services/invoices/tickets, and published announcements. |
| `GET` | `/api/quotes` | Session | Paginated quotes combining customer-issued `customer_quotes` and active `checkout_quotes` estimates (`?status=pending|estimate|ready_for_review|accepted|expired`). |
| `GET` | `/api/quotes/:quoteId` | Session | Single quote or estimate scoped to current user (`404` otherwise). |
| `POST` | `/api/quotes/:quoteId/accept` | Onboarding Complete | Atomically locks a `ready_for_review` staff quote (`FOR UPDATE`), checks expiry (`410`), creates one unpaid invoice with snapshotted billing profile, marks quote `accepted`, and queues `billing.invoice_created` email + Discord DM. |
| `GET` | `/api/tickets` | Session | Paginated support tickets scoped to current user (`?status=open_all|open|awaiting_customer|awaiting_staff|closed`). |
| `POST` | `/api/tickets` | Onboarding Complete | Rate-limited ticket creation. Verifies optional `linkedServiceId`/`linkedInvoiceId` ownership and queues confirmation email + Discord DM. |
| `GET` | `/api/tickets/:ticketId` | Session | Ticket detail & messages scoped to owner (`is_internal_note = true` strictly excluded). |
| `POST` | `/api/tickets/:ticketId/replies` | Session | Rate-limited customer reply; updates status to `awaiting_staff` (reopens closed tickets). |
| `POST` | `/api/tickets/:ticketId/close` | Session | Closes an owned ticket. |
| `GET` | `/api/announcements` | Public | Paginated **published** announcements only. |
| `GET` | `/api/announcements/:slugOrId` | Public | Single published announcement (`404` for drafts). |
| `GET` | `/api/staff/invoices` | Staff + MFA | Separately authorized (`support`, `admin`, `owner`) and audit-logged paginated invoice list. |
| `GET/POST` | `/api/staff/quotes` | Staff + MFA | List and issue custom INR quotes (`draft` or `ready_for_review`). |
| `GET/POST` | `/api/staff/tickets`, `/:id`, `/:id/replies` | Staff + MFA | Staff ticket queue (includes `is_internal_note`), replies with customer email + Discord DM alert, and internal staff-only notes. |
| `GET/POST/PATCH` | `/api/staff/announcements`, `/:id` | Staff + MFA | Create, edit, publish, and unpublish announcements. |

## Cashfree Payments PG (API Version `2025-01-01`)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/payments/config` | Public | Safe public status only: `{ enabled, provider: "cashfree", mode: "sandbox" \| "production" }`. |
| `POST` | `/api/invoices/:invoiceId/payments/cashfree` | Onboarding Complete | Verifies ownership and payable status (`awaiting_payment`). Reads amount/currency from stored invoice (integer paise internally). Reuses active payable order or creates a Cashfree order using `x-idempotency-key`. Returns `{ orderId, cfOrderId, paymentSessionId, environment, amountPaise, currency }`. |
| `POST` | `/api/invoices/:invoiceId/payments/reconcile` | Session | Server-side Cashfree status check (`GET /pg/orders/:orderId/payments`) to reconcile delayed webhooks. Never trusts return URL query parameters. |
| `POST` | `/api/webhooks/cashfree` | HMAC Signature | Raw-body endpoint mounted before `express.json()`, exempt from CSRF Origin checks. Verifies `base64(HMAC-SHA256(x-webhook-timestamp + rawBody, CASHFREE_CLIENT_SECRET))` via `timingSafeEqual`. Deduplicates in `webhook_events` and by `provider_payment_id`. Atomically transitions invoice to `paid` and queues one `billing.invoice_paid` email + Discord DM. Flags distinct duplicate successful payments for review without sending a second receipt. |

- **Webhook URL:** `https://billing.hypebite.host/api/webhooks/cashfree`
- **Return URL:** `https://billing.hypebite.host/invoices/{invoiceId}?payment_return=1&order_id={order_id}`
- **Safety Latch:** `CASHFREE_ENV=sandbox` by default. Production requires both `CASHFREE_ENV=production` and `CASHFREE_LIVE_ENABLED=true`.
- **Provisioning:** Server provisioning runs only when `PROVISIONING_ENABLED=true`.

## Two-Role Model & Owner Console (`/api/owner/*`)

Application roles are strictly **`customer`** and **`owner`**. Legacy role strings (`support`, `admin`, `staff`) never auto-promote to `owner`. Every `/api/owner/*` route requires verified email, linked Discord, **Owner role**, and **MFA verification** (`403 OWNER_REQUIRED` otherwise). Destructive actions require recent reauthentication and protect the last active Owner (`409 LAST_OWNER_PROTECTED`).

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/storefront/content` | Public | Published hero/banner storefront version (or `null` for built-in default). |
| `GET` | `/api/storefront/availability` | Public | Paused sales rules (location/product/plan). |
| `POST` | `/api/coupons/validate` | Public/Session | Validates coupon against authoritative server pricing without consuming. |
| `POST` | `/api/services/:serviceId/renewal` | Session | Updates customer renewal preference (`manual` vs `autopay`; auto-debit gated by `CASHFREE_AUTODEBIT_ENABLED`). |
| `GET/POST` | `/api/services/claims` | Onboarding Complete | Submit existing Pterodactyl server claim (verified-email check; never collects passwords; duplicate claims blocked `409`). |
| `GET/POST` | `/api/owner/storefront`, `/draft`, `/:id/publish`, `/:id/rollback` | Owner + MFA | Versioned storefront CMS with publish & rollback. |
| `GET/POST` | `/api/owner/catalog`, `/catalog/plans` | Owner + MFA | Dynamic plans (price changes require explicit `renewalPricingPolicy`). |
| `GET/PUT` | `/api/owner/availability` | Owner + MFA | Pause/enable new sales per location, product, or plan without touching live services. |
| `GET` | `/api/owner/activity` | Owner + MFA | Paginated, filtered, redacted audit logs with `actor_user_id`, `target_id`, `reason`. |
| `GET/POST/PATCH` | `/api/owner/accounts`, `/invite`, `/:id/revoke-sessions`, `/:id/suspend`, `/:id/restore`, `/:id/role` | Owner + MFA | Invitations (email-only setup link), session revocation, suspension, last-owner-protected role edits. |
| `GET` | `/api/owner/payments` | Owner + MFA | Cashfree mode, safety latches, orders, payments, webhooks, flagged double-payments. |
| `GET/POST` | `/api/owner/integrations`, `/test-email`, `/test-discord` | Owner + MFA | Masked credential status, exact VPS env var names, queue metrics, rate-limited test sends. |
| `GET/PUT/POST` | `/api/owner/provisioning`, `/pterodactyl/inventory`, `/mappings`, `/grants`, `/jobs/:id/retry`, `/services/:id/{suspend,restore}`, `/claims/:id/review` | Owner + MFA | Live Pterodactyl egg/node validation, complimentary grants (no fake paid invoice), claim review, suspend/restore. |
| `GET/POST/PATCH` | `/api/owner/coupons`, `/:id` | Owner + MFA | Fixed INR & percentage coupons with atomic reservations and limits. |

## Security Controls

- **Deny by default & server authority:** Roles, user IDs, prices, currency (`INR`), `awaiting_payment` status, and timestamps are always derived server-side.
- **CSRF protection:** Cookie-authenticated mutations require trusted `Origin` / `Referer` matching `CORS_ALLOWED_ORIGINS` (plus `Sec-Fetch-Site` check in production).
- **Distributed rate limiting:** PostgreSQL `api_rate_limits` table safe across multiple Node workers (`api_global`, `checkout_quote`, `invoice_create`, `profile_patch`, `discord_callback`, plus Better Auth DB rate limits on auth routes).
- **Headers & Caching:** `X-Request-Id` on all responses; `Cache-Control: no-store, private` on auth/personalized API responses and `index.html`; HSTS, CSP (compatible with storefront + WebGL shaders + fonts), `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`.
- **Static blocking:** Express & nginx block `.env`, `.git`, `server/`, `scripts/`, `dist-server/`, `node_modules/`, `backups/`, `Dockerfile`, `docker-compose.yml`.
- **Audit logging & redaction:** `security_audit_logs` records `request_id`, `user_id`, `event_type`, `ip_address`, and redacted metadata. Log helper strips passwords, tokens, API keys, cookies, Authorization headers, and reset-link tokens.

## Server Management & Lifecycle (`feat/server-management`)

Migration: `server/db/migrations/008_server_management_lifecycle.sql` (separates `billing_status`, `provisioning_status`, `runtime_status`, and `suspension_reason_type`: `none | billing | hourly_expired | abuse | owner_restriction`; adds `service_plan_changes`, `service_migration_requests`, `service_reconciliation_issues`, `maintenance_windows`, `service_activity_logs`).

### Customer Server Management Routes (scoped to session owner; `404` for cross-customer IDs)
- `GET /api/services/:serviceId/overview` — separate status fields, specs, open invoices, live Pterodactyl metrics (gracefully returns `liveUnavailableReason` when unconfigured).
- `POST /api/services/:serviceId/power` — `{ signal: "start" | "stop" | "restart" | "kill" }` (rate-limited; blocked while suspended).
- `GET /api/services/:serviceId/console/ws` — issues short-lived scoped WebSocket ticket after ownership check.
- `POST /api/services/:serviceId/console/command` — `{ command }` (rate-limited).
- `GET /api/services/:serviceId/backups`, `POST /api/services/:serviceId/backups`, `POST /api/services/:serviceId/backups/:backupId/restore` (`requireRecentAuth` + `{ confirm: true }`), `GET /api/services/:serviceId/backups/:backupId/download`.
- `GET /api/services/:serviceId/databases`, `POST /api/services/:serviceId/databases`, `DELETE /api/services/:serviceId/databases/:dbId` (`requireRecentAuth`).
- `GET /api/services/:serviceId/network`, `POST /api/services/:serviceId/network`.
- `GET /api/services/:serviceId/subusers`, `POST /api/services/:serviceId/subusers`, `DELETE /api/services/:serviceId/subusers/:subuserId`.
- `PATCH /api/services/:serviceId/settings` (`{ name?, startupKey?, startupValue? }`), `POST /api/services/:serviceId/reinstall` (`requireRecentAuth` + `{ confirm: true }`).
- `POST /api/services/:serviceId/plan-change` — server-authoritative integer-paise proration for upgrades (applied only after verified payment) and next-cycle scheduling for downgrades; idempotent via `idempotencyKey`.
- `POST /api/services/:serviceId/cancel` (`requireRecentAuth`) — schedules end-of-term cancellation and disables auto-renew.
- `POST /api/services/:serviceId/migrations` — submits location transfer request (`Delhi | Mumbai | Noida`).
- `GET /api/services/:serviceId/billing`, `GET /api/services/:serviceId/activity` (paginated).

### Owner Server Management Routes (`requireOnboardingComplete` + `requireOwner`)
- `GET /api/owner/servers?q=` — search all services.
- `POST /api/owner/servers/:id/suspend` (`requireRecentAuth`) — `{ reasonType: "billing" | "abuse" | "owner_restriction", reason }`. Payments never auto-reactivate `abuse` or `owner_restriction` suspensions.
- `POST /api/owner/servers/:id/extend` — `{ days, reason }`.
- `GET /api/owner/reconciliation` — non-destructive discrepancies detected by `server/jobs/server-sync-worker.ts`.
- `GET /api/owner/migrations`, `POST /api/owner/migrations/:id/review` (`approved | completed | rejected`).
- `GET /api/owner/maintenance`, `POST /api/owner/maintenance`.

### Frontend Routes
- `/dashboard/services`, `/dashboard/services/:id`, `/dashboard/services/:id/console`, `/dashboard/services/:id/backups`, `/dashboard/services/:id/databases`, `/dashboard/services/:id/network`, `/dashboard/services/:id/subusers`, `/dashboard/services/:id/settings`, `/dashboard/services/:id/billing`, `/dashboard/services/:id/activity`.
