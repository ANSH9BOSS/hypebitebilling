import crypto from "node:crypto"
import { Router } from "express"
import { z } from "zod"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { requireAuth, requireOnboardingComplete, requireOwner, requireRecentAuth } from "../middleware/auth.ts"

export const launchPublicRouter = Router()
export const betaCustomerRouter = Router()
export const launchAdminRouter = Router()

launchAdminRouter.use(requireOnboardingComplete, requireOwner)

// =========================================================
// PHASE 3: LEGAL CENTER DRAFT TEMPLATES (NO FABRICATED ENTITY DETAILS)
// =========================================================

export const PENDING_BUSINESS_DETAILS = [
  "Legal business name",
  "Business ownership and contracting authority",
  "Registered business address",
  "GST and tax details",
  "Refund eligibility periods",
  "Refund processing timelines",
  "Governing jurisdiction",
  "SLA uptime guarantees",
  "Compensation limits",
  "Data retention periods",
  "Grievance Officer name & Indian postal address (DPDP Act 2023 / Consumer Protection E-Commerce Rules 2020 / IT Rules 2021)",
  "Minimum account age",
] as const

export const LEGAL_DOCUMENTS: Array<{
  slug: string
  title: string
  subtitle: string
  requiresLegalReview: boolean
  sections: Array<{ heading: string; body: string; bullets?: string[] }>
}> = [
  {
    slug: "sla",
    title: "Service Level Agreement (SLA)",
    subtitle: "Draft uptime framework aligned with HypeBite monitoring and wallet compensation.",
    requiresLegalReview: true,
    sections: [
      {
        heading: "Uptime Measurement & Target",
        body: "Monthly uptime is calculated as ((Total Minutes − Verified Unplanned Downtime) ÷ Total Minutes) × 100. Exact contractual uptime commitments remain pending Owner approval.",
      },
      {
        heading: "Compensation Tiers (Draft Pending Approval)",
        body: "HypeBite's compensation module supports configurable service-credit tiers issued to the customer wallet. Automatic payouts remain OFF by default pending Owner approval.",
        bullets: [
          "99.90% and above — 0% credit",
          "99.00% to below 99.90% — 5% credit (draft)",
          "98.00% to below 99.00% — 10% credit (draft)",
          "95.00% to below 98.00% — 20% credit (draft)",
          "Below 95.00% — 30% credit cap (draft)",
        ],
      },
      {
        heading: "Exclusions & Disputes",
        body: "Scheduled maintenance announced in advance, emergency security patching, third-party upstream outages, and customer-caused crashes/OOM/misconfigurations are excluded. Disputes may be raised via Dashboard → Support.",
      },
    ],
  },
  {
    slug: "acceptable-use",
    title: "Acceptable Use Policy (AUP)",
    subtitle: "Draft rules protecting network integrity, customers, and Indian cyber law compliance.",
    requiresLegalReview: true,
    sections: [
      {
        heading: "Prohibited Activities",
        body: "Services hosted on HypeBite may not be used for unlawful, abusive, or harmful operations.",
        bullets: [
          "Illegal content, fraud, phishing, or malware distribution",
          "Unauthorized access attempts, port scanning, or DDoS/network attacks",
          "Unsolicited bulk email (spam) or abusive bot traffic",
          "Unauthorized cryptocurrency mining or sustained abuse of shared CPU",
          "Copyright infringement or intellectual property violations",
        ],
      },
      {
        heading: "Enforcement & Appeals",
        body: "Verified abuse reports may lead to temporary suspension, content takedown, or termination in accordance with applicable law. Customers may appeal through support@hypebite.host.",
      },
    ],
  },
  {
    slug: "cookie-policy",
    title: "Cookie & Session Policy",
    subtitle: "How HypeBite uses strictly necessary cookies and local preferences.",
    requiresLegalReview: true,
    sections: [
      {
        heading: "Strictly Necessary Cookies",
        body: "HypeBite uses secure HTTP-only session cookies solely to authenticate accounts, preserve CSRF/OAuth state, and enforce session expiration. No raw tokens or secrets are stored in local storage.",
      },
      {
        heading: "Preferences & PWA Storage",
        body: "Theme selection (Obsidian / Porcelain / System) and static asset caching via the HypeBite service worker operate locally in your browser. API responses, auth routes, admin pages, and invoices are never cached by the service worker.",
      },
    ],
  },
  {
    slug: "abuse",
    title: "Abuse Reporting & Grievance Channel",
    subtitle: "Report network abuse, phishing, copyright claims, or lawful notices.",
    requiresLegalReview: true,
    sections: [
      {
        heading: "Reporting Contact",
        body: "Send abuse notices, logs, timestamps, and affected identifiers to abuse@hypebite.host.",
      },
      {
        heading: "Indian Statutory Timelines Reference",
        body: "For compliance planning under India's IT (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021, Consumer Protection (E-Commerce) Rules, 2020, and DPDP Act, 2023, the appointed Grievance Officer name and Indian address must be confirmed by the Owner prior to public launch.",
        bullets: [
          "IT Intermediary Rules, 2021: 24-hour acknowledgment; 15-day disposal timeline for qualifying content notices",
          "Consumer Protection (E-Commerce) Rules, 2020: 48-hour acknowledgment; 1-month redressal timeline",
          "DPDP Act, 2023: Published grievance contact for access, correction, erasure, and privacy complaints",
        ],
      },
    ],
  },
  {
    slug: "cancellation-policy",
    title: "Cancellation & Auto-Renewal Policy",
    subtitle: "Draft rules for cancelling recurring services, wallet renewals, and hourly labs.",
    requiresLegalReview: true,
    sections: [
      {
        heading: "Customer-Controlled Renewals",
        body: "Automatic wallet deductions require explicit opt-in consent per service and are never enabled by default. Customers can cancel auto-renewal or request end-of-cycle cancellation directly from Services.",
      },
      {
        heading: "Hourly Testing Lab & Data Retention",
        body: "Hourly servers suspend automatically when the paid timer expires. Permanent deletion remains OFF by default pending Owner retention-period approval.",
      },
    ],
  },
  {
    slug: "affiliate-terms",
    title: "Referral & Affiliate Program Terms",
    subtitle: "Draft terms for HypeBite referrals. Rewards remain disabled pending Owner approval.",
    requiresLegalReview: true,
    sections: [
      {
        heading: "Program Status",
        body: "Referral tracking codes are available for preview; commission payouts, friend discounts, and withdrawals are currently DISABLED pending Owner approval.",
      },
      {
        heading: "Anti-Fraud & Reversals",
        body: "Self-referrals, duplicate accounts, and spam distribution are prohibited. Refunded or charged-back orders automatically reverse pending/approved commissions and flag paid commissions for Owner review.",
      },
    ],
  },
]

