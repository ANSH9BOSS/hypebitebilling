import fs from "node:fs"
import path from "node:path"
import { renderDiscordDm, renderEmail } from "../server/notifications/templates.ts"
import { escapeHtml } from "../server/notifications/design.ts"

/**
 * Generates an interactive HTML gallery previewing every Discord embed and transactional
 * email template using realistic, redacted (zero real tokens/secrets) fixture data.
 *
 * Usage:
 *   npx tsx scripts/render-notification-previews.ts [outputDir]
 */
const outDir = path.resolve(process.argv[2] ?? path.join(process.cwd(), "dist-previews"))
fs.mkdirSync(outDir, { recursive: true })

// Copy logo alongside preview so offline browser rendering shows the real silver emblem
const logoSrc = path.join(process.cwd(), "public", "hypebite-logo.png")
if (fs.existsSync(logoSrc)) {
  fs.copyFileSync(logoSrc, path.join(outDir, "hypebite-logo.png"))
}

const NOW = "2026-12-24T15:00:00.000Z"

interface Fixture {
  id: string
  label: string
  eventType: string
  channel: "discord" | "email" | "both"
  payload: Record<string, unknown>
}

const FIXTURES: Fixture[] = [
  {
    id: "verify-email",
    label: "Email Verification",
    eventType: "auth.email_verification",
    channel: "email",
    payload: {
      name: "Aarav Sharma",
      url: "https://billing.hypebite.host/verify-email?token=REDACTED_FOR_PREVIEW",
      expiresHours: 24,
      occurredAt: NOW,
    },
  },
  {
    id: "email-change-confirm",
    label: "Confirm Email Change",
    eventType: "auth.email_verification",
    channel: "email",
    payload: {
      name: "Aarav Sharma",
      isEmailChange: true,
      url: "https://billing.hypebite.host/verify-email?token=REDACTED_FOR_PREVIEW",
      occurredAt: NOW,
    },
  },
  {
    id: "welcome-email",
    label: "Welcome Email",
    eventType: "auth.email_welcome",
    channel: "email",
    payload: {
      name: "Aarav Sharma",
      occurredAt: NOW,
    },
  },
  {
    id: "password-reset-request",
    label: "Password Reset Request",
    eventType: "auth.password_reset_request",
    channel: "email",
    payload: {
      name: "Aarav Sharma",
      url: "https://billing.hypebite.host/reset-password?token=REDACTED_FOR_PREVIEW",
      expiresMinutes: 30,
      occurredAt: NOW,
    },
  },
  {
    id: "discord-linked",
    label: "Welcome DM / Discord Linked",
    eventType: "auth.discord_linked",
    channel: "both",
    payload: {
      email: "aarav.sharma@hypebite.host",
      occurredAt: NOW,
    },
  },
  {
    id: "discord-linked-fallback",
    label: "Discord Linked (DM Blocked Fallback)",
    eventType: "auth.discord_linked",
    channel: "email",
    payload: {
      email: "aarav.sharma@hypebite.host",
      dmFallback: true,
      occurredAt: NOW,
    },
  },
  {
    id: "signin-alert",
    label: "New Sign-in Alert",
    eventType: "auth.signin",
    channel: "both",
    payload: {
      method: "Discord",
      ipAddress: "203.0.113.42",
      occurredAt: NOW,
    },
  },
  {
    id: "signin-fallback",
    label: "Sign-in Alert (DM Blocked Fallback)",
    eventType: "auth.signin",
    channel: "email",
    payload: {
      method: "Email & Password",
      occurredAt: NOW,
      dmFallback: true,
    },
  },
  {
    id: "password-reset-done",
    label: "Password Reset Completed",
    eventType: "auth.password_reset_done",
    channel: "both",
    payload: { occurredAt: NOW },
  },
  {
    id: "email-changed",
    label: "Account Email Changed",
    eventType: "auth.email_changed",
    channel: "both",
    payload: {
      oldEmail: "aarav.old@example.com",
      newEmail: "aarav.sharma@hypebite.host",
      occurredAt: NOW,
    },
  },
  {
    id: "discord-replaced",
    label: "Discord Link Replaced",
    eventType: "auth.discord_replaced",
    channel: "both",
    payload: {
      oldDiscordUsername: "aarav_old",
      newDiscordUsername: "aarav_dev",
      occurredAt: NOW,
    },
  },
  {
    id: "invoice-unpaid",
    label: "Invoice Ready (Unpaid)",
    eventType: "billing.invoice_created",
    channel: "both",
    payload: {
      customerName: "Aarav Sharma",
      invoiceNumber: "HB-1042",
      amountInr: 420,
      serviceName: "Minecraft Budget — Earth",
      dueDate: "2026-12-31",
      occurredAt: NOW,
    },
  },
  {
    id: "invoice-paid",
    label: "Payment Received (Paid)",
    eventType: "billing.invoice_paid",
    channel: "both",
    payload: {
      customerName: "Aarav Sharma",
      invoiceNumber: "HB-1042",
      amountInr: 420,
      serviceName: "Minecraft Budget — Earth",
      paidAt: NOW,
      paymentMethod: "UPI",
      occurredAt: NOW,
    },
  },
  {
    id: "payment-failed",
    label: "Payment Failed",
    eventType: "billing.payment_failed",
    channel: "both",
    payload: {
      customerName: "Aarav Sharma",
      invoiceNumber: "HB-1043",
      amountInr: 1499,
      serviceName: "AMD Ryzen VPS — Mumbai",
      dueDate: "2026-12-31",
      reason: "Transaction declined by issuing bank",
      occurredAt: NOW,
    },
  },
  {
    id: "invoice-refunded",
    label: "Invoice Refunded",
    eventType: "billing.invoice_refunded",
    channel: "both",
    payload: {
      customerName: "Aarav Sharma",
      invoiceNumber: "HB-1039",
      amountInr: 125000,
      serviceName: "Dedicated Infrastructure Cluster — Delhi NCR",
      refundedAt: NOW,
      referenceId: "RFND-884102",
      occurredAt: NOW,
    },
  },
  {
    id: "service-activated",
    label: "Service Activated",
    eventType: "hosting.service_activated",
    channel: "both",
    payload: {
      customerName: "Aarav Sharma",
      serviceId: "srv-8f21a9",
      serviceName: "Minecraft Premium — Neptune (16 GB)",
      nodeLocation: "Mumbai",
      nextDueDate: "2027-01-24",
      occurredAt: NOW,
    },
  },
  {
    id: "service-suspended",
    label: "Service Suspended",
    eventType: "hosting.service_suspended",
    channel: "both",
    payload: {
      customerName: "Aarav Sharma",
      serviceId: "srv-8f21a9",
      serviceName: "Minecraft Premium — Neptune (16 GB)",
      reason: "Overdue invoice HB-1042",
      occurredAt: NOW,
    },
  },
  {
    id: "edge-long-names",
    label: "Edge Case: Long Customer & Plan Names",
    eventType: "billing.invoice_created",
    channel: "both",
    payload: {
      customerName: "VenkatanarasimharajuvaripetaSubramanyam-Chakravarthy",
      invoiceNumber: "HB-900421",
      amountInr: 1250000.5,
      serviceName: "Enterprise High-Frequency Modded Minecraft Network Cluster — Black Hole (32 GB) — Delhi NCR / Mumbai Redundant Node",
      dueDate: "2027-01-15",
      occurredAt: NOW,
    },
  },
  {
    id: "edge-missing-optional",
    label: "Edge Case: Missing Optional Fields",
    eventType: "auth.signin",
    channel: "both",
    payload: {
      occurredAt: NOW,
    },
  },
]

