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
| `GET` | `/api/me/discord` | Session | Linked Discord profile, welcome DM status, and guild membership status (`joined`, `already_member`, `pending_screening`, `missing_scope`, `banned`, `failed`, `not_configured`). |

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
| `GET` | `/api/services` | Session | Paginated service records scoped to current user (returns `{ items: [], page, limit, total: 0 }` when none exist). |
| `GET` | `/api/services/:serviceId` | Session | Single service scoped to owner (`404` otherwise). |
| `GET` | `/api/staff/invoices` | Staff + MFA | Separately authorized (`support`, `admin`, `owner`) and audit-logged paginated invoice list. |

## Security Controls

- **Deny by default & server authority:** Roles, user IDs, prices, currency (`INR`), `awaiting_payment` status, and timestamps are always derived server-side.
- **CSRF protection:** Cookie-authenticated mutations require trusted `Origin` / `Referer` matching `CORS_ALLOWED_ORIGINS` (plus `Sec-Fetch-Site` check in production).
- **Distributed rate limiting:** PostgreSQL `api_rate_limits` table safe across multiple Node workers (`api_global`, `checkout_quote`, `invoice_create`, `profile_patch`, `discord_callback`, plus Better Auth DB rate limits on auth routes).
- **Headers & Caching:** `X-Request-Id` on all responses; `Cache-Control: no-store, private` on auth/personalized API responses and `index.html`; HSTS, CSP (compatible with storefront + WebGL shaders + fonts), `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`.
- **Static blocking:** Express & nginx block `.env`, `.git`, `server/`, `scripts/`, `dist-server/`, `node_modules/`, `backups/`, `Dockerfile`, `docker-compose.yml`.
- **Audit logging & redaction:** `security_audit_logs` records `request_id`, `user_id`, `event_type`, `ip_address`, and redacted metadata. Log helper strips passwords, tokens, API keys, cookies, Authorization headers, and reset-link tokens.