// =========================================================
// PUBLIC LAUNCH, LEGAL & SANITIZED STATUS
// =========================================================

launchPublicRouter.get("/public/launch-status", async (_req, res) => {
  const { rows } = await getPool().query(
    `SELECT "private_beta_enabled","public_registration_enabled","checkout_enabled","launch_status","launch_countdown_at"
     FROM "launch_settings" WHERE "id"='default' LIMIT 1`
  )
  res.json(
    rows[0] ?? {
      private_beta_enabled: false,
      public_registration_enabled: true,
      checkout_enabled: true,
      launch_status: "pre_launch",
      launch_countdown_at: null,
    }
  )
})

launchPublicRouter.get("/public/legal", (_req, res) => {
  res.json({
    pendingApproval: true,
    reviewNotice: "Draft legal templates pending Owner confirmation and review by a qualified legal professional before public launch.",
    pendingBusinessDetails: PENDING_BUSINESS_DETAILS,
    documents: LEGAL_DOCUMENTS,
  })
})

launchPublicRouter.get("/public/status-summary", async (_req, res) => {
  const pool = getPool()
  const [incRes, snapRes, maintRes] = await Promise.all([
    pool.query(
      `SELECT "id","service_name","severity","status","title","summary","detected_at","resolved_at"
       FROM "incidents" WHERE "public_visible" = true ORDER BY "detected_at" DESC LIMIT 10`
    ),
    pool.query(`SELECT "services_json","recorded_at" FROM "monitoring_snapshots" ORDER BY "recorded_at" DESC LIMIT 1`),
    pool.query(`SELECT "global_enabled","title","message","estimated_end_at" FROM "maintenance_state" WHERE "id"='default' LIMIT 1`),
  ])
  // Strictly sanitized — NEVER exposes internal IPs, hostnames, credentials, or customer records
  res.json({
    overallStatus: maintRes.rows[0]?.global_enabled ? "maintenance" : incRes.rows.some((i) => i.status !== "resolved") ? "degraded" : "operational",
    maintenance: maintRes.rows[0] ?? { global_enabled: false },
    services: snapRes.rows[0]?.services_json ?? { database: "operational", billing: "operational" },
    lastCheckedAt: snapRes.rows[0]?.recorded_at ?? null,
    incidents: incRes.rows,
  })
})

