import { config } from "../config.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { debitWalletForInvoice, getAutomationSettings, recordWorkerHeartbeat } from "../lib/automation.ts"
import { generateId, recordAuditLog } from "../lib/security.ts"
import { enqueueNotification } from "../notifications/outbox.ts"

export function addBillingCycle(base: Date, cycle: string | null | undefined): Date {
  const next = new Date(base.getTime())
  if (cycle === "weekly") next.setUTCDate(next.getUTCDate() + 7)
  else if (cycle === "yearly") next.setUTCFullYear(next.getUTCFullYear() + 1)
  else next.setUTCMonth(next.getUTCMonth() + 1)
  return next
}

export function buildBillingPeriodKey(renewalAt: Date, cycle: string | null | undefined): string {
  const iso = renewalAt.toISOString().slice(0, 10)
  return `${cycle || "monthly"}:${iso}`
}

/**
 * Durable renewal scheduler:
 * - Creates at most ONE unpaid renewal invoice per (service_id, billing_period_key).
 * - Skips hourly-lab, complimentary grants, and claimed_unbilled services.
 * - Suspends eligible overdue services only AFTER grace period ends AND no provider order is pending.
 * - Never permanently terminates services automatically.
 */
export async function runRenewalSchedulerSweep(): Promise<{ invoicesCreated: number; suspendedCount: number; walletPaidCount: number; remindersSent: number }> {
  const startedAt = Date.now()
  let invoicesCreated = 0
  let suspendedCount = 0
  let walletPaidCount = 0
  let remindersSent = 0

  const settings = await getAutomationSettings(getPool())
  if (settings.automationPaused) {
    await recordWorkerHeartbeat("renewal_scheduler", {
      ok: true,
      durationMs: Date.now() - startedAt,
      processed: 0,
      meta: { paused: true },
    })
    return { invoicesCreated: 0, suspendedCount: 0, walletPaidCount: 0, remindersSent: 0 }
  }
  const leadDays = settings.renewalInvoiceLeadDays
  const graceHours = settings.renewalGraceHours

  // 1. Issue renewal invoices <leadDays> before renewal_at
  const dueServices = await withTransaction(async (client) => {
    const { rows } = await client.query<{
      id: string
      user_id: string
      plan_id: string
      service_name: string
      product_kind: string
      location: string
      billing_cycle: string | null
      renewal_at: Date
      renewal_price_paise: number | null
      renewal_mode: string
      email: string
      name: string
      emailVerified: boolean
      discord_user_id: string | null
    }>(
      `SELECT s."id", s."user_id", s."plan_id", s."service_name", s."product_kind", s."location",
              s."billing_cycle", s."renewal_at", s."renewal_price_paise", s."renewal_mode",
              u."email", u."name", u."emailVerified", dp."discord_user_id"
       FROM "services" s
       JOIN "user" u ON u."id" = s."user_id"
       LEFT JOIN "discord_profiles" dp ON dp."user_id" = s."user_id"
       WHERE s."status" = 'active'
         AND s."auto_renew_enabled" = true
         AND s."is_complimentary" = false
         AND s."claimed_unbilled" = false
         AND s."product_kind" <> 'hourly-lab'
         AND s."renewal_at" IS NOT NULL
         AND s."renewal_price_paise" IS NOT NULL
         AND s."renewal_price_paise" > 0
         AND s."renewal_at" <= now() + ($1::int * interval '1 day')
       LIMIT 50
       FOR UPDATE OF s SKIP LOCKED`,
      [leadDays]
    )

    const created: string[] = []
    for (const s of rows) {
      const periodKey = buildBillingPeriodKey(new Date(s.renewal_at), s.billing_cycle)
      // Include active recurring resource add-ons in renewal invoice total
      const { rows: addonRows } = await client.query<{ addon_name: string; qty: number; unit_price_paise: number }>(
        `SELECT "addon_name","qty","unit_price_paise" FROM "service_addons"
         WHERE "service_id" = $1 AND "status" = 'active' AND "renewal_behavior" = 'recurring'`,
        [s.id]
      )
      const addonTotalPaise = addonRows.reduce((sum, a) => sum + Number(a.unit_price_paise) * Number(a.qty), 0)
      const totalRenewalPaise = Number(s.renewal_price_paise ?? 0) + addonTotalPaise
      const lineItems = [
        {
          description: `${s.service_name} — Renewal`,
          detail: `${s.billing_cycle || "monthly"} billing · ${s.location}`,
          amountPaise: s.renewal_price_paise,
        },
        ...addonRows.map((a) => ({
          description: `Add-on: ${a.addon_name} × ${a.qty}`,
          detail: "Recurring add-on",
          amountPaise: Number(a.unit_price_paise) * Number(a.qty),
        })),
      ]
      const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
      const invoiceId = generateId()
      const invoiceNumber = `HB-${seqRes.rows[0].num}`

      const inserted = await client.query(
        `INSERT INTO "invoices" (
           "id", "invoice_number", "user_id", "idempotency_key",
           "invoice_kind", "service_id", "billing_period_key",
           "status", "status_label", "currency", "location",
           "product_kind", "plan_id", "plan_name",
           "selection_json", "line_items_json",
           "subtotal_paise", "taxes_paise", "fees_paise", "discount_paise", "amount_due_paise",
           "customer_email", "customer_name", "due_at"
         ) VALUES (
           $1,$2,$3,$4,
           'renewal',$5,$6,
           'awaiting_payment','Awaiting payment','INR',$7,
           $8,$9,$10,
           $11::jsonb,$12::jsonb,
           $13,0,0,0,$13,
           $14,$15,$16
         )
         ON CONFLICT ("service_id", "billing_period_key")
         WHERE "billing_period_key" IS NOT NULL AND "invoice_kind" = 'renewal'
         DO NOTHING
         RETURNING "id"`,
        [
          invoiceId,
          invoiceNumber,
          s.user_id,
          `renewal:${s.id}:${periodKey}`,
          s.id,
          periodKey,
          s.location,
          s.product_kind,
          s.plan_id,
          `${s.service_name} (Renewal)`,
          JSON.stringify({ source: "renewal", serviceId: s.id, periodKey, cycle: s.billing_cycle }),
          JSON.stringify(lineItems),
          totalRenewalPaise,
          s.email,
          s.name,
          s.renewal_at,
        ]
      )

      if (inserted.rows.length > 0) {
        created.push(invoiceId)
        const graceUntil = new Date(new Date(s.renewal_at).getTime() + graceHours * 60 * 60 * 1000)
        await client.query(
          `UPDATE "services" SET "grace_until" = $2, "lifecycle_state" = 'expiring_soon', "updated_at" = now() WHERE "id" = $1`,
          [s.id, graceUntil]
        )

        // Wallet auto-renewal: atomically debit ONLY when wallet balance covers the full invoice
        if (s.renewal_mode === "wallet" && (s.renewal_price_paise ?? 0) > 0) {
          const deb = await debitWalletForInvoice(client, {
            userId: s.user_id,
            invoiceId,
            amountPaise: s.renewal_price_paise!,
            kind: "renewal_debit",
            description: `Auto-renewal: ${s.service_name} (${invoiceNumber})`,
          })
          if (deb.ok) {
            const nextTerm = addBillingCycle(new Date(s.renewal_at), s.billing_cycle)
            await client.query(
              `UPDATE "invoices" SET "status" = 'paid', "status_label" = 'Paid (Wallet)', "paid_at" = now(), "updated_at" = now() WHERE "id" = $1`,
              [invoiceId]
            )
            await client.query(
              `UPDATE "services" SET "renewal_at" = $2, "grace_until" = NULL, "billing_status" = 'paid', "lifecycle_state" = 'active', "updated_at" = now() WHERE "id" = $1`,
              [s.id, nextTerm]
            )
            walletPaidCount++
            continue
          }
        }
        const payload = {
          invoiceId,
          invoiceNumber,
          amountPaise: s.renewal_price_paise,
          amountInr: (s.renewal_price_paise ?? 0) / 100,
          serviceName: s.service_name,
          planName: s.service_name,
          location: s.location,
          dueDate: new Date(s.renewal_at).toISOString(),
          invoiceUrl: `${config.canonicalAppUrl}/invoices/${encodeURIComponent(invoiceId)}`,
          customerName: s.name,
        }
        await enqueueNotification(
          {
            idempotencyKey: `billing:renewal_created:email:${invoiceId}`,
            domain: "billing",
            eventType: "billing.invoice_created",
            channel: "email",
            recipientUserId: s.user_id,
            recipientAddress: s.email,
            payload,
          },
          client
        )
        if (s.discord_user_id) {
          await enqueueNotification(
            {
              idempotencyKey: `billing:renewal_created:discord:${invoiceId}`,
              domain: "billing",
              eventType: "billing.invoice_created",
              channel: "discord_dm",
              recipientUserId: s.user_id,
              recipientAddress: s.discord_user_id,
              fallbackEmail: s.emailVerified ? s.email : null,
              payload,
            },
            client
          )
        }
      }
    }
    return created
  })

  invoicesCreated = dueServices.length

  // 1b. Deduplicated renewal reminders at configured days before renewal_at
  if (settings.renewalReminderDays.length > 0) {
    await withTransaction(async (client) => {
      for (const daysBefore of settings.renewalReminderDays) {
        const key = `${daysBefore}d`
        const { rows: remRows } = await client.query<{
          id: string
          user_id: string
          service_name: string
          renewal_at: Date
          email: string
          emailVerified: boolean
          discord_user_id: string | null
        }>(
          `SELECT s."id", s."user_id", s."service_name", s."renewal_at", u."email", u."emailVerified", dp."discord_user_id"
           FROM "services" s
           JOIN "user" u ON u."id" = s."user_id"
           LEFT JOIN "discord_profiles" dp ON dp."user_id" = s."user_id"
           WHERE s."status" = 'active'
             AND s."product_kind" <> 'hourly-lab'
             AND s."renewal_at" IS NOT NULL
             AND s."renewal_at" > now()
             AND s."renewal_at" <= now() + ($1::int * interval '1 day')
             AND NOT ($2 = ANY(COALESCE(s."renewal_reminder_sent_keys", '{}'::text[])))
           LIMIT 30
           FOR UPDATE OF s SKIP LOCKED`,
          [Math.max(1, daysBefore), key]
        )
        for (const r of remRows) {
          const periodKey = buildBillingPeriodKey(new Date(r.renewal_at), "r")
          await client.query(
            `UPDATE "services"
             SET "renewal_reminder_sent_keys" = array_append(COALESCE("renewal_reminder_sent_keys",'{}'::text[]), $2),
                 "lifecycle_state" = CASE WHEN $3 <= 3 THEN 'expiring_soon' ELSE "lifecycle_state" END
             WHERE "id" = $1`,
            [r.id, key, daysBefore]
          )
          await enqueueNotification(
            {
              idempotencyKey: `billing:renewal_reminder:${r.id}:${periodKey}:${key}`,
              domain: "billing",
              eventType: "hosting.renewal_reminder",
              channel: "email",
              recipientUserId: r.user_id,
              recipientAddress: r.email,
              payload: {
                serviceName: r.service_name,
                title: `Renewal reminder: ${r.service_name}`,
                message: `Your service renews in about ${daysBefore} day(s). Manage auto-renew or pay your invoice in your dashboard.`,
                url: `${config.canonicalAppUrl}/dashboard/services/${encodeURIComponent(r.id)}`,
              },
            },
            client
          )
          remindersSent++
        }
      }
    })
  }

  // 2. Grace-period expiry: mark eligible overdue services suspended (respecting Owner autoSuspendEnabled toggle!)
  const suspendedIds = !settings.autoSuspendEnabled
    ? []
    : await withTransaction(async (client) => {
    const { rows } = await client.query<{
      id: string
      user_id: string
      plan_id: string
      location: string
      pterodactyl_server_id: number | null
    }>(
      `SELECT s."id", s."user_id", s."plan_id", s."location", s."pterodactyl_server_id"
       FROM "services" s
       WHERE s."status" = 'active'
         AND s."grace_until" IS NOT NULL
         AND s."grace_until" < now()
         AND s."is_complimentary" = false
         AND s."claimed_unbilled" = false
         AND EXISTS (
           SELECT 1 FROM "invoices" i
           WHERE i."service_id" = s."id" AND i."invoice_kind" = 'renewal' AND i."status" = 'awaiting_payment'
             AND NOT EXISTS (
               SELECT 1 FROM "payment_orders" po
               WHERE po."invoice_id" = i."id" AND po."status" IN ('created', 'active') AND po."expires_at" > now()
             )
         )
       LIMIT 25
       FOR UPDATE OF s SKIP LOCKED`
    )

    const out: string[] = []
    for (const s of rows) {
      await client.query(
        `UPDATE "services"
         SET "status" = 'suspended',
             "lifecycle_state" = 'suspended',
             "data_retention_state" = 'suspended',
             "retention_ends_at" = now() + ($2::int * interval '1 day'),
             "suspension_reason_type" = 'billing',
             "updated_at" = now()
         WHERE "id" = $1`,
        [s.id, settings.dataRetentionDays]
      )
      if (s.pterodactyl_server_id && config.PROVISIONING_ENABLED) {
        await client.query(
          `INSERT INTO "provisioning_jobs" ("id", "service_id", "user_id", "kind", "external_id", "plan_id", "location", "pterodactyl_server_id", "status")
           VALUES ($1,$2,$3,'suspend',$4,$5,$6,$7,'pending')
           ON CONFLICT ("external_id") DO NOTHING`,
          [generateId(), s.id, s.user_id, `suspend-${s.id}-${Date.now()}`, s.plan_id, s.location, s.pterodactyl_server_id]
        )
      }
      out.push(s.id)
    }
    return out
  })

  suspendedCount = suspendedIds.length
  await recordWorkerHeartbeat("renewal_scheduler", {
    ok: true,
    durationMs: Date.now() - startedAt,
    processed: invoicesCreated + suspendedCount + walletPaidCount + remindersSent,
    meta: { invoicesCreated, suspendedCount, walletPaidCount, remindersSent },
  })
  if (invoicesCreated > 0 || suspendedCount > 0 || walletPaidCount > 0) {
    await recordAuditLog({
      eventType: "billing.renewal_sweep",
      metadata: { invoicesCreated, suspendedCount, walletPaidCount, remindersSent },
    })
  }
  return { invoicesCreated, suspendedCount, walletPaidCount, remindersSent }
}

export function startRenewalSchedulerLoop(): () => void {
  let stopped = false
  let running = false
  const tick = async () => {
    if (stopped || running) return
    running = true
    try {
      await runRenewalSchedulerSweep()
    } catch (err) {
      console.error("[renewal-scheduler] Sweep failed:", (err as Error).message)
    } finally {
      running = false
    }
  }
  const initial = setTimeout(() => void tick(), 15_000)
  const interval = setInterval(() => void tick(), 5 * 60_000)
  return () => {
    stopped = true
    clearTimeout(initial)
    clearInterval(interval)
  }
}