function renderDiscordCardHtml(eventType: string, payload: Record<string, unknown>): string {
  const dm = renderDiscordDm(eventType, payload)
  const embed = dm.embeds[0]
  const hex = `#${embed.color.toString(16).padStart(6, "0")}`
  const descHtml = escapeHtml(embed.description).replace(
    /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
    '<a href="$2" style="color:#00a8fc;text-decoration:none;word-break:break-all;">$1</a>'
  )
  const fieldsHtml = (embed.fields ?? [])
    .map(
      (f) =>
        `<div class="dc-field ${f.inline ? "dc-inline" : "dc-full"}">
          <div class="dc-field-name">${escapeHtml(f.name)}</div>
          <div class="dc-field-val">${escapeHtml(f.value)}</div>
        </div>`
    )
    .join("")
  const btn = dm.components?.[0]?.components?.[0]
  const btnHtml = btn
    ? `<a class="dc-btn" href="${escapeHtml(btn.url)}">${escapeHtml(btn.label)} ↗</a>`
    : ""

  return `<div class="dc-wrap">
    <div class="dc-embed" style="border-left-color:${hex};">
      <div class="dc-embed-main">
        <div class="dc-embed-content">
          <div class="dc-title">${escapeHtml(embed.title)}</div>
          <div class="dc-desc">${descHtml}</div>
          ${fieldsHtml ? `<div class="dc-fields">${fieldsHtml}</div>` : ""}
          <div class="dc-footer">${escapeHtml(embed.footer?.text ?? "HypeBite")} • ${escapeHtml(embed.timestamp ?? "")}</div>
        </div>
        ${embed.thumbnail ? `<img class="dc-thumb" src="./hypebite-logo.png" alt="HypeBite" />` : ""}
      </div>
    </div>
    ${btnHtml ? `<div class="dc-actions">${btnHtml}</div>` : ""}
  </div>`
}