launchPublicRouter.post("/public/policies/accept", requireAuth, async (req, res) => {
  const slug = String(req.body?.slug ?? "").trim().slice(0, 64)
  const version = String(req.body?.version ?? "draft-v1").trim().slice(0, 40)
  if (!slug) { res.status(400).json({ error: "Policy slug required." }); return }
  await getPool().query(
    `INSERT INTO "policy_acceptances" ("id","user_id","policy_slug","policy_version")
     VALUES ($1,$2,$3,$4) ON CONFLICT ("user_id","policy_slug","policy_version") DO NOTHING`,
    [generateId(), req.authCtx!.user.id, slug, version]
  )
  res.json({ ok: true })
})

// =========================================================
// PHASE 4: PRIVATE BETA TESTER ENDPOINTS
// =========================================================

betaCustomerRouter.get("/beta/me", requireAuth, async (req, res) => {
  const pool = getPool()
  const [settingsRes, testerRes, bugsRes] = await Promise.all([
    pool.query(`SELECT "private_beta_enabled","beta_welcome_message" FROM "launch_settings" WHERE "id"='default' LIMIT 1`),
    pool.query(`SELECT * FROM "beta_testers" WHERE "user_id" = $1 LIMIT 1`, [req.authCtx!.user.id]),
    pool.query(`SELECT "id","kind","title","severity","status","affected_page","votes","created_at" FROM "beta_bug_reports" ORDER BY "created_at" DESC LIMIT 30`),
  ])
  res.json({
    privateBetaEnabled: Boolean(settingsRes.rows[0]?.private_beta_enabled),
    welcomeMessage: settingsRes.rows[0]?.beta_welcome_message ?? "",
    tester: testerRes.rows[0] ?? null,
    reports: bugsRes.rows,
  })
})

betaCustomerRouter.post("/beta/redeem", requireAuth, async (req, res) => {
  const code = String(req.body?.code ?? "").trim().toUpperCase()
  if (!code || code.length < 4) { res.status(400).json({ error: "Enter a valid invite code." }); return }
  const out = await withTransaction(async (client) => {
    const { rows: invRows } = await client.query<{ id: string; code: string; max_uses: number; uses_count: number; expires_at: Date | null; revoked: boolean }>(
      `SELECT * FROM "beta_invites" WHERE "code" = $1 FOR UPDATE`, [code]
    )
    const inv = invRows[0]
    if (!inv || inv.revoked) return { ok: false as const, error: "Invite code is invalid or revoked." }
    if (inv.expires_at && new Date(inv.expires_at) < new Date()) return { ok: false as const, error: "Invite code has expired." }
    if (inv.uses_count >= inv.max_uses) return { ok: false as const, error: "Invite code has reached its redemption limit." }
    await client.query(`UPDATE "beta_invites" SET "uses_count" = "uses_count" + 1 WHERE "id" = $1`, [inv.id])
    await client.query(
      `INSERT INTO "beta_testers" ("user_id","invite_code","status") VALUES ($1,$2,'active')
       ON CONFLICT ("user_id") DO UPDATE SET "status"='active',"invite_code"=COALESCE("beta_testers"."invite_code", EXCLUDED."invite_code")`,
      [req.authCtx!.user.id, inv.code]
    )
    return { ok: true as const }
  })
  if (!out.ok) { res.status(400).json({ error: out.error }); return }
  res.json({ ok: true })
})

