import {
  BRAND,
  DISCORD_LIMITS,
  EMAIL_PALETTE,
  TONE_STYLES,
  billingUrl,
  escapeHtml,
  formatDateOnly,
  formatExpiryLabel,
  formatInr,
  formatUtcTimestamp,
  getLogoUrl,
  neutralizeDiscordMentions,
  pickText,
  safeDiscordFieldValue,
  sanitizeHeaderText,
  sanitizeHttpUrl,
  truncate,
  type NotificationTone,
} from "./design.ts"

export type NotificationDomain = "auth" | "billing" | "hosting" | "support"
export type NotificationChannel = "discord_dm" | "email"

export interface DiscordEmbedField {
  name: string
  value: string
  inline?: boolean
}

export interface DiscordLinkButtonComponent {
  type: 1
  components: Array<{
    type: 2
    style: 5
    label: string
    url: string
  }>
}

export interface DiscordEmbedPayload {
  content?: string
  allowed_mentions: { parse: [] }
  embeds: Array<{
    title: string
    description: string
    color: number
    thumbnail?: { url: string }
    fields?: DiscordEmbedField[]
    footer?: { text: string }
    timestamp?: string
  }>
  components?: DiscordLinkButtonComponent[]
}

export interface EmailMessagePayload {
  subject: string
  preheader: string
  text: string
  html: string
}

interface SummaryRow {
  label: string
  value: string
  monospace?: boolean
}

interface EmailLayoutOptions {
  tone: NotificationTone
  statusLabel?: string
  preheader: string
  heading: string
  greeting?: string
  paragraphs: string[]
  notice?: {
    tone: NotificationTone
    text: string
  }
  rows?: SummaryRow[]
  cta?: {
    label: string
    url: string
    showCopyLink?: boolean
  }
  secondaryLinks?: Array<{ label: string; url: string }>
  footerNote?: string
  supportEmail?: string
}

function buildDiscordEmbed(options: {
  tone: NotificationTone
  title: string
  description: string
  fields?: DiscordEmbedField[]
  footerText?: string
  timestamp: string
  action?: { label: string; url: string }
  actions?: Array<{ label: string; url: string }>
  includeThumbnail?: boolean
}): DiscordEmbedPayload {
  const toneStyle = TONE_STYLES[options.tone]
  const safeFields = (options.fields ?? [])
    .filter((field) => field.name.trim().length > 0 && field.value.trim().length > 0)
    .slice(0, DISCORD_LIMITS.fields)
    .map((field) => ({
      name: truncate(field.name, DISCORD_LIMITS.fieldName, "Detail"),
      value: safeDiscordFieldValue(field.value, "—"),
      ...(typeof field.inline === "boolean" ? { inline: field.inline } : {}),
    }))

  const rawActions = options.actions && options.actions.length > 0 ? options.actions : options.action ? [options.action] : []
  const safeActions = rawActions
    .filter((a) => a.url && a.url.length <= DISCORD_LIMITS.buttonUrl)
    .slice(0, 5)
    .map((a) => ({
      label: truncate(a.label, DISCORD_LIMITS.buttonLabel, "Open HypeBite"),
      url: sanitizeHttpUrl(a.url, billingUrl("/dashboard")),
    }))

  // Include a readable fallback link inside the embed description for primary action.
  const actionLine = safeActions[0] ? `\n\n${safeActions[0].label}: [${safeActions[0].url}](${safeActions[0].url})` : ""
  const description = truncate(
    neutralizeDiscordMentions(options.description + actionLine),
    DISCORD_LIMITS.description,
    "Open your HypeBite account for details."
  )

  const payload: DiscordEmbedPayload = {
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: truncate(neutralizeDiscordMentions(options.title), DISCORD_LIMITS.title, BRAND.name),
        description,
        color: toneStyle.discordColor,
        ...(options.includeThumbnail === false ? {} : { thumbnail: { url: getLogoUrl() } }),
        ...(safeFields.length > 0 ? { fields: safeFields } : {}),
        footer: {
          text: truncate(options.footerText ?? BRAND.name, DISCORD_LIMITS.footerText, BRAND.name),
        },
        timestamp: options.timestamp,
      },
    ],
  }

  if (safeActions.length > 0) {
    payload.components = [
      {
        type: 1,
        components: safeActions.map((safeAction) => ({
          type: 2,
          style: 5,
          label: safeAction.label,
          url: safeAction.url,
        })),
      },
    ]
  }

  return payload
}

