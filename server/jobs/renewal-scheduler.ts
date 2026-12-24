import { config } from "../config.ts"
import { withTransaction } from "../db/pool.ts"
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
export async function runRenewalSchedulerSweep(): Promise<{ invoicesCreated: number; suspendedCount: number }> {
  let invoicesCreated = 0
  let suspendedCount = 0

  // 1. Issue renewal invoices 7 days before renewal_at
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
         AND s."renewal_at" <= now() + interval '7 days'
       LIMIT 50
       FOR UPDATE OF s SKIP LOCKED`
    )

    const created: string[] = []
    for (const s of rows) {
      const periodKey = buildBillingPeriodKey(new Date(s.renewal_at), s.billing_cycle)
      const seqRes = await client.query<{ num: string }>(`SELECT nextval('invoice_number_seq')::text AS num`)
      const invoiceId = generateId()
      const invoiceNumber = `HB-${seqRes.rows[0].num}`
      const graceHours = config.RENEWAL_GRACE_HOURS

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
          JSON.stringify([
            {
              description: `${s.service_name} — Renewal`,
              detail: `${s.billing_cycle || "monthly"} billing · ${s.location}`,
              amountPaise: s.renewal_price_paise,
            },
          ]),
          s.renewal_price_paise,
          s.email,
          s.name,
          s.renewal_at,
        ]
      )

      if (inserted.rows.length > 0) {
        created.push(invoiceId)
        const graceUntil = new Date(new Date(s.renewal_at).getTime() + graceHours * 60 * 60 * 1000)
        await client.query(`UPDATE "services" SET "grace_until" = $2, "updated_at" = now() WHERE "id" = $1`, [
          s.id,
          graceUntil,
        ])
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

  // 2. Grace-period expiry: mark eligible overdue services suspended (NEVER auto-terminate!)
  const suspendedIds = await withTransaction(async (client) => {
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
      await client.query(`UPDATE "services" SET "status" = 'suspended', "updated_at" = now() WHERE "id" = $1`, [s.id])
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
  if (invoicesCreated > 0 || suspendedCount > 0) {
    await recordAuditLog({
      eventType: "billing.renewal_sweep",
      metadata: { invoicesCreated, suspendedCount },
    })
  }
  return { invoicesCreated, suspendedCount }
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
