# HypeBite Hosting — Storefront, Configurator, Checkout & Invoice Frontend

React + TypeScript + Vite + Tailwind CSS v4 frontend built around the obsidian/graphite/brushed-silver HypeBite visual system and orbital-ring motif, reusing the existing `@renderloop` **Split Field** auth component.

## Switching Between Preview Mode and Production Backend (`VITE_API_MODE`)

By default, the app runs against an isolated browser preview adapter (`src/api/preview-adapter.ts`) backed by `localStorage` so every route, quote state, invoice receipt, and auth step can be reviewed without a live backend.

To connect the production HypeBite Billing backend (Antigravity handoff), configure `.env`:

```env
VITE_API_MODE="api"
VITE_API_BASE_URL=""
```

- When `VITE_API_MODE="api"`, `src/api/index.ts` exports `httpAdapter` (`src/api/http-adapter.ts`).
- `httpAdapter` sends `credentials: "include"` on every request and contains zero secrets, zero hardcoded prices, and zero fake auth or invoice fallbacks.
- `PreviewControls` is completely hidden when `VITE_API_MODE="api"`.

## Official Catalog & Pricing Engine

- `src/catalog/types.ts` — Domain types with stable product+tier-qualified IDs (e.g. `mc-budget-pluto`, `mc-lab-premium-quasar`, `bot-starter`, `game-terraria-slime`).
- `src/catalog/pricing.ts` — Integer-paise INR formatting (`en-IN`, omits `.00`, keeps `.50`), recurring multipliers (`weekly = 0.25×`, `monthly = 1×`, `yearly = 12×` with no discount), and Hourly Lab formula (`RAM × tierRatePerGbPaise × hours`).
- `src/catalog/data.ts` — Complete catalog (170 entries + custom VDS):
  - **36** recurring Minecraft plans (`Budget` ₹35/GB, `Standard` ₹60/GB, `Premium` ₹70/GB × 12 planetary sizes)
  - **36** Hourly Lab tier/preset combinations (`Budget` ₹1/GB/hr, `Standard` ₹2/GB/hr, `Premium` ₹3/GB/hr) + custom 1–128 GB & 1–24 hrs
  - **4** Discord Bot plans (`Starter`, `Coder`, `Developer`, `High`)
  - **3** VPS inquiry platforms (`Intel`, `AMD`, `AMD Ryzen` — Discord inquiry only, never generates checkout invoices)
  - **91** Game Server plans across **15** titles (`/games/:slug`) preserving Popular flags and absent database fields

## Backend API Contract (Antigravity Integration)

All monetary amounts are integer paise (`100 paise = ₹1`, `currency: "INR"`).

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/storefront/catalog` | Returns `CatalogBundle` matching `src/api/types.ts`. |
| `POST` | `/api/storefront/quotes` | Accepts `QuoteRequest` (`selection`, `location`, optional `expectedTotalPaise`). Returns authoritative `QuoteResponse` including `quoteId`, `quoteVersion`, `subtotalPaise`, optional `taxesPaise`/`feesPaise`/`discountPaise`, `totalPaise`, `priceChanged`, `previousTotalPaise`, `unavailable`, `availableLocations`. |
| `POST` | `/api/storefront/invoices` | Requires `Idempotency-Key` header (also sent in body as `idempotencyKey`). Accepts `CreateInvoiceRequest`. Returns `CreateInvoiceResponse` (`invoice` with `status: "awaiting_payment"` and optional `reusedFromIdempotency: true`). |
| `GET` | `/api/storefront/invoices` | Returns `InvoiceRecord[]` belonging to the authenticated customer. |
| `GET` | `/api/storefront/invoices/:id` | Returns a single `InvoiceRecord` (`404` when absent or unauthorized). |
| `GET` | `/api/auth/session` | Returns current `AuthUser` or `null`. |
| `POST` | `/api/auth/login` | Accepts `{ email, password }`; returns `AuthStepResponse` with `nextStep` (`verify_email` \| `verify_mfa` \| `link_discord` \| `signed_in`). |
| `POST` | `/api/auth/register` | Accepts `{ name, email, password }`; returns `AuthStepResponse`. |
| `POST` | `/api/auth/verify-email` | Accepts `{ code }`; returns `AuthStepResponse`. |
| `POST` | `/api/auth/mfa/verify` | Accepts `{ code }` for staff MFA; returns `AuthStepResponse`. |
| `POST` | `/api/auth/discord/link` | Completes mandatory Discord linking; returns `AuthStepResponse`. |
| `POST` | `/api/auth/logout` | Clears session cookie (`204 No Content`). |

### Invoice Issued Notification Queue

After `POST /api/storefront/invoices` atomically persists a **new** invoice (not when returning an existing invoice matched by `Idempotency-Key`), the backend should enqueue:

1. **Invoice Issued email** to `invoice.customerEmail`.
2. **Invoice Issued Discord DM** to the user’s linked Discord account (`user.discord.id`), gracefully falling back if the user disabled server DMs.

Populate `invoice.notifications` (`NotificationDelivery[]`) so the receipt page (`/checkout`) and reopenable invoice detail page (`/invoices/:id`) reflect actual delivery status.

### Preview vs. Future Provisioning

This milestone ends at invoice creation with status **"Awaiting payment"**. Full payment confirmation and the **"Server online"** animation are reserved for the future confirmed provisioning milestone.
