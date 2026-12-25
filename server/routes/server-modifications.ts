import { Router } from "express"
import { z } from "zod"
import { getOfficialCatalogBundle } from "../catalog/authoritative.ts"
import { getCyclePricePaise } from "../../src/catalog/pricing.ts"
import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { debitWalletForInvoice } from "../lib/automation.ts"
import { callPteroBridge, isBridgeConfigured, type BridgeNode } from "../lib/ptero-bridge.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import {
  applyPaidModificationTx,
  checkDowngradeCompatibility,
  computeProrationBreakdown,
  getCycleDurationMs,
  getModificationSettings,
} from "../lib/server-modifications.ts"
import { requireAuth, requireOnboardingComplete, requireOwner } from "../middleware/auth.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export const modificationsCustomerRouter = Router()
export const modificationsAdminRouter = Router()

async function loadCatalogPlans() {
  const bundle = getOfficialCatalogBundle()
  const { rows: dbPlans } = await getPool().query<Record<string, unknown>>(
    `SELECT * FROM "catalog_plans" WHERE "status" = 'published' ORDER BY "ram_gb" ASC NULLS LAST, "monthly_paise" ASC NULLS LAST`
  )
  const out = bundle.minecraftPlans.map((p) => ({
    planId: p.id,
    name: p.name,
    productKind: "minecraft",
    tier: p.tier as string,
    ramGb: p.ramGb,
    memoryMb: Math.round(p.ramGb * 1024),
    cpuPercent: 100 * Math.max(1, Math.round(p.ramGb / 4)),
    diskMb: Math.round(Math.max(10, p.ramGb * 5) * 1024),
    backups: 2,
    databases: 1,
    ports: 1,
    weeklyPaise: p.weeklyPaise,
    monthlyPaise: p.monthlyPaise,
    yearlyPaise: p.yearlyPaise,
  }))
  const byId = new Map(out.map((x) => [x.planId, x]))
  for (const r of dbPlans) {
    const id = String(r.plan_id)
    const item = {
      planId: id,
      name: String(r.name),
      productKind: String(r.product_kind),
      tier: r.tier ? String(r.tier) : "custom",
      ramGb: Number(r.ram_gb ?? 2),
      memoryMb: Math.round(Number(r.ram_gb ?? 2) * 1024),
      cpuPercent: Number(r.cpu_percent ?? 100),
      diskMb: Math.round(Number(r.storage_gb ?? 10) * 1024),
      backups: Number(r.backups ?? 1),
      databases: Number(r.databases ?? 1),
      ports: Number(r.ports ?? 1),
      weeklyPaise: Number(r.weekly_paise ?? Math.round(Number(r.monthly_paise ?? 0) / 4)),
      monthlyPaise: Number(r.monthly_paise ?? 0),
      yearlyPaise: Number(r.yearly_paise ?? Number(r.monthly_paise ?? 0) * 12),
    }
    byId.set(id, item)
  }
  return Array.from(byId.values()).sort((a, b) => a.monthlyPaise - b.monthlyPaise)
}

function priceForCycle(plan: { weeklyPaise: number; monthlyPaise: number; yearlyPaise: number }, cycle: string): number {
  if (cycle === "weekly") return plan.weeklyPaise
  if (cycle === "yearly") return plan.yearlyPaise
  return plan.monthlyPaise
}

// =========================================================
// PUBLIC / CUSTOMER ADD-ONS MARKETPLACE
// =========================================================

modificationsCustomerRouter.get("/addons", async (req, res) => {
  const category = String(req.query.category ?? "").trim().toLowerCase()
  const location = String(req.query.location ?? "").trim().toLowerCase()
  const planId = String(req.query.planId ?? "").trim()
  const { rows } = await getPool().query(
    `SELECT * FROM "catalog_addons" WHERE "enabled" = true ORDER BY "price_paise" ASC`
  )
  const filtered = rows.filter((a) => {
    const cats = (a.eligible_categories as string[]) ?? []
    const locs = (a.eligible_locations as string[]) ?? []
    const plans = (a.eligible_plans as string[]) ?? []
    if (category && cats.length > 0 && !cats.map((c) => c.toLowerCase()).includes(category)) return false
    if (location && locs.length > 0 && !locs.map((l) => l.toLowerCase()).includes(location)) return false
    if (planId && plans.length > 0 && !plans.includes(planId)) return false
    if (a.stock_limit != null && Number(a.sold_count ?? 0) >= Number(a.stock_limit)) return false
    return true
  })
  res.json({ items: filtered })
})