function buildEmailHtml(options: EmailLayoutOptions): string {
  const toneStyle = TONE_STYLES[options.tone]
  const light = EMAIL_PALETTE.light
  const dark = EMAIL_PALETTE.dark
  const logoUrl = getLogoUrl()
  const securityUrl = billingUrl("/account/security")
  const supportEmail = options.supportEmail ?? BRAND.supportEmail
  const safePreheader = escapeHtml(truncate(options.preheader, 180, options.heading))
  const preheaderPad = "&nbsp;&zwnj;".repeat(28)

  const statusBadgeHtml = options.statusLabel
    ? `<div style="margin:0 0 14px;">
         <span class="hb-badge hb-badge-${options.tone}" style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;background-color:${toneStyle.badgeBgLight};color:${toneStyle.badgeTextLight};border:1px solid ${toneStyle.badgeBorderLight};">
           ${escapeHtml(options.statusLabel)}
         </span>
       </div>`
    : ""

  const greetingHtml = options.greeting
    ? `<p class="hb-body" style="margin:0 0 12px;font-size:15px;line-height:1.6;color:${light.body};">${escapeHtml(options.greeting)}</p>`
    : ""

  const paragraphsHtml = options.paragraphs
    .filter((p) => p.trim().length > 0)
    .map(
      (p) =>
        `<p class="hb-body" style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${light.body};">${escapeHtml(p)}</p>`
    )
    .join("")

  const noticeHtml = options.notice
    ? (() => {
        const ns = TONE_STYLES[options.notice.tone]
        return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0 18px;border-collapse:collapse;">
          <tr>
            <td class="hb-notice-${options.notice.tone}" style="padding:12px 14px;border-radius:10px;background-color:${ns.badgeBgLight};border:1px solid ${ns.badgeBorderLight};color:${ns.badgeTextLight};font-size:13.5px;line-height:1.5;">
              ${escapeHtml(options.notice.text)}
            </td>
          </tr>
        </table>`
      })()
    : ""

  const rowsHtml =
    options.rows && options.rows.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="hb-panel" style="margin:18px 0 20px;border-collapse:separate;border-spacing:0;background-color:${light.panelBg};border:1px solid ${light.panelBorder};border-radius:12px;">
          ${options.rows
            .map((row, idx) => {
              const borderStyle =
                idx === 0 ? "" : `border-top:1px solid ${light.panelBorder};`
              const fontFamily = row.monospace
                ? "ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace"
                : "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
              return `<tr>
                <td class="hb-row-label${idx > 0 ? " hb-row-divider" : ""}" style="padding:11px 16px;font-size:13px;line-height:1.4;color:${light.muted};${borderStyle}vertical-align:top;width:42%;">${escapeHtml(row.label)}</td>
                <td class="hb-row-value${idx > 0 ? " hb-row-divider" : ""}" style="padding:11px 16px;font-size:13.5px;line-height:1.4;font-weight:600;color:${light.heading};font-family:${fontFamily};text-align:right;word-break:break-word;${borderStyle}vertical-align:top;">${escapeHtml(row.value)}</td>
              </tr>`
            })
            .join("")}
        </table>`
      : ""

  const ctaHtml = options.cta
    ? (() => {
        const safeUrl = sanitizeHttpUrl(options.cta.url, billingUrl("/dashboard"))
        const btnBg =
          options.tone === "danger" || options.tone === "success"
            ? options.tone === "danger"
              ? "#dc2626"
              : "#15803d"
            : light.buttonBg
        const btnText = "#ffffff"
        const btnClass =
          options.tone === "danger" || options.tone === "success"
            ? "hb-btn-accent"
            : "hb-btn"
        const copyLinkHtml = options.cta.showCopyLink
          ? `<p class="hb-muted" style="margin:14px 0 0;font-size:12px;line-height:1.5;color:${light.muted};word-break:break-all;">
               If the button does not work, copy and paste this link into your browser:<br />
               <a href="${escapeHtml(safeUrl)}" class="hb-link" style="color:${light.link};text-decoration:underline;word-break:break-all;">${escapeHtml(safeUrl)}</a>
             </p>`
          : ""
        return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:22px 0 4px;">
          <tr>
            <td style="border-radius:10px;background-color:${btnBg};" class="${btnClass}">
              <a href="${escapeHtml(safeUrl)}" class="${btnClass}-link" style="display:inline-block;padding:12px 22px;font-size:14.5px;font-weight:600;line-height:1.2;color:${btnText};text-decoration:none;border-radius:10px;">
                ${escapeHtml(options.cta.label)}
              </a>
            </td>
          </tr>
        </table>${copyLinkHtml}`
      })()
    : ""

  const secondaryLinksHtml =
    options.secondaryLinks && options.secondaryLinks.length > 0
      ? `<p class="hb-muted" style="margin:14px 0 0;font-size:13px;line-height:1.7;color:${light.muted};">
           ${options.secondaryLinks
             .map(
               (l) =>
                 `<a href="${escapeHtml(sanitizeHttpUrl(l.url, billingUrl("/dashboard")))}" class="hb-link" style="color:${light.link};text-decoration:underline;margin-right:12px;">${escapeHtml(l.label)}</a>`
             )
             .join("")}
         </p>`
      : ""

  const footerNoteHtml = options.footerNote
    ? `<p class="hb-subtle" style="margin:18px 0 0;font-size:12.5px;line-height:1.5;color:${light.subtle};">${escapeHtml(options.footerNote)}</p>`
    : ""

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <meta name="supported-color-schemes" content="light dark" />
    <title>${escapeHtml(options.heading)}</title>
    <style>
      @media only screen and (max-width: 600px) {
        .hb-outer { padding: 16px 10px !important; }
        .hb-card-cell { padding: 24px 20px !important; }
        .hb-h1 { font-size: 20px !important; }
        .hb-row-label, .hb-row-value { padding: 10px 12px !important; font-size: 13px !important; }
      }
      @media (prefers-color-scheme: dark) {
        body, .hb-outer { background-color: ${dark.outerBg} !important; color: ${dark.body} !important; }
        .hb-card { background-color: ${dark.cardBg} !important; border-color: ${dark.cardBorder} !important; }
        .hb-wordmark { color: ${dark.heading} !important; }
        .hb-h1, .hb-row-value { color: ${dark.heading} !important; }
        .hb-body { color: ${dark.body} !important; }
        .hb-muted { color: ${dark.muted} !important; }
        .hb-subtle { color: ${dark.subtle} !important; }
        .hb-link { color: ${dark.link} !important; }
        .hb-panel { background-color: ${dark.panelBg} !important; border-color: ${dark.panelBorder} !important; }
        .hb-row-label { color: ${dark.muted} !important; }
        .hb-row-divider { border-top-color: ${dark.panelBorder} !important; }
        .hb-hr { border-top-color: ${dark.divider} !important; }
        .hb-btn { background-color: ${dark.buttonBg} !important; }
        .hb-btn-link { color: ${dark.buttonText} !important; }
        .hb-badge-neutral { background-color: ${TONE_STYLES.neutral.badgeBgDark} !important; color: ${TONE_STYLES.neutral.badgeTextDark} !important; border-color: ${TONE_STYLES.neutral.badgeBorderDark} !important; }
        .hb-badge-success, .hb-notice-success { background-color: ${TONE_STYLES.success.badgeBgDark} !important; color: ${TONE_STYLES.success.badgeTextDark} !important; border-color: ${TONE_STYLES.success.badgeBorderDark} !important; }
        .hb-badge-warning, .hb-notice-warning { background-color: ${TONE_STYLES.warning.badgeBgDark} !important; color: ${TONE_STYLES.warning.badgeTextDark} !important; border-color: ${TONE_STYLES.warning.badgeBorderDark} !important; }
        .hb-badge-danger, .hb-notice-danger { background-color: ${TONE_STYLES.danger.badgeBgDark} !important; color: ${TONE_STYLES.danger.badgeTextDark} !important; border-color: ${TONE_STYLES.danger.badgeBorderDark} !important; }
        .hb-badge-info, .hb-notice-info { background-color: ${TONE_STYLES.info.badgeBgDark} !important; color: ${TONE_STYLES.info.badgeTextDark} !important; border-color: ${TONE_STYLES.info.badgeBorderDark} !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:${light.outerBg};color:${light.body};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${safePreheader}${preheaderPad}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="hb-outer" style="background-color:${light.outerBg};padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="hb-card" style="max-width:560px;width:100%;background-color:${light.cardBg};border:1px solid ${light.cardBorder};border-radius:14px;overflow:hidden;">
            <tr>
              <td style="height:3px;line-height:3px;font-size:0;background-color:${toneStyle.accentHex};">&nbsp;</td>
            </tr>
            <tr>
              <td class="hb-card-cell" style="padding:32px;">
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
                  <tr>
                    <td style="width:32px;height:32px;background-color:${light.logoTileBg};border:1px solid ${light.logoTileBorder};border-radius:8px;text-align:center;vertical-align:middle;">
                      <img src="${escapeHtml(logoUrl)}" alt="HB" width="22" height="22" style="display:block;margin:0 auto;border:0;outline:none;text-decoration:none;font-size:11px;font-weight:700;color:#e4e4e7;" />
                    </td>
                    <td class="hb-wordmark" style="padding-left:10px;font-size:16px;font-weight:700;letter-spacing:-0.02em;color:${light.heading};vertical-align:middle;">
                      ${BRAND.name}
                    </td>
                  </tr>
                </table>
                ${statusBadgeHtml}
                <h1 class="hb-h1" style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700;letter-spacing:-0.02em;color:${light.heading};">${escapeHtml(options.heading)}</h1>
                ${greetingHtml}
                ${paragraphsHtml}
                ${noticeHtml}
                ${rowsHtml}
                ${ctaHtml}
                ${secondaryLinksHtml}
                ${footerNoteHtml}
                <hr class="hb-hr" style="border:none;border-top:1px solid ${light.divider};margin:28px 0 16px;" />
                <p class="hb-subtle" style="margin:0 0 6px;font-size:12px;line-height:1.5;color:${light.subtle};">
                  ${BRAND.name} · <a href="${escapeHtml(billingUrl("/"))}" class="hb-link" style="color:${light.muted};text-decoration:none;">billing.hypebite.host</a> · <a href="${escapeHtml(securityUrl)}" class="hb-link" style="color:${light.muted};text-decoration:none;">Account Security</a>
                </p>
                <p class="hb-subtle" style="margin:0;font-size:12px;line-height:1.5;color:${light.subtle};">
                  Need help? Contact <a href="mailto:${escapeHtml(supportEmail)}" class="hb-link" style="color:${light.muted};text-decoration:underline;">${escapeHtml(supportEmail)}</a>.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

function buildEmailText(options: EmailLayoutOptions): string {
  const securityUrl = billingUrl("/account/security")
  const supportEmail = options.supportEmail ?? BRAND.supportEmail
  const parts: string[] = []

  parts.push(options.heading)
  if (options.statusLabel) {
    parts.push(`Status: ${options.statusLabel}`)
  }
  parts.push("")

  if (options.greeting) {
    parts.push(options.greeting, "")
  }

  for (const p of options.paragraphs) {
    if (p.trim()) parts.push(p.trim(), "")
  }

  if (options.notice) {
    parts.push(options.notice.text, "")
  }

  if (options.rows && options.rows.length > 0) {
    for (const row of options.rows) {
      parts.push(`${row.label}: ${row.value}`)
    }
    parts.push("")
  }

  if (options.cta) {
    const safeUrl = sanitizeHttpUrl(options.cta.url, billingUrl("/dashboard"))
    parts.push(`${options.cta.label}: ${safeUrl}`, "")
  }

  if (options.secondaryLinks && options.secondaryLinks.length > 0) {
    for (const l of options.secondaryLinks) {
      parts.push(`${l.label}: ${sanitizeHttpUrl(l.url, billingUrl("/dashboard"))}`)
    }
    parts.push("")
  }

  if (options.footerNote) {
    parts.push(options.footerNote, "")
  }

  parts.push("---")
  parts.push(`${BRAND.name} · ${billingUrl("/")}`)
  parts.push(`Account Security: ${securityUrl}`)
  parts.push(`Support: ${supportEmail}`)

  return parts.join("\n").replace(/\n{3,}/g, "\n\n").trim()
}

function renderEmailLayout(subject: string, options: EmailLayoutOptions): EmailMessagePayload {
  return {
    subject: sanitizeHeaderText(subject, `Notification from ${BRAND.name}`),
    preheader: truncate(options.preheader, 180, options.heading),
    text: buildEmailText(options),
    html: buildEmailHtml(options),
  }
}

function resolveInvoiceActionUrl(payload: Record<string, unknown>, invoiceNumber?: string): string {
  const fallback = invoiceNumber
    ? billingUrl(`/invoices/${encodeURIComponent(invoiceNumber)}`)
    : billingUrl("/invoices")
  return sanitizeHttpUrl(payload.invoiceUrl ?? payload.url, fallback)
}

function panelAccess(payload: Record<string, unknown>) {
  const username = pickText(payload, ["panelUsername"])
  const email = pickText(payload, ["panelEmail"])
  if (!username || !email) return []
  return [
    { label: "Panel username", value: username },
    { label: "Login email", value: email },
    { label: "Password", value: "Use your panel password. For first access or a reset, choose Forgot Password on the panel login page and check your email." },
  ]
}

function buildDeliveryDetails(payload: Record<string, unknown>) {
  const planName = pickText(payload, ["planName"])
  const resources = [
    pickText(payload, ["ramText"]),
    pickText(payload, ["cpuText"]),
    pickText(payload, ["storageText"]),
  ].filter(Boolean).join(" · ")
  const software = pickText(payload, ["software"])
  const address = pickText(payload, ["connectionAddress", "address"])
  const location = pickText(payload, ["nodeLocation", "location"])
  const activatedAt = formatDateOnly(payload.activatedAt)
  const expiresAt = formatDateOnly(payload.expiresAt)
  const serviceId = pickText(payload, ["serviceId"])
  return { planName, resources, software, address, location, activatedAt, expiresAt, serviceId }
}

function buildDeliveryActions(payload: Record<string, unknown>, fallbackUrl: string) {
  const panelUrl = sanitizeHttpUrl(payload.serviceUrl, fallbackUrl)
  const resetUrl = sanitizeHttpUrl(payload.resetPasswordUrl, "https://panel.hypebite.host/auth/password")
  const manageUrl = sanitizeHttpUrl(payload.manageUrl, billingUrl("/dashboard/services"))
  const renewUrl = sanitizeHttpUrl(payload.renewUrl, manageUrl)
  const supportUrl = sanitizeHttpUrl(payload.supportUrl, billingUrl("/dashboard/support"))
  return [
    { label: "Open Server Panel", url: panelUrl },
    { label: "Set or Reset Password", url: resetUrl },
    { label: "Manage Subscription", url: manageUrl },
    { label: "Renew Server", url: renewUrl },
    { label: "Contact Support", url: supportUrl },
  ]
}

function resolveServiceActionUrl(payload: Record<string, unknown>): string {
  const serviceId = pickText(payload, ["serviceId", "id"])
  const fallback = serviceId
    ? billingUrl(`/dashboard/services/${encodeURIComponent(serviceId)}`)
    : billingUrl("/dashboard/services")
  return sanitizeHttpUrl(payload.serviceUrl ?? payload.url, fallback)
}

function buildPlanLabel(payload: Record<string, unknown>): string | undefined {
  const explicit = pickText(payload, ["serviceName", "planName"])
  if (explicit) return explicit
  const product = pickText(payload, ["productName"])
  const plan = pickText(payload, ["tierName"])
  if (product && plan) return `${product} — ${plan}`
  return product ?? plan
}

function resolveAmountInr(payload: Record<string, unknown>): string {
  if (typeof payload.amountPaise === "number" && Number.isFinite(payload.amountPaise)) {
    return formatInr(payload.amountPaise / 100)
  }
  return formatInr(payload.amountInr ?? payload.amount)
}

export const SUPPORTED_DISCORD_EVENTS = [
  "auth.signin",
  "auth.discord_linked",
  "auth.password_reset_done",
  "auth.email_changed",
  "auth.discord_replaced",
  "billing.invoice_created",
  "billing.invoice_paid",
  "billing.payment_failed",
  "billing.invoice_refunded",
  "hosting.service_activated",
  "hosting.service_suspended",
  "hosting.service_renewed",
  "hosting.service_terminated",
  "hosting.install_started",
  "hosting.server_ready",
  "hosting.access_details_resent",
  "hosting.install_failed",
  "hosting.upgrade_completed",
  "hosting.renewal_reminder",
  "hosting.hourly_expired",
  "hosting.cancellation_scheduled",
  "hosting.migration_completed",
  "hosting.maintenance_announced",
] as const

export const SUPPORTED_EMAIL_EVENTS = [
  "auth.email_verification",
  "auth.email_welcome",
  "auth.password_reset_request",
  "auth.password_reset_done",
  "auth.signin",
  "auth.discord_linked",
  "auth.email_changed",
  "auth.discord_replaced",
  "billing.invoice_created",
  "billing.invoice_paid",
  "billing.payment_failed",
  "billing.invoice_refunded",
  "hosting.service_activated",
  "hosting.service_suspended",
  "hosting.service_renewed",
  "hosting.service_terminated",
  "hosting.install_started",
  "hosting.server_ready",
  "hosting.access_details_resent",
  "hosting.install_failed",
  "hosting.upgrade_completed",
  "hosting.renewal_reminder",
  "hosting.hourly_expired",
  "hosting.cancellation_scheduled",
  "hosting.migration_completed",
  "hosting.maintenance_announced",
] as const

export function renderDiscordDm(eventType: string, payload: Record<string, unknown>): DiscordEmbedPayload {
  const securityUrl = billingUrl("/account/security")
  const dashboardUrl = billingUrl("/dashboard")
  const time = formatUtcTimestamp(payload.occurredAt)

  switch (eventType) {
    case "auth.signin": {
      const method = truncate(pickText(payload, ["method"]) ?? "Email & Password", 80)
      const ip = pickText(payload, ["ipAddress", "ip"])
      return buildDiscordEmbed({
        tone: "warning",
        title: "New sign-in to HypeBite",
        description:
          "Your account was signed in. If you don't recognize this sign-in, review your active sessions and update your password.",
        fields: [
          { name: "Signed in at", value: time.display, inline: true },
          { name: "Sign-in method", value: method, inline: true },
          ...(ip ? [{ name: "IP address", value: ip, inline: true }] : []),
        ],
        action: { label: "Review account security", url: securityUrl },
        footerText: "HypeBite Security",
        timestamp: time.iso,
      })
    }

    case "auth.discord_linked": {
      const email = pickText(payload, ["email"])
      const fields: DiscordEmbedField[] = []
      if (email) fields.push({ name: "Account email", value: email, inline: true })
      fields.push({ name: "Linked at", value: time.display, inline: true })

      return buildDiscordEmbed({
        tone: "success",
        title: "Discord linked to HypeBite",
        description:
          "Your Discord account is now linked. You will receive sign-in alerts and account security updates here.",
        fields,
        action: { label: "Open dashboard", url: dashboardUrl },
        footerText: "HypeBite",
        timestamp: time.iso,
      })
    }

    case "auth.password_reset_done": {
      return buildDiscordEmbed({
        tone: "danger",
        title: "Password reset completed",
        description:
          "Your HypeBite password was changed and existing sessions were signed out. If you did not make this change, review Account Security right away.",
        fields: [{ name: "Changed at", value: time.display, inline: true }],
        action: { label: "Review account security", url: securityUrl },
        footerText: "HypeBite Security",
        timestamp: time.iso,
      })
    }

    case "auth.email_changed": {
      const oldEmail = pickText(payload, ["oldEmail"]) ?? "Previous email"
      const newEmail = pickText(payload, ["newEmail"]) ?? "New email"
      return buildDiscordEmbed({
        tone: "danger",
        title: "Account email changed",
        description:
          "Your HypeBite email address was updated. If you did not request this change, review Account Security immediately.",
        fields: [
          { name: "Previous email", value: oldEmail, inline: false },
          { name: "New email", value: newEmail, inline: false },
          { name: "Changed at", value: time.display, inline: true },
        ],
        action: { label: "Review account security", url: securityUrl },
        footerText: "HypeBite Security",
        timestamp: time.iso,
      })
    }

    case "auth.discord_replaced": {
      const oldUsername = pickText(payload, ["oldDiscordUsername"]) ?? "Previous Discord account"
      const newUsername = pickText(payload, ["newDiscordUsername"]) ?? "New Discord account"
      return buildDiscordEmbed({
        tone: "danger",
        title: "Linked Discord account replaced",
        description:
          "The Discord account linked to your HypeBite profile was changed. If this wasn't you, revoke active sessions and update your password.",
        fields: [
          { name: "Previous account", value: oldUsername, inline: true },
          { name: "New account", value: newUsername, inline: true },
          { name: "Changed at", value: time.display, inline: true },
        ],
        action: { label: "Review account security", url: securityUrl },
        footerText: "HypeBite Security",
        timestamp: time.iso,
      })
    }

    case "billing.invoice_created":
    case "billing.invoice_issued":
    case "billing.invoice_unpaid": {
      const invoiceNumber = pickText(payload, ["invoiceNumber", "invoiceId"]) ?? "Invoice"
      const amount = resolveAmountInr(payload)
      const service = buildPlanLabel(payload)
      const dueDate = formatDateOnly(payload.dueDate)
      const url = resolveInvoiceActionUrl(payload, invoiceNumber)
      const bodyLine = service ? `${amount} is due for ${service}.` : `${amount} is due on your account.`

      return buildDiscordEmbed({
        tone: "warning",
        title: `Invoice ${invoiceNumber} is ready`,
        description: bodyLine,
        fields: [
          { name: "Status", value: "Unpaid", inline: true },
          { name: "Amount", value: amount, inline: true },
          ...(dueDate ? [{ name: "Due date", value: dueDate, inline: true }] : []),
          ...(service ? [{ name: "Service", value: service, inline: false }] : []),
        ],
        action: { label: "View invoice", url },
        footerText: "HypeBite Billing",
        timestamp: time.iso,
      })
    }

    case "billing.invoice_paid":
    case "billing.payment_received": {
      const invoiceNumber = pickText(payload, ["invoiceNumber", "invoiceId"]) ?? "Invoice"
      const amount = resolveAmountInr(payload)
      const service = buildPlanLabel(payload)
      const paidAt = formatDateOnly(payload.paidAt) ?? time.display
      const url = resolveInvoiceActionUrl(payload, invoiceNumber)
      const bodyLine = service
        ? `Payment of ${amount} was received for ${service}.`
        : `Payment of ${amount} was received for invoice ${invoiceNumber}.`

      return buildDiscordEmbed({
        tone: "success",
        title: `Payment received — ${invoiceNumber}`,
        description: bodyLine,
        fields: [
          { name: "Status", value: "Paid", inline: true },
          { name: "Amount", value: amount, inline: true },
          { name: "Paid on", value: paidAt, inline: true },
          ...(service ? [{ name: "Service", value: service, inline: false }] : []),
        ],
        action: { label: "View invoice", url },
        footerText: "HypeBite Billing",
        timestamp: time.iso,
      })
    }

    case "billing.payment_failed": {
      const invoiceNumber = pickText(payload, ["invoiceNumber", "invoiceId"]) ?? "Invoice"
      const amount = resolveAmountInr(payload)
      const service = buildPlanLabel(payload)
      const dueDate = formatDateOnly(payload.dueDate)
      const reason = pickText(payload, ["reason"])
      const url = resolveInvoiceActionUrl(payload, invoiceNumber)
      const bodyLine = service
        ? `Your payment of ${amount} for ${service} did not go through.`
        : `Your payment of ${amount} for invoice ${invoiceNumber} did not go through.`

      return buildDiscordEmbed({
        tone: "danger",
        title: `Payment failed — ${invoiceNumber}`,
        description: `${bodyLine} Update or retry payment to avoid service interruption.`,
        fields: [
          { name: "Status", value: "Failed", inline: true },
          { name: "Amount", value: amount, inline: true },
          ...(dueDate ? [{ name: "Due date", value: dueDate, inline: true }] : []),
          ...(reason ? [{ name: "Reason", value: reason, inline: false }] : []),
          ...(service ? [{ name: "Service", value: service, inline: false }] : []),
        ],
        action: { label: "Retry payment", url },
        footerText: "HypeBite Billing",
        timestamp: time.iso,
      })
    }

    case "billing.invoice_refunded": {
      const invoiceNumber = pickText(payload, ["invoiceNumber", "invoiceId"]) ?? "Invoice"
      const amount = resolveAmountInr(payload)
      const service = buildPlanLabel(payload)
      const refundedAt = formatDateOnly(payload.refundedAt) ?? time.display
      const referenceId = pickText(payload, ["referenceId", "refundId"])
      const url = resolveInvoiceActionUrl(payload, invoiceNumber)
      const bodyLine = service
        ? `${amount} has been refunded for ${service}.`
        : `${amount} has been refunded for invoice ${invoiceNumber}.`

      return buildDiscordEmbed({
        tone: "info",
        title: `Refund processed — ${invoiceNumber}`,
        description: `${bodyLine} Settlement timing depends on your bank or payment provider.`,
        fields: [
          { name: "Status", value: "Refunded", inline: true },
          { name: "Amount", value: amount, inline: true },
          { name: "Processed", value: refundedAt, inline: true },
          ...(referenceId ? [{ name: "Reference", value: referenceId, inline: true }] : []),
          ...(service ? [{ name: "Service", value: service, inline: false }] : []),
        ],
        action: { label: "View invoice", url },
        footerText: "HypeBite Billing",
        timestamp: time.iso,
      })
    }

    case "hosting.service_activated":
    case "hosting.service_active":
    case "hosting.service_unsuspended":
    case "hosting.service_renewed": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const status =
        pickText(payload, ["status"]) ??
        (eventType === "hosting.service_renewed" ? "Renewed" : "Active")
      const nextDueDate = formatDateOnly(payload.nextDueDate ?? payload.dueDate)
      const nodeLocation = pickText(payload, ["nodeLocation", "location"])
      const url = resolveServiceActionUrl(payload)

      const title =
        eventType === "hosting.service_renewed"
          ? `Service renewed`
          : eventType === "hosting.service_unsuspended"
            ? `Service restored`
            : `Service is active`

      return buildDiscordEmbed({
        tone: "success",
        title,
        description: `${service} is ready to use.`,
        fields: [
          { name: "Service", value: service, inline: false },
          { name: "Status", value: status, inline: true },
          ...(nodeLocation ? [{ name: "Location", value: nodeLocation, inline: true }] : []),
          ...(nextDueDate ? [{ name: "Next due", value: nextDueDate, inline: true }] : []),
        ],
        action: { label: "Open service", url },
        footerText: "HypeBite",
        timestamp: time.iso,
      })
    }

    case "hosting.service_suspended": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const status = pickText(payload, ["status"]) ?? "Suspended"
      const reason = pickText(payload, ["reason"])
      const url = sanitizeHttpUrl(payload.billingUrl ?? payload.invoiceUrl, billingUrl("/invoices"))

      return buildDiscordEmbed({
        tone: "danger",
        title: "Service suspended",
        description: `${service} has been paused.${reason ? ` Reason: ${reason}.` : ""} Resolve the pending issue to restore access.`,
        fields: [
          { name: "Service", value: service, inline: false },
          { name: "Status", value: status, inline: true },
        ],
        action: { label: "View billing", url },
        footerText: "HypeBite Billing",
        timestamp: time.iso,
      })
    }

    case "hosting.service_terminated": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const status = pickText(payload, ["status"]) ?? "Terminated"
      const reason = pickText(payload, ["reason"])

      return buildDiscordEmbed({
        tone: "danger",
        title: "Service terminated",
        description: `${service} has been permanently removed.${reason ? ` Reason: ${reason}.` : ""}`,
        fields: [
          { name: "Service", value: service, inline: false },
          { name: "Status", value: status, inline: true },
        ],
        action: { label: "Open dashboard", url: dashboardUrl },
        footerText: "HypeBite",
        timestamp: time.iso,
      })
    }

    case "hosting.install_started": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const d = buildDeliveryDetails(payload)
      const url = resolveServiceActionUrl(payload)
      const actions = buildDeliveryActions(payload, url)

      return buildDiscordEmbed({
        tone: "info",
        title: "Server installation started",
        description: `We started installing ${service}. Open the panel to follow installation progress.`,
        fields: [
          { name: "Service", value: service, inline: false },
          ...(d.planName ? [{ name: "Plan", value: d.planName, inline: true }] : []),
          { name: "Status", value: "Installing", inline: true },
          ...(d.location ? [{ name: "Location", value: d.location, inline: true }] : []),
          ...(d.resources ? [{ name: "Resources", value: d.resources, inline: false }] : []),
          ...(d.software ? [{ name: "Software", value: d.software, inline: true }] : []),
          ...(d.address ? [{ name: "Address", value: d.address, inline: true }] : []),
          ...(d.activatedAt ? [{ name: "Activation date", value: d.activatedAt, inline: true }] : []),
          ...(d.expiresAt ? [{ name: "Expiration date", value: d.expiresAt, inline: true }] : []),
          ...panelAccess(payload).map(({ label, value }) => ({ name: label, value, inline: false })),
        ],
        actions,
        footerText: "HypeBite Hosting",
        timestamp: time.iso,
      })
    }

    case "hosting.server_ready":
    case "hosting.access_details_resent": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const d = buildDeliveryDetails(payload)
      const url = resolveServiceActionUrl(payload)
      const actions = buildDeliveryActions(payload, url)
      const resent = eventType === "hosting.access_details_resent"

      return buildDiscordEmbed({
        tone: "success",
        title: resent ? "Your server access details" : "Server is ready",
        description: resent
          ? `Here are the latest access details for ${service}.`
          : `${service} finished installing and is ready to manage.`,
        fields: [
          { name: "Service", value: service, inline: false },
          ...(d.planName ? [{ name: "Plan", value: d.planName, inline: true }] : []),
          { name: "Status", value: "Ready", inline: true },
          ...(d.location ? [{ name: "Location", value: d.location, inline: true }] : []),
          ...(d.resources ? [{ name: "Resources", value: d.resources, inline: false }] : []),
          ...(d.software ? [{ name: "Software", value: d.software, inline: true }] : []),
          ...(d.address ? [{ name: "Address", value: d.address, inline: true }] : []),
          ...(d.activatedAt ? [{ name: "Activation date", value: d.activatedAt, inline: true }] : []),
          ...(d.expiresAt ? [{ name: "Expiration date", value: d.expiresAt, inline: true }] : []),
          ...panelAccess(payload).map(({ label, value }) => ({ name: label, value, inline: false })),
        ],
        actions,
        footerText: "HypeBite Hosting",
        timestamp: time.iso,
      })
    }

    case "hosting.install_failed": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const reason = pickText(payload, ["reason"])
      const url = resolveServiceActionUrl(payload)

      return buildDiscordEmbed({
        tone: "danger",
        title: "Server installation failed",
        description: `Installation for ${service} did not complete.${reason ? ` Detail: ${reason}.` : ""} Our team has been flagged to review this setup.`,
        fields: [
          { name: "Service", value: service, inline: false },
          { name: "Status", value: "Provisioning failed", inline: true },
        ],
        action: { label: "View service", url },
        footerText: "HypeBite Hosting",
        timestamp: time.iso,
      })
    }

    case "hosting.upgrade_completed": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const fromPlan = pickText(payload, ["fromPlanName", "fromPlan"])
      const toPlan = pickText(payload, ["toPlanName", "toPlan"])
      const url = resolveServiceActionUrl(payload)

      return buildDiscordEmbed({
        tone: "success",
        title: "Plan upgrade completed",
        description: `Your plan change for ${service} has been applied.`,
        fields: [
          { name: "Service", value: service, inline: false },
          ...(fromPlan ? [{ name: "Previous plan", value: fromPlan, inline: true }] : []),
          ...(toPlan ? [{ name: "New plan", value: toPlan, inline: true }] : []),
        ],
        action: { label: "Manage server", url },
        footerText: "HypeBite Billing",
        timestamp: time.iso,
      })
    }

    case "hosting.renewal_reminder": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const amount = resolveAmountInr(payload)
      const dueDate = formatDateOnly(payload.dueDate ?? payload.renewalAt) ?? time.display
      const url = sanitizeHttpUrl(payload.invoiceUrl ?? payload.serviceUrl, resolveServiceActionUrl(payload))

      return buildDiscordEmbed({
        tone: "warning",
        title: `Renewal reminder — ${service}`,
        description: `${service} is scheduled to renew on ${dueDate}. Keep payment current to avoid interruption.`,
        fields: [
          { name: "Service", value: service, inline: false },
          { name: "Renewal date", value: dueDate, inline: true },
          ...(payload.amountPaise !== undefined || payload.amountInr !== undefined || payload.amount !== undefined
            ? [{ name: "Amount", value: amount, inline: true }]
            : []),
        ],
        action: { label: "Review billing", url },
        footerText: "HypeBite Billing",
        timestamp: time.iso,
      })
    }

    case "hosting.hourly_expired": {
      const service = buildPlanLabel(payload) ?? "Hourly Lab Server"
      const expiredAt = formatDateOnly(payload.expiredAt) ?? time.display
      const url = resolveServiceActionUrl(payload)

      return buildDiscordEmbed({
        tone: "warning",
        title: "Hourly Lab session expired",
        description: `Your Hourly Lab session (${service}) reached the end of its purchased window and was paused.`,
        fields: [
          { name: "Service", value: service, inline: false },
          { name: "Status", value: "Expired", inline: true },
          { name: "Ended at", value: expiredAt, inline: true },
        ],
        action: { label: "View service", url },
        footerText: "HypeBite Hosting",
        timestamp: time.iso,
      })
    }

    case "hosting.cancellation_scheduled": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const cancelAt = formatDateOnly(payload.cancelAt ?? payload.scheduledCancelAt) ?? time.display
      const url = resolveServiceActionUrl(payload)

      return buildDiscordEmbed({
        tone: "warning",
        title: "Cancellation scheduled",
        description: `${service} is scheduled to cancel at the end of your current term. Auto-renew has been turned off.`,
        fields: [
          { name: "Service", value: service, inline: false },
          { name: "Status", value: "Pending cancellation", inline: true },
          { name: "Ends on", value: cancelAt, inline: true },
        ],
        action: { label: "View service", url },
        footerText: "HypeBite Billing",
        timestamp: time.iso,
      })
    }

    case "hosting.migration_completed": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const fromLocation = pickText(payload, ["fromLocation"])
      const toLocation = pickText(payload, ["toLocation", "location"])
      const address = pickText(payload, ["connectionAddress", "address"])
      const url = resolveServiceActionUrl(payload)

      return buildDiscordEmbed({
        tone: "success",
        title: "Server migration completed",
        description: `${service} has been moved to its new location.`,
        fields: [
          { name: "Service", value: service, inline: false },
          ...(fromLocation ? [{ name: "From", value: fromLocation, inline: true }] : []),
          ...(toLocation ? [{ name: "To", value: toLocation, inline: true }] : []),
          ...(address ? [{ name: "Address", value: address, inline: false }] : []),
        ],
        action: { label: "Manage server", url },
        footerText: "HypeBite Hosting",
        timestamp: time.iso,
      })
    }

    case "hosting.maintenance_announced": {
      const title = pickText(payload, ["title"]) ?? "Scheduled maintenance"
      const location = pickText(payload, ["location"]) ?? "All locations"
      const windowStart = formatUtcTimestamp(payload.startsAt ?? payload.occurredAt).display
      const windowEnd = payload.endsAt ? formatUtcTimestamp(payload.endsAt).display : undefined
      const description = pickText(payload, ["description", "message"]) ?? "Maintenance has been scheduled for HypeBite infrastructure."
      const url = sanitizeHttpUrl(payload.url, billingUrl("/dashboard/announcements"))

      return buildDiscordEmbed({
        tone: "info",
        title,
        description,
        fields: [
          { name: "Scope", value: location, inline: true },
          { name: "Starts", value: windowStart, inline: true },
          ...(windowEnd ? [{ name: "Ends", value: windowEnd, inline: true }] : []),
        ],
        action: { label: "View details", url },
        footerText: "HypeBite Operations",
        timestamp: time.iso,
      })
    }

    case "support.ticket_created": {
      const ticketNumber = pickText(payload, ["ticketNumber"]) ?? "Ticket"
      const ticketSubject = pickText(payload, ["ticketSubject", "title"]) ?? "Support request"
      const url = sanitizeHttpUrl(payload.url, billingUrl("/dashboard/tickets"))
      return buildDiscordEmbed({
        tone: "info",
        title: `Ticket ${ticketNumber} opened`,
        description: `We received your request: ${ticketSubject}. Our team will reply in your dashboard.`,
        fields: [
          { name: "Ticket", value: ticketNumber, inline: true },
          { name: "Status", value: "Open", inline: true },
        ],
        action: { label: "View ticket", url },
        footerText: "HypeBite Support",
        timestamp: time.iso,
      })
    }

    case "support.ticket_replied": {
      const ticketNumber = pickText(payload, ["ticketNumber"]) ?? "Ticket"
      const ticketSubject = pickText(payload, ["ticketSubject", "title"]) ?? "Support request"
      const url = sanitizeHttpUrl(payload.url, billingUrl("/dashboard/tickets"))
      return buildDiscordEmbed({
        tone: "warning",
        title: `New reply on ${ticketNumber}`,
        description: `HypeBite Support replied to "${ticketSubject}". Open the ticket to read and respond.`,
        fields: [
          { name: "Ticket", value: ticketNumber, inline: true },
          { name: "Status", value: "Awaiting your reply", inline: true },
        ],
        action: { label: "Read reply", url },
        footerText: "HypeBite Support",
        timestamp: time.iso,
      })
    }

    default: {
      const title = pickText(payload, ["title"]) ?? "HypeBite notification"
      const message =
        pickText(payload, ["message"]) ??
        "There is a new update on your HypeBite account."
      const actionUrl = sanitizeHttpUrl(payload.url, securityUrl)
      return buildDiscordEmbed({
        tone: "neutral",
        title,
        description: message,
        action: { label: "Open HypeBite", url: actionUrl },
        footerText: BRAND.name,
        timestamp: time.iso,
      })
    }
  }
}

export function renderEmail(eventType: string, payload: Record<string, unknown>): EmailMessagePayload {
  const securityUrl = billingUrl("/account/security")
  const dashboardUrl = billingUrl("/dashboard")
  const time = formatUtcTimestamp(payload.occurredAt)

  switch (eventType) {
    case "auth.login_otp": {
      const code = pickText(payload, ["code"]) ?? "------"
      const name = pickText(payload, ["name"])
      const expiresMinutes = Number(payload.expiresMinutes ?? 10)
      const ipAddress = pickText(payload, ["ipAddress"])

      return renderEmailLayout("Your HypeBite sign-in verification code", {
        tone: "info",
        statusLabel: "Sign-in Code",
        preheader: `Your one-time HypeBite sign-in code is ${code}. Expires in ${expiresMinutes} minutes.`,
        heading: "Sign-in verification code",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          "Enter this 6-digit code on the sign-in screen to finish accessing your HypeBite account.",
          `For instant sign-in with an authenticator app next time, enable two-factor authentication in Account Security.`,
        ],
        rows: [
          { label: "Verification code", value: code, monospace: true },
          { label: "Expires in", value: `${expiresMinutes} minutes` },
          ...(ipAddress ? [{ label: "Requested from IP", value: ipAddress, monospace: true }] : []),
        ],
        notice: {
          tone: "warning",
          text: "Never share this code with anyone. HypeBite staff will never ask for it.",
        },
        cta: { label: "Review account security", url: securityUrl },
        footerNote:
          "If you did not try to sign in, someone may know your password. Reset your password and turn on two-factor authentication immediately.",
      })
    }

    case "auth.email_verification": {
      const isEmailChange = Boolean(payload.isEmailChange)
      const url = sanitizeHttpUrl(payload.url, billingUrl("/verify-email"))
      const name = pickText(payload, ["name"])
      const expiry = formatExpiryLabel(payload)
      const subject = isEmailChange ? "Confirm your new HypeBite email" : "Verify your HypeBite email"
      const heading = isEmailChange ? "Confirm your new email address" : "Verify your HypeBite email"
      const body = isEmailChange
        ? "Confirm this email address to finish updating your HypeBite account."
        : "Confirm this email address to finish setting up your HypeBite account."

      return renderEmailLayout(subject, {
        tone: "neutral",
        statusLabel: isEmailChange ? "Email Change" : "Verification",
        preheader: body,
        heading,
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [body],
        ...(expiry
          ? {
              rows: [{ label: "Link expires in", value: expiry }],
            }
          : {}),
        cta: {
          label: isEmailChange ? "Confirm new email" : "Verify email",
          url,
          showCopyLink: true,
        },
        footerNote: isEmailChange
          ? "If you did not request this email change, ignore this message and review Account Security."
          : "If you did not create a HypeBite account, you can safely ignore this email.",
      })
    }

    case "auth.email_welcome": {
      const name = pickText(payload, ["name"])
      return renderEmailLayout("Welcome to HypeBite", {
        tone: "success",
        statusLabel: "Account Ready",
        preheader: "Your HypeBite account is ready. Open your dashboard to manage services and security.",
        heading: "Welcome to HypeBite",
        greeting: name ? `Hi ${name},` : "Hi there,",
        paragraphs: [
          "Your HypeBite account is verified and ready to use. You can manage your services, invoices, linked Discord account, and security settings from your billing dashboard.",
        ],
        cta: { label: "Open dashboard", url: dashboardUrl },
      })
    }

    case "auth.password_reset_request": {
      const url = sanitizeHttpUrl(payload.url, billingUrl("/reset-password"))
      const name = pickText(payload, ["name"])
      const expiry = formatExpiryLabel(payload)

      return renderEmailLayout("Reset your HypeBite password", {
        tone: "warning",
        statusLabel: "Password Reset",
        preheader: expiry
          ? `Use this one-time link within ${expiry} to reset your HypeBite password.`
          : "Use this one-time link to reset your HypeBite password.",
        heading: "Reset your password",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          "We received a request to reset the password for your HypeBite account. This link can only be used once.",
        ],
        ...(expiry
          ? {
              rows: [{ label: "Link expires in", value: expiry }],
            }
          : {}),
        cta: { label: "Reset password", url, showCopyLink: true },
        footerNote:
          "If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.",
      })
    }

    case "auth.password_reset_done": {
      return renderEmailLayout("Your HypeBite password was reset", {
        tone: "danger",
        statusLabel: "Security Alert",
        preheader: "Your password was changed and previous sessions were signed out.",
        heading: "Password reset completed",
        paragraphs: [
          "Your HypeBite password was changed and all previously active sessions were signed out.",
          "If you did not make this change, open Account Security immediately and contact support.",
        ],
        rows: [{ label: "Changed at", value: time.display }],
        cta: { label: "Review account security", url: securityUrl },
      })
    }

    case "auth.email_changed": {
      const oldEmail = pickText(payload, ["oldEmail"]) ?? "Previous email"
      const newEmail = pickText(payload, ["newEmail"]) ?? "New email"
      return renderEmailLayout("Your HypeBite email address was changed", {
        tone: "danger",
        statusLabel: "Security Alert",
        preheader: `Account email updated from ${oldEmail} to ${newEmail}.`,
        heading: "Account email changed",
        paragraphs: [
          "The email address for your HypeBite account was updated.",
          "If you did not authorize this change, review Account Security immediately.",
        ],
        rows: [
          { label: "Previous email", value: oldEmail },
          { label: "New email", value: newEmail },
          { label: "Changed at", value: time.display },
        ],
        cta: { label: "Review account security", url: securityUrl },
      })
    }

    case "auth.discord_replaced": {
      const oldUsername = pickText(payload, ["oldDiscordUsername"]) ?? "Previous Discord account"
      const newUsername = pickText(payload, ["newDiscordUsername"]) ?? "New Discord account"
      return renderEmailLayout("Your linked Discord account was replaced", {
        tone: "danger",
        statusLabel: "Security Alert",
        preheader: `Linked Discord changed from ${oldUsername} to ${newUsername}.`,
        heading: "Linked Discord account replaced",
        paragraphs: [
          "The Discord account linked to your HypeBite account was replaced.",
          "If you did not make this change, revoke active sessions and update your password right away.",
        ],
        rows: [
          { label: "Previous account", value: oldUsername },
          { label: "New account", value: newUsername },
          { label: "Changed at", value: time.display },
        ],
        cta: { label: "Review account security", url: securityUrl },
      })
    }

    case "auth.signin": {
      const method = truncate(pickText(payload, ["method"]) ?? "Email & Password", 80)
      const ip = pickText(payload, ["ipAddress", "ip"])
      const isFallback = Boolean(payload.dmFallback)
      const subject = isFallback
        ? "New sign-in to HypeBite (Discord DM unavailable)"
        : "New sign-in to HypeBite"

      return renderEmailLayout(subject, {
        tone: "warning",
        statusLabel: "Sign-in Alert",
        preheader: `Signed in using ${method} at ${time.display}.`,
        heading: "New sign-in to HypeBite",
        paragraphs: [
          `Your account was signed in using ${method}.`,
          "If you don't recognize this sign-in, review your active sessions and change your password.",
        ],
        ...(isFallback
          ? {
              notice: {
                tone: "warning" as const,
                text: "We tried sending this alert on Discord first, but your DMs are closed or the bot is blocked.",
              },
            }
          : {}),
        rows: [
          { label: "Signed in at", value: time.display },
          { label: "Sign-in method", value: method },
          ...(ip ? [{ label: "IP address", value: ip, monospace: true }] : []),
        ],
        cta: { label: "Review account security", url: securityUrl },
      })
    }

    case "auth.discord_linked": {
      const email = pickText(payload, ["email"])
      const isFallback = Boolean(payload.dmFallback)
      const subject = isFallback
        ? "Discord linked to HypeBite (DM unavailable)"
        : "Your Discord account is linked to HypeBite"

      return renderEmailLayout(subject, {
        tone: "success",
        statusLabel: "Discord Linked",
        preheader: "You will now receive sign-in and security alerts on Discord.",
        heading: "Discord linked to HypeBite",
        paragraphs: [
          "Your Discord account is now linked to your HypeBite account. You will receive sign-in alerts and account security updates there.",
        ],
        ...(isFallback
          ? {
              notice: {
                tone: "warning" as const,
                text: "We couldn't deliver your welcome DM on Discord because DMs are disabled or the bot is blocked. Enable DMs if you want alerts on Discord.",
              },
            }
          : {}),
        rows: [
          ...(email ? [{ label: "Account email", value: email }] : []),
          { label: "Linked at", value: time.display },
        ],
        cta: { label: "Open dashboard", url: dashboardUrl },
      })
    }

    case "billing.invoice_created":
    case "billing.invoice_issued":
    case "billing.invoice_unpaid": {
      const invoiceNumber = pickText(payload, ["invoiceNumber", "invoiceId"]) ?? "Invoice"
      const amount = resolveAmountInr(payload)
      const service = buildPlanLabel(payload)
      const dueDate = formatDateOnly(payload.dueDate)
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveInvoiceActionUrl(payload, invoiceNumber)
      const summary = service ? `${amount} is due for ${service}.` : `${amount} is due on your account.`

      return renderEmailLayout(`Invoice ${invoiceNumber} is ready`, {
        tone: "warning",
        statusLabel: "Unpaid",
        preheader: summary,
        heading: `Invoice ${invoiceNumber} is ready`,
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [summary],
        rows: [
          { label: "Invoice", value: invoiceNumber, monospace: true },
          ...(service ? [{ label: "Service", value: service }] : []),
          { label: "Amount due", value: amount },
          ...(dueDate ? [{ label: "Due date", value: dueDate }] : []),
          { label: "Status", value: "Unpaid" },
        ],
        cta: { label: "View invoice", url },
        supportEmail: BRAND.billingEmail,
      })
    }

    case "billing.invoice_paid":
    case "billing.payment_received": {
      const invoiceNumber = pickText(payload, ["invoiceNumber", "invoiceId"]) ?? "Invoice"
      const amount = resolveAmountInr(payload)
      const service = buildPlanLabel(payload)
      const paidAt = formatDateOnly(payload.paidAt) ?? time.display
      const paymentMethod = pickText(payload, ["paymentMethod"])
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveInvoiceActionUrl(payload, invoiceNumber)
      const summary = service
        ? `We received ${amount} for ${service}.`
        : `We received your payment of ${amount} for invoice ${invoiceNumber}.`

      return renderEmailLayout(`Payment received — Invoice ${invoiceNumber}`, {
        tone: "success",
        statusLabel: "Paid",
        preheader: summary,
        heading: `Payment received`,
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [summary],
        rows: [
          { label: "Invoice", value: invoiceNumber, monospace: true },
          ...(service ? [{ label: "Service", value: service }] : []),
          { label: "Amount paid", value: amount },
          { label: "Paid on", value: paidAt },
          ...(paymentMethod ? [{ label: "Method", value: paymentMethod }] : []),
          { label: "Status", value: "Paid" },
        ],
        cta: { label: "View invoice", url },
        supportEmail: BRAND.billingEmail,
      })
    }

    case "billing.payment_failed": {
      const invoiceNumber = pickText(payload, ["invoiceNumber", "invoiceId"]) ?? "Invoice"
      const amount = resolveAmountInr(payload)
      const service = buildPlanLabel(payload)
      const dueDate = formatDateOnly(payload.dueDate)
      const reason = pickText(payload, ["reason"])
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveInvoiceActionUrl(payload, invoiceNumber)
      const summary = service
        ? `Your payment of ${amount} for ${service} could not be processed.`
        : `Your payment of ${amount} for invoice ${invoiceNumber} could not be processed.`

      return renderEmailLayout(`Payment failed — Invoice ${invoiceNumber}`, {
        tone: "danger",
        statusLabel: "Payment Failed",
        preheader: summary,
        heading: "Payment failed",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [summary, "Retry payment from your invoice page to keep your service active."],
        rows: [
          { label: "Invoice", value: invoiceNumber, monospace: true },
          ...(service ? [{ label: "Service", value: service }] : []),
          { label: "Amount", value: amount },
          ...(dueDate ? [{ label: "Due date", value: dueDate }] : []),
          ...(reason ? [{ label: "Reason", value: reason }] : []),
          { label: "Status", value: "Failed" },
        ],
        cta: { label: "Retry payment", url },
        supportEmail: BRAND.billingEmail,
      })
    }

    case "billing.invoice_refunded": {
      const invoiceNumber = pickText(payload, ["invoiceNumber", "invoiceId"]) ?? "Invoice"
      const amount = resolveAmountInr(payload)
      const service = buildPlanLabel(payload)
      const refundedAt = formatDateOnly(payload.refundedAt) ?? time.display
      const referenceId = pickText(payload, ["referenceId", "refundId"])
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveInvoiceActionUrl(payload, invoiceNumber)
      const summary = service
        ? `${amount} has been refunded for ${service}.`
        : `${amount} has been refunded for invoice ${invoiceNumber}.`

      return renderEmailLayout(`Refund processed — Invoice ${invoiceNumber}`, {
        tone: "info",
        statusLabel: "Refunded",
        preheader: summary,
        heading: "Refund processed",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          summary,
          "Depending on your bank or payment provider, it may take a few business days to appear on your statement.",
        ],
        rows: [
          { label: "Invoice", value: invoiceNumber, monospace: true },
          ...(service ? [{ label: "Service", value: service }] : []),
          { label: "Refund amount", value: amount },
          { label: "Processed on", value: refundedAt },
          ...(referenceId ? [{ label: "Reference ID", value: referenceId, monospace: true }] : []),
          { label: "Status", value: "Refunded" },
        ],
        cta: { label: "View invoice", url },
        supportEmail: BRAND.billingEmail,
      })
    }

    case "hosting.service_activated":
    case "hosting.service_active":
    case "hosting.service_unsuspended":
    case "hosting.service_renewed": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const status =
        pickText(payload, ["status"]) ??
        (eventType === "hosting.service_renewed" ? "Renewed" : "Active")
      const nodeLocation = pickText(payload, ["nodeLocation", "location"])
      const nextDueDate = formatDateOnly(payload.nextDueDate ?? payload.dueDate)
      const serviceId = pickText(payload, ["serviceId"])
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveServiceActionUrl(payload)

      const heading =
        eventType === "hosting.service_renewed"
          ? "Service renewed"
          : eventType === "hosting.service_unsuspended"
            ? "Service restored"
            : "Your service is active"

      return renderEmailLayout(`${heading} — ${service}`, {
        tone: "success",
        statusLabel: status,
        preheader: `${service} is active and ready to manage.`,
        heading,
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [`${service} is ready to use. Open the service page to manage settings, renewals, and access.`],
        rows: [
          { label: "Service", value: service },
          ...(serviceId ? [{ label: "Service ID", value: serviceId, monospace: true }] : []),
          ...(nodeLocation ? [{ label: "Location", value: nodeLocation }] : []),
          ...(nextDueDate ? [{ label: "Next due date", value: nextDueDate }] : []),
          { label: "Status", value: status },
        ],
        cta: { label: "Open service", url },
      })
    }

    case "hosting.service_suspended": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const status = pickText(payload, ["status"]) ?? "Suspended"
      const reason = pickText(payload, ["reason"])
      const serviceId = pickText(payload, ["serviceId"])
      const name = pickText(payload, ["customerName", "name"])
      const url = sanitizeHttpUrl(payload.billingUrl ?? payload.invoiceUrl, billingUrl("/invoices"))

      return renderEmailLayout(`Service suspended — ${service}`, {
        tone: "danger",
        statusLabel: "Suspended",
        preheader: `${service} has been paused.`,
        heading: "Service suspended",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          `${service} has been suspended and is currently offline.`,
          "Review your billing portal or contact support if you need help restoring access.",
        ],
        rows: [
          { label: "Service", value: service },
          ...(serviceId ? [{ label: "Service ID", value: serviceId, monospace: true }] : []),
          ...(reason ? [{ label: "Reason", value: reason }] : []),
          { label: "Status", value: status },
        ],
        cta: { label: "View billing", url },
        supportEmail: BRAND.billingEmail,
      })
    }

    case "hosting.service_terminated": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const status = pickText(payload, ["status"]) ?? "Terminated"
      const reason = pickText(payload, ["reason"])
      const serviceId = pickText(payload, ["serviceId"])
      const name = pickText(payload, ["customerName", "name"])

      return renderEmailLayout(`Service terminated — ${service}`, {
        tone: "danger",
        statusLabel: "Terminated",
        preheader: `${service} has been permanently removed.`,
        heading: "Service terminated",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          `${service} has been terminated and removed from active hosting.`,
          "If you believe this happened in error, reply to support with your service details.",
        ],
        rows: [
          { label: "Service", value: service },
          ...(serviceId ? [{ label: "Service ID", value: serviceId, monospace: true }] : []),
          ...(reason ? [{ label: "Reason", value: reason }] : []),
          { label: "Status", value: status },
        ],
        cta: { label: "Open dashboard", url: dashboardUrl },
      })
    }

    case "hosting.install_started": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const d = buildDeliveryDetails(payload)
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveServiceActionUrl(payload)
      const actions = buildDeliveryActions(payload, url)

      return renderEmailLayout(`Installation started — ${service}`, {
        tone: "info",
        statusLabel: "Installing",
        preheader: `We started installing ${service}.`,
        heading: "Server installation started",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          `We started setting up ${service}. Open the panel to follow installation progress. We will send another message as soon as it is ready.`,
        ],
        rows: [
          ...(name ? [{ label: "Customer", value: name }] : []),
          { label: "Service", value: service },
          ...(d.planName ? [{ label: "Plan", value: d.planName }] : []),
          ...(d.resources ? [{ label: "Resources", value: d.resources }] : []),
          ...(d.address ? [{ label: "Connection address", value: d.address, monospace: true }] : []),
          ...(d.location ? [{ label: "Location", value: d.location }] : []),
          ...(d.software ? [{ label: "Software", value: d.software }] : []),
          ...(d.activatedAt ? [{ label: "Activation date", value: d.activatedAt }] : []),
          ...(d.expiresAt ? [{ label: "Expiration date", value: d.expiresAt }] : []),
          ...(d.serviceId ? [{ label: "Service ID", value: d.serviceId, monospace: true }] : []),
          { label: "Status", value: "Installing" },
          ...panelAccess(payload),
        ],
        cta: { label: actions[0].label, url: actions[0].url, showCopyLink: true },
        secondaryLinks: actions.slice(1),
      })
    }

    case "hosting.server_ready":
    case "hosting.access_details_resent": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const d = buildDeliveryDetails(payload)
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveServiceActionUrl(payload)
      const actions = buildDeliveryActions(payload, url)
      const resent = eventType === "hosting.access_details_resent"

      return renderEmailLayout(
        resent ? `Server access details — ${service}` : `Your server is ready — ${service}`,
        {
          tone: "success",
          statusLabel: "Ready",
          preheader: resent
            ? `Access details for ${service}.`
            : `${service} finished installing and is ready to manage.`,
          heading: resent ? "Your server access details" : "Your server is ready",
          greeting: name ? `Hi ${name},` : undefined,
          paragraphs: [
            resent
              ? `Here are the current access details for ${service}. Use the panel button below to open your server directly.`
              : `${service} finished installing and is ready to use from your dashboard and Pterodactyl panel.`,
          ],
          rows: [
            ...(name ? [{ label: "Customer", value: name }] : []),
            { label: "Service", value: service },
            ...(d.planName ? [{ label: "Plan", value: d.planName }] : []),
            ...(d.resources ? [{ label: "Resources", value: d.resources }] : []),
            ...(d.address ? [{ label: "Connection address", value: d.address, monospace: true }] : []),
            ...(d.location ? [{ label: "Location", value: d.location }] : []),
            ...(d.software ? [{ label: "Software", value: d.software }] : []),
            ...(d.activatedAt ? [{ label: "Activation date", value: d.activatedAt }] : []),
            ...(d.expiresAt ? [{ label: "Expiration date", value: d.expiresAt }] : []),
            ...(d.serviceId ? [{ label: "Service ID", value: d.serviceId, monospace: true }] : []),
            { label: "Status", value: "Ready" },
            ...panelAccess(payload),
          ],
          cta: { label: actions[0].label, url: actions[0].url, showCopyLink: true },
          secondaryLinks: actions.slice(1),
        }
      )
    }

    case "hosting.install_failed": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const reason = pickText(payload, ["reason"])
      const serviceId = pickText(payload, ["serviceId"])
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveServiceActionUrl(payload)

      return renderEmailLayout(`Installation failed — ${service}`, {
        tone: "danger",
        statusLabel: "Provisioning Failed",
        preheader: `Installation for ${service} did not complete.`,
        heading: "Server installation failed",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          `We could not finish installing ${service}. Our team has recorded the failure for review so we can resolve it quickly.`,
        ],
        rows: [
          { label: "Service", value: service },
          ...(serviceId ? [{ label: "Service ID", value: serviceId, monospace: true }] : []),
          ...(reason ? [{ label: "Detail", value: reason }] : []),
          { label: "Status", value: "Provisioning failed" },
        ],
        cta: { label: "View service", url },
      })
    }

    case "hosting.upgrade_completed": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const fromPlan = pickText(payload, ["fromPlanName", "fromPlan"])
      const toPlan = pickText(payload, ["toPlanName", "toPlan"])
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveServiceActionUrl(payload)

      return renderEmailLayout(`Plan upgraded — ${service}`, {
        tone: "success",
        statusLabel: "Upgraded",
        preheader: `Your plan upgrade for ${service} is active.`,
        heading: "Plan upgrade completed",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [`Your plan change for ${service} has been applied.`],
        rows: [
          { label: "Service", value: service },
          ...(fromPlan ? [{ label: "Previous plan", value: fromPlan }] : []),
          ...(toPlan ? [{ label: "New plan", value: toPlan }] : []),
        ],
        cta: { label: "Manage server", url },
        supportEmail: BRAND.billingEmail,
      })
    }

    case "hosting.renewal_reminder": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const amount = resolveAmountInr(payload)
      const dueDate = formatDateOnly(payload.dueDate ?? payload.renewalAt) ?? time.display
      const hasAmount =
        payload.amountPaise !== undefined || payload.amountInr !== undefined || payload.amount !== undefined
      const name = pickText(payload, ["customerName", "name"])
      const url = sanitizeHttpUrl(payload.invoiceUrl ?? payload.serviceUrl, resolveServiceActionUrl(payload))

      return renderEmailLayout(`Renewal reminder — ${service}`, {
        tone: "warning",
        statusLabel: "Renewal Due",
        preheader: `${service} renews on ${dueDate}.`,
        heading: "Upcoming service renewal",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          `${service} is scheduled to renew on ${dueDate}. Review billing to keep your server running without interruption.`,
        ],
        rows: [
          { label: "Service", value: service },
          { label: "Renewal date", value: dueDate },
          ...(hasAmount ? [{ label: "Amount", value: amount }] : []),
        ],
        cta: { label: "Review billing", url },
        supportEmail: BRAND.billingEmail,
      })
    }

    case "hosting.hourly_expired": {
      const service = buildPlanLabel(payload) ?? "Hourly Lab Server"
      const expiredAt = formatDateOnly(payload.expiredAt) ?? time.display
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveServiceActionUrl(payload)

      return renderEmailLayout(`Hourly Lab expired — ${service}`, {
        tone: "warning",
        statusLabel: "Expired",
        preheader: `${service} reached the end of its purchased window.`,
        heading: "Hourly Lab session expired",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          `Your Hourly Lab session (${service}) reached the end of its purchased window and was paused. Hourly sessions do not auto-renew.`,
        ],
        rows: [
          { label: "Service", value: service },
          { label: "Status", value: "Expired" },
          { label: "Ended at", value: expiredAt },
        ],
        cta: { label: "View service", url },
      })
    }

    case "hosting.cancellation_scheduled": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const cancelAt = formatDateOnly(payload.cancelAt ?? payload.scheduledCancelAt) ?? time.display
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveServiceActionUrl(payload)

      return renderEmailLayout(`Cancellation scheduled — ${service}`, {
        tone: "warning",
        statusLabel: "Pending Cancellation",
        preheader: `${service} is scheduled to cancel on ${cancelAt}.`,
        heading: "Cancellation scheduled",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          `We scheduled cancellation for ${service} at the end of your current term and turned off auto-renew.`,
        ],
        rows: [
          { label: "Service", value: service },
          { label: "Status", value: "Pending cancellation" },
          { label: "Ends on", value: cancelAt },
        ],
        cta: { label: "View service", url },
        supportEmail: BRAND.billingEmail,
      })
    }

    case "hosting.migration_completed": {
      const service = buildPlanLabel(payload) ?? "Hosting Service"
      const fromLocation = pickText(payload, ["fromLocation"])
      const toLocation = pickText(payload, ["toLocation", "location"])
      const address = pickText(payload, ["connectionAddress", "address"])
      const name = pickText(payload, ["customerName", "name"])
      const url = resolveServiceActionUrl(payload)

      return renderEmailLayout(`Migration completed — ${service}`, {
        tone: "success",
        statusLabel: "Migrated",
        preheader: `${service} moved to ${toLocation ?? "its new location"}.`,
        heading: "Server migration completed",
        greeting: name ? `Hi ${name},` : undefined,
        paragraphs: [
          `${service} has been moved to its new location. Update your client if the connection address changed.`,
        ],
        rows: [
          { label: "Service", value: service },
          ...(fromLocation ? [{ label: "Previous location", value: fromLocation }] : []),
          ...(toLocation ? [{ label: "New location", value: toLocation }] : []),
          ...(address ? [{ label: "Connection address", value: address, monospace: true }] : []),
        ],
        cta: { label: "Manage server", url },
      })
    }

    case "hosting.maintenance_announced": {
      const title = pickText(payload, ["title"]) ?? "Scheduled maintenance"
      const location = pickText(payload, ["location"]) ?? "All locations"
      const windowStart = formatUtcTimestamp(payload.startsAt ?? payload.occurredAt).display
      const windowEnd = payload.endsAt ? formatUtcTimestamp(payload.endsAt).display : undefined
      const description =
        pickText(payload, ["description", "message"]) ??
        "Maintenance has been scheduled for HypeBite infrastructure."
      const url = sanitizeHttpUrl(payload.url, billingUrl("/dashboard/announcements"))

      return renderEmailLayout(`Maintenance: ${title}`, {
        tone: "info",
        statusLabel: "Maintenance",
        preheader: `${location} · Starts ${windowStart}.`,
        heading: title,
        paragraphs: [description],
        rows: [
          { label: "Scope", value: location },
          { label: "Starts", value: windowStart },
          ...(windowEnd ? [{ label: "Ends", value: windowEnd }] : []),
        ],
        cta: { label: "View details", url },
      })
    }

    case "support.ticket_created": {
      const ticketNumber = pickText(payload, ["ticketNumber"]) ?? "Ticket"
      const ticketSubject = pickText(payload, ["ticketSubject", "title"]) ?? "Support request"
      const url = sanitizeHttpUrl(payload.url, billingUrl("/dashboard/tickets"))
      return renderEmailLayout(`Support ticket ${ticketNumber} opened`, {
        tone: "info",
        statusLabel: "Open",
        preheader: `We received your support request (${ticketNumber}).`,
        heading: `Ticket ${ticketNumber} opened`,
        paragraphs: [
          `We received your support request: "${ticketSubject}".`,
          "You can track replies and add details anytime from your dashboard.",
        ],
        rows: [
          { label: "Ticket", value: ticketNumber, monospace: true },
          { label: "Subject", value: ticketSubject },
          { label: "Status", value: "Open" },
        ],
        cta: { label: "View ticket", url },
      })
    }

    case "support.contact_inquiry": {
      const referenceId = pickText(payload, ["referenceId"]) ?? "Inquiry"
      const senderName = pickText(payload, ["senderName"]) ?? "Website visitor"
      const senderEmail = pickText(payload, ["senderEmail"]) ?? "Not provided"
      const department = pickText(payload, ["department"]) ?? "general"
      const subject = pickText(payload, ["subject"]) ?? "Contact form inquiry"
      const message = pickText(payload, ["message"]) ?? ""
      const url = sanitizeHttpUrl(payload.url, billingUrl("/admin/tickets/inquiries"))
      return renderEmailLayout(`[${referenceId}] ${subject}`, {
        tone: "info",
        statusLabel: department.toUpperCase(),
        preheader: `New contact inquiry from ${senderName} (${senderEmail}).`,
        heading: `New contact inquiry (${referenceId})`,
        paragraphs: [
          `A visitor submitted the public contact form on billing.hypebite.host.`,
          message,
        ],
        rows: [
          { label: "Reference", value: referenceId, monospace: true },
          { label: "Department", value: department },
          { label: "Name", value: senderName },
          { label: "Reply-to email", value: senderEmail },
          { label: "Subject", value: subject },
        ],
        cta: { label: "View in Admin", url },
      })
    }

    case "support.ticket_replied": {
      const ticketNumber = pickText(payload, ["ticketNumber"]) ?? "Ticket"
      const ticketSubject = pickText(payload, ["ticketSubject", "title"]) ?? "Support request"
      const url = sanitizeHttpUrl(payload.url, billingUrl("/dashboard/tickets"))
      return renderEmailLayout(`Reply on ticket ${ticketNumber}: ${ticketSubject}`, {
        tone: "warning",
        statusLabel: "Reply posted",
        preheader: `HypeBite Support replied to ticket ${ticketNumber}.`,
        heading: `New reply on ${ticketNumber}`,
        paragraphs: [
          `HypeBite Support posted a reply to "${ticketSubject}".`,
          "Open your ticket to read the full response and reply.",
        ],
        rows: [
          { label: "Ticket", value: ticketNumber, monospace: true },
          { label: "Subject", value: ticketSubject },
          { label: "Status", value: "Awaiting your reply" },
        ],
        cta: { label: "Read reply", url },
      })
    }

    default: {
      const subject = pickText(payload, ["subject", "title"]) ?? "Update from HypeBite"
      const message =
        pickText(payload, ["message"]) ??
        "There is a new update on your HypeBite account."
      const url = sanitizeHttpUrl(payload.url, dashboardUrl)

      return renderEmailLayout(subject, {
        tone: "neutral",
        preheader: message,
        heading: subject,
        paragraphs: [message],
        cta: { label: "Open dashboard", url },
      })
    }
  }
}