betaCustomerRouter.post("/beta/bugs", requireAuth, async (req, res) => {
  const parsed = z.object({
    kind: z.enum(["bug", "suggestion", "feedback"]).default("bug"),
    title: z.string().trim().min(4).max(160),
    description: z.string().trim().min(10).max(4000),
    steps: z.string().trim().max(2000).default(""),
    expected: z.string().trim().max(1000).default(""),
    actual: z.string().trim().max(1000).default(""),
    severity: z.enum(["low", "medium", "high", "critical"]).default("medium"),
    affectedPage: z.string().trim().max(200).default(""),
    deviceInfo: z.string().trim().max(200).default(""),
    browserInfo: z.string().trim().max(200).default(""),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Please fill in a title and description." }); return }
  const d = parsed.data
  const id = generateId()
  await getPool().query(
    `INSERT INTO "beta_bug_reports" ("id","user_id","kind","title","description","steps","expected","actual","severity","affected_page","device_info","browser_info")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [id, req.authCtx!.user.id, d.kind, d.title, d.description, d.steps, d.expected, d.actual, d.severity, d.affectedPage, d.deviceInfo, d.browserInfo]
  )
  res.status(201).json({ ok: true, id })
})

betaCustomerRouter.post("/beta/bugs/:id/vote", requireAuth, async (req, res) => {
  await getPool().query(`UPDATE "beta_bug_reports" SET "votes" = "votes" + 1 WHERE "id" = $1`, [req.params.id])
  res.json({ ok: true })
})

// =========================================================
// ADMIN: MONITORING, INCIDENTS & DAILY BUSINESS REPORT
// =========================================================

launchAdminRouter.get("/monitoring", async (_req, res) => {
  const pool = getPool()
  const [settingsRes, snapsRes, incRes, heartbeatsRes, bkRes, discRes] = await Promise.all([
    pool.query(`SELECT * FROM "monitoring_settings" WHERE "id"='default' LIMIT 1`),
    pool.query(`SELECT * FROM "monitoring_snapshots" ORDER BY "recorded_at" DESC LIMIT 60`),
    pool.query(`SELECT * FROM "incidents" ORDER BY CASE WHEN "status"='resolved' THEN 1 ELSE 0 END, "detected_at" DESC LIMIT 40`),
    pool.query(`SELECT * FROM "worker_heartbeats" ORDER BY "worker_name" ASC`),
    pool.query(`SELECT "status","completed_at","size_bytes" FROM "backup_runs" WHERE "tier" IN ('6h','daily','weekly','monthly','manual') ORDER BY "started_at" DESC LIMIT 1`),
    pool.query(`SELECT count(*)::int AS open_discrepancies FROM "payment_discrepancies" WHERE "status"='open'`),
  ])
  res.json({
    settings: settingsRes.rows[0] ?? null,
    latest: snapsRes.rows[0] ?? null,
    snapshots: snapsRes.rows,
    incidents: incRes.rows,
    workers: heartbeatsRes.rows,
    latestBackup: bkRes.rows[0] ?? null,
    openPaymentDiscrepancies: discRes.rows[0]?.open_discrepancies ?? 0,
    discordBotConfigured: config.discordBotConfigured,
  })
})

launchAdminRouter.put("/monitoring/settings", async (req, res) => {
  const parsed = z.object({
    cpu_warn_pct: z.number().int().min(50).max(99),
    ram_warn_pct: z.number().int().min(50).max(99),
    disk_warn_pct: z.number().int().min(50).max(95),
    disk_crit_pct: z.number().int().min(70).max(99),
    discord_alerts_enabled: z.boolean(),
    daily_report_enabled: z.boolean(),
    auto_restart_enabled: z.boolean(),
    channel_ids_json: z.record(z.string(), z.string().max(40)),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid monitoring settings." }); return }
  const d = parsed.data
  await getPool().query(
    `UPDATE "monitoring_settings"
     SET "cpu_warn_pct"=$1,"ram_warn_pct"=$2,"disk_warn_pct"=$3,"disk_crit_pct"=$4,
         "discord_alerts_enabled"=$5,"daily_report_enabled"=$6,"auto_restart_enabled"=$7,
         "channel_ids_json"=$8::jsonb,"updated_by_user_id"=$9,"updated_at"=now()
     WHERE "id"='default'`,
    [d.cpu_warn_pct, d.ram_warn_pct, d.disk_warn_pct, d.disk_crit_pct, d.discord_alerts_enabled, d.daily_report_enabled, d.auto_restart_enabled, JSON.stringify(d.channel_ids_json), req.authCtx!.user.id]
  )
  await recordAuditLog({ userId: req.authCtx!.user.id, actorUserId: req.authCtx!.user.id, eventType: "admin.monitoring_settings_updated" })
  res.json({ ok: true })
})

launchAdminRouter.post("/incidents/:id/status", async (req, res) => {
  const status = req.body?.status === "resolved" ? "resolved" : "acknowledged"
  const note = String(req.body?.note ?? "").trim().slice(0, 500)
  const { rowCount } = await getPool().query(
    `UPDATE "incidents"
     SET "status"=$2,
         "severity"=CASE WHEN $2='resolved' THEN 'resolved' ELSE "severity" END,
         "resolution_note"=CASE WHEN $3<>'' THEN $3 ELSE "resolution_note" END,
         "acknowledged_at"=CASE WHEN $2='acknowledged' THEN now() ELSE "acknowledged_at" END,
         "resolved_at"=CASE WHEN $2='resolved' THEN now() ELSE "resolved_at" END,
         "updated_at"=now()
     WHERE "id"=$1`,
    [req.params.id, status, note]
  )
  if (!rowCount) { res.status(404).json({ error: "Incident not found." }); return }
  res.json({ ok: true })
})

launchAdminRouter.get("/reports/summary", async (req, res) => {
  const period = req.query.period === "weekly" ? 7 : req.query.period === "monthly" ? 30 : 1
  const pool = getPool()
  const { rows } = await pool.query(
    `SELECT
       COALESCE((SELECT sum("amount_paise")::bigint FROM "payments" WHERE "status"='success' AND "paid_at" >= now() - ($1::int * interval '1 day')), 0)::text AS revenue_paise,
       (SELECT count(*)::int FROM "user" WHERE "createdAt" >= now() - ($1::int * interval '1 day')) AS new_users,
       (SELECT count(*)::int FROM "invoices" WHERE "created_at" >= now() - ($1::int * interval '1 day')) AS new_orders,
       (SELECT count(*)::int FROM "invoices" WHERE "invoice_kind"='renewal' AND "status"='paid' AND "paid_at" >= now() - ($1::int * interval '1 day')) AS renewals,
       (SELECT count(*)::int FROM "services" WHERE "status"='active') AS active_services,
       (SELECT count(*)::int FROM "services" WHERE "status"='suspended') AS suspended_services,
       (SELECT count(*)::int FROM "payments" WHERE "status" IN ('failed','user_dropped') AND "created_at" >= now() - ($1::int * interval '1 day')) AS failed_payments,
       (SELECT count(*)::int FROM "invoices" WHERE "status"='awaiting_payment') AS pending_invoices,
       (SELECT count(*)::int FROM "support_tickets" WHERE "status" NOT IN ('closed','resolved')) AS open_tickets,
       (SELECT count(*)::int FROM "provisioning_jobs" WHERE "status" IN ('failed','needs_capacity')) AS failed_provisioning,
       (SELECT COALESCE(sum("commission_paise"), 0)::bigint FROM "referral_commissions" WHERE "status" IN ('approved','paid') AND "created_at" >= now() - ($1::int * interval '1 day'))::text AS referral_earnings_paise`,
    [period]
  )
  res.json({ periodDays: period, summary: rows[0] })
})

// =========================================================
// ADMIN: PRIVATE BETA & LAUNCH CONTROL CENTER
// =========================================================

launchAdminRouter.get("/beta", async (_req, res) => {
  const pool = getPool()
  const [invitesRes, testersRes, bugsRes] = await Promise.all([
    pool.query(`SELECT * FROM "beta_invites" ORDER BY "created_at" DESC LIMIT 50`),
    pool.query(`SELECT t.*, u."email", u."name" FROM "beta_testers" t JOIN "user" u ON u."id" = t."user_id" ORDER BY t."joined_at" DESC LIMIT 100`),
    pool.query(`SELECT b.*, u."email" FROM "beta_bug_reports" b JOIN "user" u ON u."id" = b."user_id" ORDER BY b."created_at" DESC LIMIT 100`),
  ])
  res.json({ invites: invitesRes.rows, testers: testersRes.rows, bugs: bugsRes.rows })
})

launchAdminRouter.post("/beta/invites", async (req, res) => {
  const maxUses = Math.max(1, Math.min(1000, Number(req.body?.maxUses ?? 1)))
  const note = String(req.body?.note ?? "").trim().slice(0, 200)
  const code = `HB-${crypto.randomBytes(4).toString("hex").toUpperCase()}`
  const id = generateId()
  await getPool().query(
    `INSERT INTO "beta_invites" ("id","code","max_uses","note","created_by_user_id") VALUES ($1,$2,$3,$4,$5)`,
    [id, code, maxUses, note, req.authCtx!.user.id]
  )
  res.status(201).json({ ok: true, id, code })
})

launchAdminRouter.post("/beta/invites/:id/revoke", async (req, res) => {
  await getPool().query(`UPDATE "beta_invites" SET "revoked"=true WHERE "id"=$1`, [req.params.id])
  res.json({ ok: true })
})

launchAdminRouter.put("/beta/bugs/:id/status", async (req, res) => {
  const allowed = new Set(["submitted", "under_review", "confirmed", "in_progress", "fixed", "awaiting_retest", "resolved", "duplicate", "rejected"])
  const status = String(req.body?.status ?? "")
  if (!allowed.has(status)) { res.status(400).json({ error: "Invalid bug status." }); return }
  await getPool().query(`UPDATE "beta_bug_reports" SET "status"=$2,"updated_at"=now() WHERE "id"=$1`, [req.params.id, status])
  res.json({ ok: true })
})

launchAdminRouter.get("/launch", async (_req, res) => {
  const pool = getPool()
  const [settingsRes, openIncRes, lastDrRes, failedProvRes] = await Promise.all([
    pool.query(`SELECT * FROM "launch_settings" WHERE "id"='default' LIMIT 1`),
    pool.query(`SELECT count(*)::int AS cnt FROM "incidents" WHERE "status" IN ('open','acknowledged') AND "severity"='critical'`),
    pool.query(`SELECT "status","duration_ms","completed_at" FROM "dr_recovery_tests" ORDER BY "started_at" DESC LIMIT 1`),
    pool.query(`SELECT count(*)::int AS cnt FROM "provisioning_jobs" WHERE "status" IN ('failed','needs_capacity')`),
  ])
  res.json({
    settings: settingsRes.rows[0] ?? null,
    cashfreeMode: config.CASHFREE_ENV,
    cashfreeLiveLatch: config.CASHFREE_LIVE_ENABLED,
    provisioningEnabled: config.PROVISIONING_ENABLED,
    criticalIncidents: openIncRes.rows[0]?.cnt ?? 0,
    lastDrTest: lastDrRes.rows[0] ?? null,
    failedProvisioningJobs: failedProvRes.rows[0]?.cnt ?? 0,
  })
})

launchAdminRouter.put("/launch/controls", requireRecentAuth, async (req, res) => {
  const parsed = z.object({
    private_beta_enabled: z.boolean(),
    public_registration_enabled: z.boolean(),
    checkout_enabled: z.boolean(),
    provisioning_paused: z.boolean(),
    launch_status: z.enum(["pre_launch", "private_beta", "soft_launch", "live", "paused"]),
    launch_countdown_at: z.string().nullable().optional(),
    beta_role_id: z.string().max(40).default(""),
    beta_welcome_message: z.string().max(500).default(""),
  }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid launch controls." }); return }
  const d = parsed.data
  await getPool().query(
    `UPDATE "launch_settings"
     SET "private_beta_enabled"=$1,"public_registration_enabled"=$2,"checkout_enabled"=$3,"provisioning_paused"=$4,
         "launch_status"=$5,"launch_countdown_at"=$6,"beta_role_id"=$7,"beta_welcome_message"=$8,
         "updated_by_user_id"=$9,"updated_at"=now()
     WHERE "id"='default'`,
    [d.private_beta_enabled, d.public_registration_enabled, d.checkout_enabled, d.provisioning_paused, d.launch_status, d.launch_countdown_at || null, d.beta_role_id, d.beta_welcome_message, req.authCtx!.user.id]
  )
  await recordAuditLog({
    userId: req.authCtx!.user.id,
    actorUserId: req.authCtx!.user.id,
    eventType: "admin.launch_controls_updated",
    metadata: { launch_status: d.launch_status, private_beta_enabled: d.private_beta_enabled, checkout_enabled: d.checkout_enabled, provisioning_paused: d.provisioning_paused },
  })
  res.json({ ok: true })
})