modificationsCustomerRouter.get("/services/:serviceId/modifications", requireAuth, async (req, res) => {
  const pool = getPool()
  const { rows: sRows } = await pool.query<Record<string, unknown>>(
    `SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [req.params.serviceId, req.authCtx!.user.id]
  )
  const svc = sRows[0]
  if (!svc) {
    res.status(404).json({ error: "Service not found." })
    return
  }
  const [settings, plans, addonsRes, svcAddonsRes, historyRes, migrationsRes, locationsRes] = await Promise.all([
    getModificationSettings(pool),
    loadCatalogPlans(),
    pool.query(`SELECT * FROM "catalog_addons" WHERE "enabled" = true ORDER BY "price_paise" ASC`),
    pool.query(`SELECT * FROM "service_addons" WHERE "service_id" = $1 ORDER BY "created_at" DESC`, [svc.id]),
    pool.query(`SELECT * FROM "service_plan_changes" WHERE "service_id" = $1 ORDER BY "created_at" DESC LIMIT 40`, [svc.id]),
    pool.query(`SELECT * FROM "service_migration_requests" WHERE "service_id" = $1 ORDER BY "created_at" DESC LIMIT 20`, [svc.id]),
    pool.query(`SELECT "name","slug","availability_status","accepts_new_orders" FROM "billing_locations" WHERE "enabled" = true ORDER BY "name" ASC`).catch(() => ({ rows: [{ name: "Delhi" }, { name: "Mumbai" }, { name: "Noida" }] })),
  ])

  const specs = (svc.specs_json as Record<string, unknown>) ?? {}
  const currentCycle = String(svc.billing_cycle || "monthly")
  const currentPricePaise = Number(svc.renewal_price_paise ?? 0)
  const remainingMs = svc.renewal_at ? Math.max(0, new Date(String(svc.renewal_at)).getTime() - Date.now()) : getCycleDurationMs(currentCycle)
  const totalCycleMs = getCycleDurationMs(currentCycle)

  const compatiblePlans = plans.map((p) => {
    const newPricePaise = priceForCycle(p, currentCycle)
    const proration = computeProrationBreakdown({
      currentPricePaise,
      newPricePaise,
      remainingMs,
      totalCycleMs,
    })
    const compat = checkDowngradeCompatibility({
      targetDiskMb: p.diskMb,
      targetDatabases: p.databases,
      targetAllocations: p.ports,
      targetBackups: p.backups,
      existingDatabases: specs.databasesUsed != null ? Number(specs.databasesUsed) : null,
      existingBackups: specs.backupsUsed != null ? Number(specs.backupsUsed) : null,
      existingAllocations: specs.allocationsUsed != null ? Number(specs.allocationsUsed) : null,
      usedDiskMb: specs.diskUsedMb != null ? Number(specs.diskUsedMb) : null,
    })
    return {
      ...p,
      cyclePricePaise: newPricePaise,
      isUpgrade: newPricePaise > currentPricePaise,
      isDowngrade: newPricePaise < currentPricePaise,
      proration,
      downgradeCompatibility: compat,
    }
  })

  res.json({
    settings,
    service: svc,
    plans: compatiblePlans,
    addons: addonsRes.rows,
    serviceAddons: svcAddonsRes.rows,
    history: historyRes.rows,
    migrations: migrationsRes.rows,
    locations: locationsRes.rows,
  })
})

modificationsCustomerRouter.post("/services/:serviceId/upgrade/quote", requireAuth, async (req, res) => {
  const parsed = z.object({ toPlanId: z.string().min(1), cycle: z.enum(["weekly", "monthly", "yearly"]).optional() }).safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ error: "Select a valid target plan." })
    return
  }
  const pool = getPool()
  const { rows: sRows } = await pool.query<Record<string, unknown>>(
    `SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [req.params.serviceId, req.authCtx!.user.id]
  )
  const svc = sRows[0]
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const plans = await loadCatalogPlans()
  const target = plans.find((p) => p.planId === parsed.data.toPlanId)
  if (!target) { res.status(404).json({ error: "Target plan not found." }); return }

  const cycle = parsed.data.cycle || String(svc.billing_cycle || "monthly")
  const totalCycleMs = getCycleDurationMs(String(svc.billing_cycle || "monthly"))
  const remainingMs = svc.renewal_at ? Math.max(0, new Date(String(svc.renewal_at)).getTime() - Date.now()) : totalCycleMs
  const currentPricePaise = Number(svc.renewal_price_paise ?? 0)
  const newPricePaise = priceForCycle(target, cycle)
  const breakdown = computeProrationBreakdown({ currentPricePaise, newPricePaise, remainingMs, totalCycleMs })
  const settings = await getModificationSettings(pool)

  res.json({
    target,
    cycle,
    breakdown,
    expectedDowntimeMinutes: 2,
    preservesRenewalDate: cycle === String(svc.billing_cycle || "monthly"),
    quoteExpiresAt: new Date(Date.now() + settings.quoteTtlMinutes * 60_000).toISOString(),
  })
})

