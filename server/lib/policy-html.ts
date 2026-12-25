import fs from "node:fs"
import path from "node:path"
import { getPool } from "../db/pool.ts"
import { escapeHtml } from "../notifications/design.ts"
import { PUBLIC_MAILBOXES, PUBLIC_POLICY_SLUGS, type PolicySection } from "../routes/policies.ts"

const CRAWLABLE_PATHS = new Set<string>([...PUBLIC_POLICY_SLUGS.map((s) => `/${s}`), "/pricing"])

export function isCrawlablePolicyOrPricingPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/"
  return CRAWLABLE_PATHS.has(normalized)
}

function fmtInr(paise: number | null | undefined): string {
  if (typeof paise !== "number" || !Number.isFinite(paise)) return "Custom quote"
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

function renderPolicyNoscript(title: string, subtitle: string, sections: PolicySection[], slug: string): string {
  const bodySections = sections
    .map((sec) => {
      const bullets = Array.isArray(sec.bullets) && sec.bullets.length
        ? `<ul>${sec.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>`
        : ""
      const callout = sec.callout ? `<p><strong>${escapeHtml(sec.callout)}</strong></p>` : ""
      return `<section><h2>${escapeHtml(sec.heading)}</h2><p>${escapeHtml(sec.body)}</p>${bullets}${callout}</section>`
    })
    .join("")

  const mailboxBlock =
    slug === "contact"
      ? `<section><h2>Email Addresses</h2><ul>${PUBLIC_MAILBOXES.map((m) => `<li>${escapeHtml(m.label)}: <a href="mailto:${escapeHtml(m.email)}">${escapeHtml(m.email)}</a></li>`).join("")}</ul></section>`
      : ""

  const nav = `<nav><a href="/">Home</a> | <a href="/pricing">Pricing</a> | <a href="/contact">Contact Us</a> | <a href="/terms">Terms &amp; Conditions</a> | <a href="/refund-policy">Refunds &amp; Cancellations</a> | <a href="/privacy">Privacy Policy</a> | <a href="/delivery-policy">Service Delivery Policy</a></nav>`

  return `<main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p>${mailboxBlock}${bodySections}${nav}</main>`
}

/**
 * Returns HTTP-200 SPA HTML enriched with accurate <title>, <meta name="description">,
 * and a non-JS <noscript> fallback for Cashfree and search verification crawlers.
 */
export async function renderEnrichedPolicyHtml(distDir: string, pathname: string): Promise<string> {
  const baseHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf8")
  const normalized = pathname.replace(/\/+$/, "") || "/"
  const slug = normalized.slice(1)

  let title = "HypeBite Hosting"
  let description = "HypeBite Hosting — Minecraft, Game, Discord Bot, VPS & VDS Hosting in India."
  let noscriptHtml = ""

  try {
    if (slug === "pricing") {
      title = "Hosting Plans & INR Pricing — HypeBite Hosting"
      description = "Published INR (₹) pricing for Minecraft, Hourly Testing Lab, Discord Bot, Game Server, VPS, and Custom VDS hosting at HypeBite Hosting."
      const { rows } = await getPool().query<{
        name: string
        product_kind: string
        ram_gb: string | null
        monthly_paise: number | null
        weekly_paise: number | null
        yearly_paise: number | null
        hourly_rate_per_gb_paise: number | null
      }>(
        `SELECT "name", "product_kind", "ram_gb", "monthly_paise", "weekly_paise", "yearly_paise", "hourly_rate_per_gb_paise"
         FROM "catalog_plans"
         WHERE "status" = 'published' AND "visibility" = 'public'
         ORDER BY "product_kind", "display_order", "monthly_paise" ASC NULLS LAST
         LIMIT 200`
      )
      const list = rows
        .map((r) => {
          const price = r.hourly_rate_per_gb_paise
            ? `${fmtInr(r.hourly_rate_per_gb_paise)}/GB/hr`
            : r.monthly_paise
              ? `${fmtInr(r.monthly_paise)}/month`
              : "Custom quote on Discord"
          const ram = r.ram_gb ? ` (${Number(r.ram_gb)} GB RAM)` : ""
          return `<li>${escapeHtml(r.name)}${escapeHtml(ram)} — ${escapeHtml(price)}</li>`
        })
        .join("")
      noscriptHtml = `<main><h1>HypeBite Hosting Plans &amp; Pricing (INR)</h1><p>All prices listed in Indian Rupees (₹).</p><ul>${list}</ul><nav><a href="/contact">Contact Us</a> | <a href="/terms">Terms</a> | <a href="/refund-policy">Refunds</a> | <a href="/privacy">Privacy</a> | <a href="/delivery-policy">Service Delivery</a></nav></main>`
    } else {
      const { rows } = await getPool().query<{
        title: string
        subtitle: string
        meta_description: string
        sections_json: PolicySection[]
      }>(
        `SELECT "title", "subtitle", "meta_description", "sections_json"
         FROM "policy_pages"
         WHERE "slug" = $1 AND "status" = 'published'
         LIMIT 1`,
        [slug]
      )
      if (rows[0]) {
        title = `${rows[0].title} — HypeBite Hosting`
        description = rows[0].meta_description || rows[0].subtitle || description
        noscriptHtml = renderPolicyNoscript(
          rows[0].title,
          rows[0].subtitle,
          Array.isArray(rows[0].sections_json) ? rows[0].sections_json : [],
          slug
        )
      }
    }
  } catch {
    // Fall back safely to unmodified SPA HTML if DB is temporarily unavailable
    return baseHtml
  }

  let html = baseHtml.replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(title)}</title>`)
  if (/<meta\s+name="description"/i.test(html)) {
    html = html.replace(
      /<meta\s+name="description"[^>]*>/i,
      `<meta name="description" content="${escapeHtml(description)}" />`
    )
  } else {
    html = html.replace("</head>", `  <meta name="description" content="${escapeHtml(description)}" />\n</head>`)
  }
  if (noscriptHtml) {
    html = html.replace("</body>", `  <noscript>${noscriptHtml}</noscript>\n</body>`)
  }
  return html
}