const sections: string[] = []
for (const fix of FIXTURES) {
  const email = fix.channel === "email" || fix.channel === "both" ? renderEmail(fix.eventType, fix.payload) : null
  const discordHtml = fix.channel === "discord" || fix.channel === "both" ? renderDiscordCardHtml(fix.eventType, fix.payload) : null

  const emailLocalHtml = email
    ? email.html.replaceAll("https://billing.hypebite.host/hypebite-logo.png", "./hypebite-logo.png")
    : ""
  const emailDarkHtml = email
    ? emailLocalHtml.replace(
        "<style>",
        `<style>
      body, .hb-outer { background-color: #09090b !important; color: #d4d4d8 !important; }
      .hb-card { background-color: #141417 !important; border-color: #27272a !important; }
      .hb-wordmark, .hb-h1, .hb-row-value { color: #f4f4f5 !important; }
      .hb-body { color: #d4d4d8 !important; }
      .hb-muted, .hb-row-label { color: #a1a1aa !important; }
      .hb-subtle { color: #71717a !important; }
      .hb-link { color: #e4e4e7 !important; }
      .hb-panel { background-color: #1c1c21 !important; border-color: #2e2e35 !important; }
      .hb-row-divider { border-top-color: #2e2e35 !important; }
      .hb-hr { border-top-color: #27272a !important; }
      .hb-btn { background-color: #f4f4f5 !important; }
      .hb-btn-link { color: #09090b !important; }
      .hb-badge-neutral { background-color: #27272a !important; color: #e4e4e7 !important; border-color: #3f3f46 !important; }
      .hb-badge-success, .hb-notice-success { background-color: #052e16 !important; color: #86efac !important; border-color: #14532d !important; }
      .hb-badge-warning, .hb-notice-warning { background-color: #3b2206 !important; color: #fcd34d !important; border-color: #78350f !important; }
      .hb-badge-danger, .hb-notice-danger { background-color: #3b0a0a !important; color: #fca5a5 !important; border-color: #7f1d1d !important; }
      .hb-badge-info, .hb-notice-info { background-color: #082f49 !important; color: #7dd3fc !important; border-color: #0c4a6e !important; }`
      )
    : ""
  const emailNoImgHtml = email ? emailLocalHtml.replaceAll('src="./hypebite-logo.png"', 'src=""') : ""

  if (email) {
    fs.writeFileSync(path.join(outDir, `email-${fix.id}-light.html`), emailLocalHtml, "utf8")
    fs.writeFileSync(path.join(outDir, `email-${fix.id}-dark.html`), emailDarkHtml, "utf8")
    fs.writeFileSync(path.join(outDir, `email-${fix.id}-noimg.html`), emailNoImgHtml, "utf8")
    fs.writeFileSync(path.join(outDir, `email-${fix.id}.txt`), email.text, "utf8")
  }

  sections.push(`<section class="fixture" id="${fix.id}">
    <div class="fixture-head">
      <h2>${escapeHtml(fix.label)}</h2>
      <code>${escapeHtml(fix.eventType)}</code>
    </div>
    ${discordHtml ? `<div class="block"><div class="block-label">Discord DM (Dark Mode)</div>${discordHtml}</div>` : ""}
    ${
      email
        ? `<div class="block">
            <div class="block-label">Email — Subject: <strong>${escapeHtml(email.subject)}</strong> · Preheader: <span>${escapeHtml(email.preheader)}</span></div>
            <div class="email-grid">
              <div class="frame-box"><div class="frame-tag">Light Mode</div><iframe loading="lazy" src="./email-${fix.id}-light.html"></iframe></div>
              <div class="frame-box"><div class="frame-tag">Dark Mode</div><iframe loading="lazy" src="./email-${fix.id}-dark.html"></iframe></div>
              <div class="frame-box"><div class="frame-tag">Images Off</div><iframe loading="lazy" src="./email-${fix.id}-noimg.html"></iframe></div>
            </div>
            <details class="plain-text"><summary>Plain-text version</summary><pre>${escapeHtml(email.text)}</pre></details>
          </div>`
        : ""
    }
  </section>`)
}

const galleryHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>HypeBite Notification Previews</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #09090b; color: #f4f4f5; }
    header { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 24px; background: rgba(9,9,9,0.92); backdrop-filter: blur(8px); border-bottom: 1px solid #27272a; }
    header h1 { margin: 0; font-size: 16px; font-weight: 700; }
    .controls button { background: #18181b; color: #e4e4e7; border: 1px solid #3f3f46; padding: 6px 12px; border-radius: 8px; cursor: pointer; font-size: 12px; font-weight: 600; }
    .controls button.active { background: #f4f4f5; color: #09090b; border-color: #f4f4f5; }
    main { max-width: 1400px; margin: 0 auto; padding: 24px; }
    .fixture { background: #121215; border: 1px solid #27272a; border-radius: 14px; padding: 20px; margin-bottom: 24px; }
    .fixture-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    .fixture-head h2 { margin: 0; font-size: 17px; }
    .fixture-head code { font-size: 12px; color: #a1a1aa; background: #1c1c21; padding: 4px 8px; border-radius: 6px; }
    .block { margin-top: 14px; }
    .block-label { font-size: 12px; color: #a1a1aa; margin-bottom: 10px; }
    .block-label strong { color: #f4f4f5; }
    .dc-wrap { background: #313338; border-radius: 12px; padding: 16px; max-width: 560px; }
    body.mobile .dc-wrap { max-width: 375px; }
    .dc-embed { background: #2b2d31; border-left: 4px solid #a1a1aa; border-radius: 4px; padding: 14px 16px; }
    .dc-embed-main { display: flex; gap: 16px; align-items: flex-start; }
    .dc-embed-content { flex: 1; min-width: 0; }
    .dc-title { color: #f2f3f5; font-size: 15px; font-weight: 700; margin-bottom: 6px; word-break: break-word; }
    .dc-desc { color: #dbdee1; font-size: 13.5px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
    .dc-fields { display: flex; flex-wrap: wrap; gap: 10px 14px; margin-top: 12px; }
    .dc-field-name { color: #f2f3f5; font-size: 12px; font-weight: 700; margin-bottom: 2px; }
    .dc-field-val { color: #dbdee1; font-size: 13px; word-break: break-word; }
    .dc-inline { min-width: 120px; flex: 1 1 30%; }
    .dc-full { flex: 1 1 100%; }
    .dc-thumb { width: 56px; height: 56px; border-radius: 8px; background: #09090b; object-fit: contain; flex-shrink: 0; padding: 4px; }
    .dc-footer { margin-top: 12px; font-size: 11px; color: #949ba4; }
    .dc-actions { margin-top: 8px; }
    .dc-btn { display: inline-block; background: #4e5058; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 600; padding: 7px 14px; border-radius: 4px; }
    .email-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 1100px) { .email-grid { grid-template-columns: 1fr; } }
    body.mobile .email-grid { grid-template-columns: repeat(3, 375px); overflow-x: auto; }
    .frame-box { border: 1px solid #27272a; border-radius: 10px; overflow: hidden; background: #18181b; }
    .frame-tag { font-size: 11px; font-weight: 600; color: #a1a1aa; padding: 6px 10px; border-bottom: 1px solid #27272a; }
    iframe { display: block; width: 100%; height: 540px; border: 0; background: #fff; }
    details.plain-text { margin-top: 10px; border: 1px solid #27272a; border-radius: 8px; background: #0f0f12; padding: 8px 12px; }
    details.plain-text summary { cursor: pointer; font-size: 12px; color: #a1a1aa; }
    details.plain-text pre { font-size: 12px; color: #d4d4d8; white-space: pre-wrap; margin: 10px 0 4px; }
  </style>
</head>
<body>
  <header>
    <h1>HypeBite Notification Previews (${FIXTURES.length} fixtures · redacted data)</h1>
    <div class="controls">
      <button id="btn-desktop" class="active" onclick="document.body.classList.remove('mobile');this.classList.add('active');document.getElementById('btn-mobile').classList.remove('active')">Desktop</button>
      <button id="btn-mobile" onclick="document.body.classList.add('mobile');this.classList.add('active');document.getElementById('btn-desktop').classList.remove('active')">Mobile (375px)</button>
    </div>
  </header>
  <main>
    ${sections.join("\n")}
  </main>
</body>
</html>`

fs.writeFileSync(path.join(outDir, "index.html"), galleryHtml, "utf8")
console.log(`Rendered ${FIXTURES.length} notification preview fixtures to ${path.join(outDir, "index.html")}`)