modificationsCustomerRouter.post("/services/:serviceId/upgrade/checkout", requireAuth, requireOnboardingComplete, async (req, res) => {
  const parsed = z
    .object({
      toPlanId: z.string().min(1),
      cycle: z.enum(["weekly", "monthly", "yearly"]).optional(),
      payWithWallet: z.boolean().default(false),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid upgrade request." }); return }

  const settings = await getModificationSettings(getPool())
  if (!settings.upgradesEnabled) {
    res.status(403).json({ error: "Self-service upgrades are temporarily paused by the administrator." })
    return
  }

  const ctx = req.authCtx!
  const plans = await loadCatalogPlans()
  const target = plans.find((p) => p.planId === parsed.data.toPlanId)
  if (!target) { res.status(404).json({ error: "Target plan not found." }); return }

  const out = await withTransaction(async (client) => {
    const { rows: sRows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 FOR UPDATE`,
      [req.params.serviceId, ctx.user.id]
    )
    const svc = sRows[0]
    if (!svc) return { error: "Service not found.", status: 404 as const }
    const cycle = parsed.data.cycle || String(svc.billing_cycle || "monthly")
    const currentPricePaise = Number(svc.renewal_price_paise ?? 0)
    const newPricePaise = priceForCycle(target, cycle)
    if (newPricePaise <= currentPricePaise) {
      return { error: "Choose a higher-tier plan for an upgrade, or use the Downgrade tab.", status: 400 as const }
    }
    const totalCycleMs = getCycleDurationMs(String(svc.billing_cycle || "monthly"))
    const remainingMs = svc.renewal_at ? Math.max(0, new Date(String(svc.renewal_at)).getTime() - Date.now()) : totalCycleMs
    const breakdown = computeProrationBreakdown({ currentPricePaise, newPricePaise, remainingMs, totalCycleMs })

    const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
    const invoiceId = generateId()
    const invoiceNumber = `HB-${seqRes.rows[0].num}`
    const pcId = generateId()
    const newSpecs = {
      memoryMb: target.memoryMb,
      diskMb: target.diskMb,
      cpuPercent: target.cpuPercent,
      backups: target.backups,
      databases: target.databases,
      ports: target.ports,
      newRenewalPricePaise: newPricePaise,
      planName: target.name,
    }

    await client.query(
      `INSERT INTO "invoices" (
         "id","invoice_number","user_id","idempotency_key","invoice_kind","service_id",
         "status","status_label","currency","location","product_kind","plan_id","plan_name",
         "selection_json","line_items_json","subtotal_paise","taxes_paise","fees_paise","discount_paise","amount_due_paise",
         "customer_email","customer_name","due_at"
       ) VALUES (
         $1,$2,$3,$4,'upgrade',$5,'awaiting_payment','Awaiting payment','INR',$6,$7,$8,$9,
         $10::jsonb,$11::jsonb,$12,0,0,0,$12,$13,$14,now() + interval '24 hours'
       )`,
      [
        invoiceId, invoiceNumber, ctx.user.id, `upgrade:${pcId}`, svc.id,
        String(svc.location), String(svc.product_kind), target.planId, `${String(svc.service_name)} → ${target.name} (Upgrade)`,
        JSON.stringify({ planChangeId: pcId, toPlanId: target.planId, cycle }),
        JSON.stringify([
          { description: `Upgrade to ${target.name} (prorated remaining ${breakdown.remainingDays} days)`, amountPaise: breakdown.newPeriodCostPaise },
          { description: `Unused credit from current plan`, amountPaise: -breakdown.unusedCreditPaise },
        ]),
        breakdown.payablePaise, ctx.user.email, ctx.user.name,
      ]
    )

    await client.query(
      `INSERT INTO "service_plan_changes" (
         "id","service_id","user_id","idempotency_key","kind","from_plan_id","to_plan_id",
         "to_billing_cycle","prorated_paise","credit_paise","new_cost_paise","old_specs_json","new_specs_json",
         "invoice_id","status","keep_renewal_date","quote_expires_at"
       ) VALUES ($1,$2,$3,$4,'upgrade',$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,'pending_payment',$14,now() + ($15::int * interval '1 minute'))`,
      [
        pcId, svc.id, ctx.user.id, `pc-upg-${pcId}`, String(svc.plan_id), target.planId,
        cycle, breakdown.payablePaise, breakdown.unusedCreditPaise, breakdown.newPeriodCostPaise,
        JSON.stringify(svc.specs_json ?? {}), JSON.stringify(newSpecs), invoiceId,
        cycle === String(svc.billing_cycle || "monthly"), settings.quoteTtlMinutes,
      ]
    )

    if (parsed.data.payWithWallet) {
      if (breakdown.payablePaise > 0) {
        const deb = await debitWalletForInvoice(client, {
          userId: ctx.user.id,
          invoiceId,
          amountPaise: breakdown.payablePaise,
          kind: "renewal_debit",
          description: `Server upgrade to ${target.name} (${invoiceNumber})`,
        })
        if (!deb.ok) return { error: deb.reason, status: 400 as const }
      }
      await client.query(`UPDATE "invoices" SET "status" = 'paid', "status_label" = 'Paid (Wallet)', "paid_at" = now(), "updated_at" = now() WHERE "id" = $1`, [invoiceId])
      const applied = await applyPaidModificationTx(client, pcId, invoiceId)
      return { ok: true as const, paidWithWallet: true, invoiceId, invoiceNumber, status: applied.status, breakdown }
    }

    return { ok: true as const, paidWithWallet: false, invoiceId, invoiceNumber, breakdown }
  })

  if ("error" in out) { res.status(typeof out.status === "number" ? out.status : 400).json({ error: out.error }); return }
  res.status(201).json(out)
})

modificationsCustomerRouter.post("/services/:serviceId/addons/purchase", requireAuth, requireOnboardingComplete, async (req, res) => {
  const parsed = z.object({ addonId: z.string().min(1), qty: z.number().int().min(1).max(20), payWithWallet: z.boolean().default(false) }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Select a valid add-on and quantity." }); return }
  const ctx = req.authCtx!

  const out = await withTransaction(async (client) => {
    const { rows: sRows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 FOR UPDATE`,
      [req.params.serviceId, ctx.user.id]
    )
    const svc = sRows[0]
    if (!svc) return { error: "Service not found.", status: 404 as const }
    const { rows: aRows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM "catalog_addons" WHERE "id" = $1 AND "enabled" = true LIMIT 1`,
      [parsed.data.addonId]
    )
    const addon = aRows[0]
    if (!addon) return { error: "Add-on not found or unavailable.", status: 404 as const }
    const maxQty = Number(addon.max_qty ?? 10)
    if (parsed.data.qty > maxQty) return { error: `Maximum quantity is ${maxQty}.`, status: 400 as const }

    const amountPaise = Number(addon.price_paise) * parsed.data.qty
    const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
    const invoiceId = generateId()
    const invoiceNumber = `HB-${seqRes.rows[0].num}`
    const pcId = generateId()
    const delta = (addon.resource_delta_json as Record<string, number>) ?? {}
    const curSpecs = (svc.specs_json as Record<string, number>) ?? {}
    const mergedSpecs = {
      ...curSpecs,
      ...(delta.memoryMb ? { memoryMb: Number(curSpecs.memoryMb ?? 0) + delta.memoryMb * parsed.data.qty } : {}),
      ...(delta.diskMb ? { diskMb: Number(curSpecs.diskMb ?? 0) + delta.diskMb * parsed.data.qty } : {}),
      ...(delta.cpuPercent ? { cpuPercent: Number(curSpecs.cpuPercent ?? 0) + delta.cpuPercent * parsed.data.qty } : {}),
      ...(delta.backups ? { backups: Number(curSpecs.backups ?? 0) + delta.backups * parsed.data.qty } : {}),
      ...(delta.databases ? { databases: Number(curSpecs.databases ?? 0) + delta.databases * parsed.data.qty } : {}),
      ...(delta.ports ? { ports: Number(curSpecs.ports ?? 1) + delta.ports * parsed.data.qty } : {}),
    }

    await client.query(
      `INSERT INTO "invoices" (
         "id","invoice_number","user_id","idempotency_key","invoice_kind","service_id",
         "status","status_label","currency","location","product_kind","plan_id","plan_name",
         "selection_json","line_items_json","subtotal_paise","taxes_paise","fees_paise","discount_paise","amount_due_paise",
         "customer_email","customer_name","due_at"
       ) VALUES ($1,$2,$3,$4,'addon',$5,'awaiting_payment','Awaiting payment','INR',$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,0,0,0,$12,$13,$14,now() + interval '24 hours')`,
      [
        invoiceId, invoiceNumber, ctx.user.id, `addon:${pcId}`, svc.id,
        String(svc.location), String(svc.product_kind), String(svc.plan_id), `${String(addon.name)} × ${parsed.data.qty}`,
        JSON.stringify({ planChangeId: pcId, addonId: addon.id, qty: parsed.data.qty }),
        JSON.stringify([{ description: `${String(addon.name)} × ${parsed.data.qty}`, amountPaise }]),
        amountPaise, ctx.user.email, ctx.user.name,
      ]
    )
    await client.query(
      `INSERT INTO "service_addons" ("id","service_id","user_id","addon_id","addon_name","qty","unit_price_paise","billing_cycle","renewal_behavior","resource_delta_json","status","invoice_id")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,'pending_payment',$11)`,
      [generateId(), svc.id, ctx.user.id, addon.id, String(addon.name), parsed.data.qty, Number(addon.price_paise), String(addon.billing_cycle), String(addon.renewal_behavior), JSON.stringify(delta), invoiceId]
    )
    await client.query(
      `INSERT INTO "service_plan_changes" ("id","service_id","user_id","idempotency_key","kind","from_plan_id","to_plan_id","prorated_paise","addon_id","addon_qty","old_specs_json","new_specs_json","invoice_id","status")
       VALUES ($1,$2,$3,$4,'addon',$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,'pending_payment')`,
      [pcId, svc.id, ctx.user.id, `pc-add-${pcId}`, String(svc.plan_id), String(addon.slug), amountPaise, addon.id, parsed.data.qty, JSON.stringify(curSpecs), JSON.stringify(mergedSpecs), invoiceId]
    )

    if (parsed.data.payWithWallet && amountPaise > 0) {
      const deb = await debitWalletForInvoice(client, { userId: ctx.user.id, invoiceId, amountPaise, kind: "renewal_debit", description: `Add-on: ${String(addon.name)} × ${parsed.data.qty}` })
      if (!deb.ok) return { error: deb.reason, status: 400 as const }
      await client.query(`UPDATE "invoices" SET "status" = 'paid', "status_label" = 'Paid (Wallet)', "paid_at" = now(), "updated_at" = now() WHERE "id" = $1`, [invoiceId])
      const applied = await applyPaidModificationTx(client, pcId, invoiceId)
      return { ok: true as const, paidWithWallet: true, invoiceId, invoiceNumber, status: applied.status }
    }
    return { ok: true as const, paidWithWallet: false, invoiceId, invoiceNumber }
  })

  if ("error" in out) { res.status(typeof out.status === "number" ? out.status : 400).json({ error: out.error }); return }
  res.status(201).json(out)
})

modificationsCustomerRouter.delete("/services/:serviceId/downgrade", requireAuth, async (req, res) => {
  const { rows } = await getPool().query(
    `UPDATE "service_plan_changes" SET "status" = 'cancelled', "updated_at" = now()
     WHERE "service_id" = $1 AND "user_id" = $2 AND "kind" = 'downgrade' AND "status" = 'scheduled'
     RETURNING "id"`,
    [req.params.serviceId, req.authCtx!.user.id]
  )
  await getPool().query(`UPDATE "services" SET "scheduled_downgrade_plan_id" = NULL, "updated_at" = now() WHERE "id" = $1 AND "user_id" = $2`, [req.params.serviceId, req.authCtx!.user.id])
  res.json({ ok: true, cancelled: rows.length })
})

modificationsCustomerRouter.post("/services/:serviceId/cycle-change", requireAuth, requireOnboardingComplete, async (req, res) => {
  const parsed = z.object({ cycle: z.enum(["weekly", "monthly", "yearly"]) }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Select weekly, monthly, or yearly." }); return }
  const ctx = req.authCtx!
  const plans = await loadCatalogPlans()
  const { rows: sRows } = await getPool().query<Record<string, unknown>>(
    `SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [req.params.serviceId, ctx.user.id]
  )
  const svc = sRows[0]
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  const plan = plans.find((p) => p.planId === String(svc.plan_id))
  const newPricePaise = plan ? priceForCycle(plan, parsed.data.cycle) : getCyclePricePaise(getOfficialCatalogBundle().minecraftPlans[0], parsed.data.cycle)
  const effectiveAt = svc.renewal_at ? new Date(String(svc.renewal_at)) : new Date()

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE "services" SET "billing_cycle" = $2, "renewal_price_paise" = $3, "updated_at" = now() WHERE "id" = $1`,
      [svc.id, parsed.data.cycle, newPricePaise]
    )
    await client.query(
      `INSERT INTO "service_plan_changes" ("id","service_id","user_id","idempotency_key","kind","from_plan_id","to_plan_id","to_billing_cycle","prorated_paise","status","effective_at","applied_at")
       VALUES ($1,$2,$3,$4,'cycle_change',$5,$5,$6,0,'applied',$7,now())`,
      [generateId(), svc.id, ctx.user.id, `cycle-${svc.id}-${parsed.data.cycle}-${Date.now()}`, String(svc.plan_id), parsed.data.cycle, effectiveAt]
    )
    await enqueueNotification(
      {
        idempotencyKey: `hosting:cycle_changed:${svc.id}:${Date.now()}`,
        domain: "hosting",
        eventType: "hosting.cycle_changed",
        channel: "email",
        recipientUserId: ctx.user.id,
        recipientAddress: ctx.user.email,
        payload: { serviceId: svc.id, serviceName: String(svc.service_name), newCycle: parsed.data.cycle, amountPaise: newPricePaise, occurredAt: new Date().toISOString() },
      },
      client
    )
  })
  res.json({ ok: true, cycle: parsed.data.cycle, newRenewalPricePaise: newPricePaise, effectiveAt })
})

modificationsCustomerRouter.post("/services/:serviceId/migrations/request", requireAuth, requireOnboardingComplete, async (req, res) => {
  const parsed = z.object({ toLocation: z.string().trim().min(2).max(60), reason: z.string().trim().max(300).default(""), confirmed: z.boolean().default(false) }).safeParse(req.body ?? {})
  if (!parsed.success || !parsed.data.confirmed) {
    res.status(400).json({ error: "Select a destination location and confirm downtime acknowledgement." })
    return
  }
  const settings = await getModificationSettings(getPool())
  if (!settings.migrationsEnabled) {
    res.status(403).json({ error: "Location migrations are currently paused." })
    return
  }
  const ctx = req.authCtx!
  const { rows: sRows } = await getPool().query<Record<string, unknown>>(
    `SELECT * FROM "services" WHERE "id" = $1 AND "user_id" = $2 LIMIT 1`,
    [req.params.serviceId, ctx.user.id]
  )
  const svc = sRows[0]
  if (!svc) { res.status(404).json({ error: "Service not found." }); return }
  if (String(svc.location).toLowerCase() === parsed.data.toLocation.toLowerCase()) {
    res.status(400).json({ error: "Select a different destination location." })
    return
  }

  let targetNodeId: number | null = null
  if (isBridgeConfigured()) {
    try {
      const { nodes } = await callPteroBridge<{ nodes: BridgeNode[] }>("nodes.list")
      const candidate = nodes.find((n) => !n.maintenanceMode && n.freeAllocations > 0)
      targetNodeId = candidate?.id ?? null
    } catch {
      targetNodeId = null
    }
  }

  const { rows } = await getPool().query(
    `INSERT INTO "service_migration_requests" (
       "id","service_id","user_id","from_location","to_location","reason","status",
       "charge_paise","estimated_downtime_min","target_node_id","old_connection_address","customer_confirmed_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now()) RETURNING *`,
    [
      generateId(), svc.id, ctx.user.id, String(svc.location), parsed.data.toLocation, parsed.data.reason,
      settings.migrationRequiresApproval ? "pending_review" : "approved",
      settings.migrationChargePaise, settings.migrationEstimatedDowntimeMin, targetNodeId, svc.connection_address ?? null,
    ]
  )
  res.status(201).json({ ok: true, migration: rows[0] })
})

// =========================================================
// OWNER ADMIN MODIFICATIONS & ADD-ONS (/api/admin/modifications/*)
// =========================================================

modificationsAdminRouter.use(requireOnboardingComplete, requireOwner)

modificationsAdminRouter.get("/overview", async (_req, res) => {
  const pool = getPool()
  const [settings, changesRes, migrationsRes, addonsRes, revRes] = await Promise.all([
    getModificationSettings(pool),
    pool.query(
      `SELECT pc.*, s."service_name", u."email" AS owner_email
       FROM "service_plan_changes" pc
       JOIN "services" s ON s."id" = pc."service_id"
       JOIN "user" u ON u."id" = pc."user_id"
       ORDER BY pc."created_at" DESC LIMIT 120`
    ),
    pool.query(
      `SELECT m.*, s."service_name", u."email" AS owner_email
       FROM "service_migration_requests" m
       JOIN "services" s ON s."id" = m."service_id"
       JOIN "user" u ON u."id" = m."user_id"
       ORDER BY m."created_at" DESC LIMIT 100`
    ),
    pool.query(`SELECT * FROM "catalog_addons" ORDER BY "created_at" DESC`),
    pool.query(`
      SELECT
        COALESCE(SUM(CASE WHEN "kind" = 'upgrade' AND "status" = 'applied' THEN "prorated_paise" ELSE 0 END), 0)::bigint AS upgrade_rev_paise,
        COALESCE(SUM(CASE WHEN "kind" = 'addon' AND "status" = 'applied' THEN "prorated_paise" ELSE 0 END), 0)::bigint AS addon_rev_paise
      FROM "service_plan_changes"
    `),
  ])
  res.json({
    settings,
    revenue: {
      upgradePaise: Number(revRes.rows[0]?.upgrade_rev_paise ?? 0),
      addonPaise: Number(revRes.rows[0]?.addon_rev_paise ?? 0),
    },
    changes: changesRes.rows,
    migrations: migrationsRes.rows,
    addons: addonsRes.rows,
  })
})

modificationsAdminRouter.put("/settings", async (req, res) => {
  const parsed = z
    .object({
      upgradesEnabled: z.boolean(),
      downgradesEnabled: z.boolean(),
      migrationsEnabled: z.boolean(),
      migrationChargePaise: z.number().int().min(0).max(5_000_000),
      migrationRequiresApproval: z.boolean(),
      migrationEstimatedDowntimeMin: z.number().int().min(1).max(480),
      quoteTtlMinutes: z.number().int().min(1).max(120),
    })
    .safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid modification settings." }); return }
  const d = parsed.data
  await getPool().query(
    `INSERT INTO "modification_settings" ("id","upgrades_enabled","downgrades_enabled","migrations_enabled","migration_charge_paise","migration_requires_approval","migration_estimated_downtime_min","quote_ttl_minutes","updated_by_user_id","updated_at")
     VALUES ('default',$1,$2,$3,$4,$5,$6,$7,$8,now())
     ON CONFLICT ("id") DO UPDATE SET
       "upgrades_enabled"=EXCLUDED."upgrades_enabled",
       "downgrades_enabled"=EXCLUDED."downgrades_enabled",
       "migrations_enabled"=EXCLUDED."migrations_enabled",
       "migration_charge_paise"=EXCLUDED."migration_charge_paise",
       "migration_requires_approval"=EXCLUDED."migration_requires_approval",
       "migration_estimated_downtime_min"=EXCLUDED."migration_estimated_downtime_min",
       "quote_ttl_minutes"=EXCLUDED."quote_ttl_minutes",
       "updated_by_user_id"=EXCLUDED."updated_by_user_id",
       "updated_at"=now()`,
    [d.upgradesEnabled, d.downgradesEnabled, d.migrationsEnabled, d.migrationChargePaise, d.migrationRequiresApproval, d.migrationEstimatedDowntimeMin, d.quoteTtlMinutes, req.authCtx!.user.id]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "owner.modification_settings_updated", metadata: d })
  res.json({ ok: true })
})

modificationsAdminRouter.post("/changes/:id/retry", async (req, res) => {
  const out = await withTransaction(async (client) => {
    const { rows } = await client.query<{ id: string; invoice_id: string | null }>(`SELECT "id","invoice_id" FROM "service_plan_changes" WHERE "id" = $1 LIMIT 1`, [req.params.id])
    if (!rows[0]) return { ok: false, status: "missing", error: "Modification not found." }
    return applyPaidModificationTx(client, rows[0].id, rows[0].invoice_id || "")
  })
  res.status(out.ok ? 200 : 400).json(out)
})

modificationsAdminRouter.post("/migrations/:id/review", async (req, res) => {
  const parsed = z.object({ status: z.enum(["approved", "in_progress", "completed", "rejected"]), reviewReason: z.string().trim().max(300).default(""), newConnectionAddress: z.string().trim().max(120).optional() }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: "Invalid migration review." }); return }
  const { rows } = await getPool().query<Record<string, unknown>>(
    `UPDATE "service_migration_requests"
     SET "status" = $2, "review_reason" = $3, "reviewed_by_user_id" = $4, "reviewed_at" = now(),
         "new_connection_address" = COALESCE($5, "new_connection_address"),
         "progress_stage" = $2, "updated_at" = now()
     WHERE "id" = $1 RETURNING *`,
    [req.params.id, parsed.data.status, parsed.data.reviewReason, req.authCtx!.user.id, parsed.data.newConnectionAddress || null]
  )
  if (!rows[0]) { res.status(404).json({ error: "Migration request not found." }); return }
  if (parsed.data.status === "completed") {
    await getPool().query(
      `UPDATE "services" SET "location" = $2, "connection_address" = COALESCE($3, "connection_address"), "updated_at" = now() WHERE "id" = $1`,
      [rows[0].service_id, rows[0].to_location, parsed.data.newConnectionAddress || null]
    )
  }
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "owner.migration_reviewed", targetId: req.params.id, metadata: parsed.data })
  res.json({ ok: true, migration: rows[0] })
})

