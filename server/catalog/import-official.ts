import { getOfficialCatalogBundle } from "./authoritative.ts"
import { getPool, withTransaction } from "../db/pool.ts"
import { generateId } from "../lib/security.ts"

export interface CatalogImportSummary {
  minecraftPlans: number
  hourlyLabPresets: number
  discordBotPlans: number
  vpsCategories: number
  gamesCount: number
  gamePlans: number
  totalInsertedOrPresent: number
}

function parseLeadingNumber(label: string, fallback = 1): number {
  const m = label.match(/(\d+(?:\.\d+)?)/)
  return m ? Number(m[1]) : fallback
}

/**
 * Idempotently imports the complete official HypeBite catalog into PostgreSQL
 * preserving existing plan IDs, specs, and integer-paise prices.
 */
export async function importOfficialCatalogIntoDb(
  actorUserId: string | null = null,
  overwriteExisting = false
): Promise<CatalogImportSummary> {
  const bundle = getOfficialCatalogBundle()
  const conflictClause = overwriteExisting
    ? `DO UPDATE SET
         "name"=EXCLUDED."name","weekly_paise"=EXCLUDED."weekly_paise","monthly_paise"=EXCLUDED."monthly_paise",
         "yearly_paise"=EXCLUDED."yearly_paise","hourly_rate_per_gb_paise"=EXCLUDED."hourly_rate_per_gb_paise",
         "ram_gb"=EXCLUDED."ram_gb","cpu_percent"=EXCLUDED."cpu_percent","storage_gb"=EXCLUDED."storage_gb",
         "backups"=EXCLUDED."backups","databases"=EXCLUDED."databases","ports"=EXCLUDED."ports",
         "specs_json"=EXCLUDED."specs_json","updated_at"=now()`
    : `DO NOTHING`

  let mcCount = 0
  let hourlyCount = 0
  let botCount = 0
  let vpsCount = 0
  let gamePlanCount = 0

  await withTransaction(async (client) => {
    // 1. 36 recurring Minecraft plans
    for (let i = 0; i < bundle.minecraftPlans.length; i++) {
      const p = bundle.minecraftPlans[i]
      await client.query(
        `INSERT INTO "catalog_plans" (
           "plan_id","slug","category_id","product_kind","tier","name","description","ram_gb","cpu_percent",
           "storage_gb","backups","databases","ports","weekly_paise","monthly_paise","yearly_paise",
           "status","display_order","specs_json","updated_by_user_id"
         ) VALUES ($1,$2,'cat-minecraft','minecraft',$3,$4,$5,$6,100,10,2,1,1,$7,$8,$9,'published',$10,$11::jsonb,$12)
         ON CONFLICT ("plan_id") ${conflictClause}`,
        [
          p.id, p.id, p.tier, `${p.tier.toUpperCase()} — ${p.name}`, `${p.ramGb} GB RAM Minecraft plan (${p.tier})`,
          p.ramGb, p.weeklyPaise, p.monthlyPaise, p.yearlyPaise, i + 1, JSON.stringify(p), actorUserId,
        ]
      )
      mcCount++
    }

    // 2. 36 Hourly Lab presets
    for (let i = 0; i < bundle.hourlyLabPresets.length; i++) {
      const h = bundle.hourlyLabPresets[i]
      const hourlyRate = h.tier === "premium" ? 300 : h.tier === "standard" ? 200 : 100
      await client.query(
        `INSERT INTO "catalog_plans" (
           "plan_id","slug","category_id","product_kind","tier","name","description","ram_gb",
           "hourly_rate_per_gb_paise","pricing_model","status","display_order","specs_json","updated_by_user_id"
         ) VALUES ($1,$2,'cat-hourly-lab','hourly-lab',$3,$4,$5,$6,$7,'per_gb_hour','published',$8,$9::jsonb,$10)
         ON CONFLICT ("plan_id") ${conflictClause}`,
        [
          h.id, h.id, h.tier, `${h.tier.toUpperCase()} Lab — ${h.name} (${h.ramGb} GB)`,
          `Hourly testing lab preset (${h.ramGb} GB RAM, 24h max ${h.total24hPaise / 100} INR)`,
          h.ramGb, hourlyRate, i + 1, JSON.stringify(h), actorUserId,
        ]
      )
      hourlyCount++
    }

    // 3. 4 Discord Bot Hosting plans
    for (let i = 0; i < bundle.discordBotPlans.length; i++) {
      const b = bundle.discordBotPlans[i]
      const ramGb = parseLeadingNumber(b.ramLabel, 1)
      const cpuPct = parseLeadingNumber(b.cpuLabel, 100)
      const storageGb = parseLeadingNumber(b.storageLabel, 5)
      await client.query(
        `INSERT INTO "catalog_plans" (
           "plan_id","slug","category_id","product_kind","name","description","ram_gb","cpu_percent",
           "storage_gb","backups","databases","ports","weekly_paise","monthly_paise","yearly_paise",
           "status","display_order","specs_json","updated_by_user_id"
         ) VALUES ($1,$2,'cat-discord-bot','discord-bot',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'published',$14,$15::jsonb,$16)
         ON CONFLICT ("plan_id") ${conflictClause}`,
        [
          b.id, b.id, `Discord Bot — ${b.name}`, `${b.ramLabel} RAM · ${b.cpuLabel} · ${b.storageLabel}`,
          ramGb, Math.round(cpuPct), storageGb, b.backups, b.databases, 1 + b.extraPorts,
          b.weeklyPaise, b.monthlyPaise, b.yearlyPaise, i + 1, JSON.stringify(b), actorUserId,
        ]
      )
      botCount++
    }

    // 4. 3 VPS categories + Custom VDS inquiry entry
    for (let i = 0; i < bundle.vpsPlatforms.length; i++) {
      const v = bundle.vpsPlatforms[i]
      await client.query(
        `INSERT INTO "catalog_plans" (
           "plan_id","slug","category_id","product_kind","tier","name","description","monthly_paise",
           "pricing_model","status","display_order","specs_json","updated_by_user_id"
         ) VALUES ($1,$2,'cat-vps','vps',$3,$4,$5,$6,'inquiry','published',$7,$8::jsonb,$9)
         ON CONFLICT ("plan_id") ${conflictClause}`,
        [
          `vps-${v.id}`, `vps-${v.id}`, v.category, v.name, v.description,
          v.startingPaise, i + 1, JSON.stringify(v), actorUserId,
        ]
      )
      vpsCount++
    }
    await client.query(
      `INSERT INTO "catalog_plans" (
         "plan_id","slug","category_id","product_kind","name","description","pricing_model","status","display_order","updated_by_user_id"
       ) VALUES ('vds-custom','vds-custom','cat-vds','vds','Custom VDS','Dedicated resources scoped on Discord','inquiry','published',99,$1)
       ON CONFLICT ("plan_id") DO NOTHING`,
      [actorUserId]
    )

    // 5. All 91 Game Server plans across all 15 supported games
    for (const g of bundle.games) {
      for (let i = 0; i < (g.plans?.length ?? 0); i++) {
        const gp = g.plans[i]
        await client.query(
          `INSERT INTO "catalog_plans" (
             "plan_id","slug","category_id","product_kind","subcategory","name","description",
             "ram_gb","cpu_percent","storage_gb","backups","databases","ports",
             "monthly_paise","status","display_order","specs_json","updated_by_user_id"
           ) VALUES ($1,$2,'cat-games','game',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'published',$13,$14::jsonb,$15)
           ON CONFLICT ("plan_id") ${conflictClause}`,
          [
            gp.id, gp.id, g.slug, `${g.name} — ${gp.name}`, `${g.name} hosting plan (${gp.ramGb} GB RAM)`,
            gp.ramGb, gp.cpuPercent, gp.storageGb, gp.backups, gp.databases ?? 0, gp.ports,
            gp.monthlyPaise, i + 1, JSON.stringify(gp), actorUserId,
          ]
        )
        gamePlanCount++
      }
    }

    await client.query(
      `INSERT INTO "catalog_change_history" ("id","entity_type","entity_id","action","actor_user_id","reason","affected_count")
       VALUES ($1,'catalog','official-import','import',$2,'Imported official HypeBite catalog into PostgreSQL',$3)`,
      [generateId(), actorUserId, mcCount + hourlyCount + botCount + vpsCount + gamePlanCount + 1]
    )
  })

  return {
    minecraftPlans: mcCount,
    hourlyLabPresets: hourlyCount,
    discordBotPlans: botCount,
    vpsCategories: vpsCount,
    gamesCount: bundle.games.length,
    gamePlans: gamePlanCount,
    totalInsertedOrPresent: mcCount + hourlyCount + botCount + vpsCount + gamePlanCount + 1,
  }
}

export async function recordCatalogHistory(input: {
  entityType: string
  entityId: string
  action: string
  actorUserId?: string | null
  reason?: string
  previousJson?: unknown
  updatedJson?: unknown
  affectedCount?: number
}) {
  await getPool().query(
    `INSERT INTO "catalog_change_history" (
       "id","entity_type","entity_id","action","actor_user_id","reason","previous_json","updated_json","affected_count"
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9)`,
    [
      generateId(),
      input.entityType,
      input.entityId,
      input.action,
      input.actorUserId ?? null,
      (input.reason ?? "").slice(0, 240),
      input.previousJson !== undefined ? JSON.stringify(input.previousJson) : null,
      input.updatedJson !== undefined ? JSON.stringify(input.updatedJson) : null,
      input.affectedCount ?? 1,
    ]
  )
}