const addonSchema = z.object({
  id: z.string().optional(),
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).default(""),
  icon: z.string().trim().max(40).default("cpu"),
  addonType: z.string().trim().max(40).default("ram"),
  pricePaise: z.number().int().min(0).max(50_000_000),
  billingCycle: z.enum(["weekly", "monthly", "yearly", "one_time"]).default("monthly"),
  renewalBehavior: z.enum(["recurring", "one_time"]).default("recurring"),
  minQty: z.number().int().min(1).max(100).default(1),
  maxQty: z.number().int().min(1).max(100).default(10),
  stockLimit: z.number().int().min(1).nullable().optional(),
  eligibleCategories: z.array(z.string()).default([]),
  eligiblePlans: z.array(z.string()).default([]),
  eligibleLocations: z.array(z.string()).default([]),
  resourceDeltaJson: z.record(z.string(), z.number()).default({}),
  enabled: z.boolean().default(true),
})

modificationsAdminRouter.post("/addons", async (req, res) => {
  const parsed = addonSchema.safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid add-on." }); return }
  const d = parsed.data
  const id = d.id || generateId()
  const { rows } = await getPool().query(
    `INSERT INTO "catalog_addons" (
       "id","slug","name","description","icon","addon_type","price_paise","billing_cycle","renewal_behavior",
       "min_qty","max_qty","stock_limit","eligible_categories","eligible_plans","eligible_locations",
       "resource_delta_json","enabled","updated_at"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::text[],$14::text[],$15::text[],$16::jsonb,$17,now())
     ON CONFLICT ("slug") DO UPDATE SET
       "name"=EXCLUDED."name","description"=EXCLUDED."description","icon"=EXCLUDED."icon","addon_type"=EXCLUDED."addon_type",
       "price_paise"=EXCLUDED."price_paise","billing_cycle"=EXCLUDED."billing_cycle","renewal_behavior"=EXCLUDED."renewal_behavior",
       "min_qty"=EXCLUDED."min_qty","max_qty"=EXCLUDED."max_qty","stock_limit"=EXCLUDED."stock_limit",
       "eligible_categories"=EXCLUDED."eligible_categories","eligible_plans"=EXCLUDED."eligible_plans",
       "eligible_locations"=EXCLUDED."eligible_locations","resource_delta_json"=EXCLUDED."resource_delta_json",
       "enabled"=EXCLUDED."enabled","updated_at"=now()
     RETURNING *`,
    [
      id, d.slug, d.name, d.description, d.icon, d.addonType, d.pricePaise, d.billingCycle, d.renewalBehavior,
      d.minQty, d.maxQty, d.stockLimit ?? null, d.eligibleCategories, d.eligiblePlans, d.eligibleLocations,
      JSON.stringify(d.resourceDeltaJson), d.enabled,
    ]
  )
  await recordAuditLog({ actorUserId: req.authCtx!.user.id, eventType: "owner.addon_saved", targetId: String(rows[0].id), metadata: { slug: d.slug } })
  res.status(201).json({ ok: true, addon: rows[0] })
})

modificationsAdminRouter.delete("/addons/:id", async (req, res) => {
  await getPool().query(`UPDATE "catalog_addons" SET "enabled" = false, "updated_at" = now() WHERE "id" = $1`, [req.params.id])
  res.json({ ok: true })
})
