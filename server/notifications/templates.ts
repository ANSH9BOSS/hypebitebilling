import { config } from "../config.ts"

export type NotificationDomain = "auth" | "billing" | "hosting" | "support"
export type NotificationChannel = "discord_dm" | "email"

export interface DiscordEmbedPayload {
  content?: string
  embeds: Array<{
    title: string
    description: string
    color: number
    fields?: Array<{ name: string; value: string; inline?: boolean }>
    footer?: { text: string }
    timestamp?: string
  }>
}

export interface EmailMessagePayload {
  subject: string
  text: string
  html: string
}

const AMBER_HEX = 0xf59e0b
const GREEN_HEX = 0x4ade80
const RED_HEX = 0xef6a5e

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function formatTime(iso?: unknown): string {
  const date = typeof iso === "string" ? new Date(iso) : new Date()
  if (Number.isNaN(date.getTime())) return new Date().toUTCString()
  return date.toUTCString()
}

function wrapEmailHtml(title: string, bodyHtml: string, cta?: { label: string; url: string }): string {
  const buttonHtml = cta
    ? `<div style="margin:24px 0 8px;">
         <a href="${escapeHtml(cta.url)}" style="display:inline-block;background:#f59e0b;color:#14110b;font-weight:600;text-decoration:none;padding:12px 22px;border-radius:10px;font-size:15px;">
           ${escapeHtml(cta.label)}
         </a>
       </div>
       <p style="margin:12px 0 0;font-size:12px;color:#a49f95;word-break:break-all;">
         Or copy this link: <a href="${escapeHtml(cta.url)}" style="color:#fbbf24;">${escapeHtml(cta.url)}</a>
       </p>`
    : ""

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#121210;color:#f4f2ed;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#121210;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#191816;border:1px solid #2e2b26;border-radius:18px;padding:32px;">
            <tr>
              <td>
                <div style="font-size:17px;font-weight:700;letter-spacing:-0.02em;color:#f4f2ed;margin-bottom:20px;">
                  <img src="${escapeHtml(config.canonicalAppUrl)}/hypebite-logo.png" alt="HypeBite Hosting" width="28" height="28" style="display:inline-block;vertical-align:middle;margin-right:8px;" />
                  <span style="vertical-align:middle;">HypeBite <span style="color:#a49f95;font-weight:500;">Hosting</span></span>
                </div>
                <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#f4f2ed;">${escapeHtml(title)}</h1>
                <div style="font-size:15px;line-height:1.6;color:#d6d2c9;">${bodyHtml}</div>
                ${buttonHtml}
                <hr style="border:none;border-top:1px solid #2e2b26;margin:28px 0 16px;" />
                <p style="margin:0;font-size:12px;color:#a49f95;">
                  HypeBite Hosting · <a href="${escapeHtml(config.canonicalAppUrl)}/account/security" style="color:#a49f95;">Account Security</a>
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

export function renderDiscordDm(eventType: string, payload: Record<string, unknown>): DiscordEmbedPayload {
  const securityUrl = `${config.canonicalAppUrl}/account/security`
  const timestamp = typeof payload.occurredAt === "string" ? payload.occurredAt : new Date().toISOString()

  switch (eventType) {
    case "auth.signin": {
      const method = String(payload.method ?? "Email & Password")
      const when = formatTime(timestamp)
      return {
        embeds: [
          {
            title: "New sign-in to HypeBite Hosting",
            description: `A new session was created for your HypeBite account.\n\nIf this wasn't you, review your active sessions and revoke access immediately at [Account Security](${securityUrl}).`,
            color: AMBER_HEX,
            fields: [
              { name: "Method", value: method, inline: true },
              { name: "Time (UTC)", value: when, inline: true },
              ...(payload.ipAddress ? [{ name: "IP", value: String(payload.ipAddress), inline: true }] : []),
            ],
            footer: { text: "HypeBite Hosting Security" },
            timestamp,
          },
        ],
      }
    }

    case "auth.discord_linked": {
      const email = payload.email ? String(payload.email) : "your account"
      return {
        embeds: [
          {
            title: "Welcome to HypeBite Hosting!",
            description: `Your Discord account is now linked to **${email}**.\n\nYou'll receive sign-in alerts and important security updates right here. Manage your linked account and sessions anytime in [Account Security](${securityUrl}).`,
            color: GREEN_HEX,
            footer: { text: "HypeBite Hosting" },
            timestamp,
          },
        ],
      }
    }

    case "auth.password_reset_done":
      return {
        embeds: [
          {
            title: "Password reset completed",
            description: `Your HypeBite Hosting password was reset and all previous sessions were revoked.\n\nIf you didn't make this change, secure your account immediately at [Account Security](${securityUrl}).`,
            color: RED_HEX,
            fields: [{ name: "Time (UTC)", value: formatTime(timestamp), inline: true }],
            footer: { text: "HypeBite Hosting Security Alert" },
            timestamp,
          },
        ],
      }

    case "auth.email_changed": {
      const oldEmail = String(payload.oldEmail ?? "previous email")
      const newEmail = String(payload.newEmail ?? "new email")
      return {
        embeds: [
          {
            title: "Account email changed",
            description: `Your HypeBite account email was updated from **${oldEmail}** to **${newEmail}**.\n\nIf you didn't authorize this change, check [Account Security](${securityUrl}) immediately.`,
            color: RED_HEX,
            fields: [{ name: "Time (UTC)", value: formatTime(timestamp), inline: true }],
            footer: { text: "HypeBite Hosting Security Alert" },
            timestamp,
          },
        ],
      }
    }

    case "auth.discord_replaced": {
      const newUsername = String(payload.newDiscordUsername ?? "new Discord account")
      const oldUsername = String(payload.oldDiscordUsername ?? "previous Discord account")
      return {
        embeds: [
          {
            title: "Discord link replaced",
            description: `The Discord account linked to your HypeBite account was changed from **${oldUsername}** to **${newUsername}**.\n\nIf you didn't do this, revoke active sessions and update your password at [Account Security](${securityUrl}).`,
            color: RED_HEX,
            fields: [{ name: "Time (UTC)", value: formatTime(timestamp), inline: true }],
            footer: { text: "HypeBite Hosting Security Alert" },
            timestamp,
          },
        ],
      }
    }

    default:
      return {
        embeds: [
          {
            title: String(payload.title ?? "HypeBite Hosting Notification"),
            description: String(payload.message ?? `Visit [Account Security](${securityUrl}) for details.`),
            color: AMBER_HEX,
            footer: { text: "HypeBite Hosting" },
            timestamp,
          },
        ],
      }
  }
}

export function renderEmail(eventType: string, payload: Record<string, unknown>): EmailMessagePayload {
  const securityUrl = `${config.canonicalAppUrl}/account/security`
  const dashboardUrl = `${config.canonicalAppUrl}/dashboard`
  const timestamp = formatTime(payload.occurredAt)

  switch (eventType) {
    case "auth.email_verification": {
      const url = String(payload.url ?? `${config.canonicalAppUrl}/verify-email`)
      const subject = "Verify your HypeBite Hosting email"
      const text = `Welcome to HypeBite Hosting!\n\nConfirm your email address by opening this link:\n${url}\n\nIf you didn't create an account, you can safely ignore this message.`
      const html = wrapEmailHtml(
        "Verify your email address",
        `<p>Thanks for joining HypeBite Hosting. Please confirm your email address to complete account setup.</p>`,
        { label: "Verify email", url }
      )
      return { subject, text, html }
    }

    case "auth.email_welcome": {
      const name = String(payload.name ?? "there")
      const subject = "Welcome to HypeBite Hosting"
      const text = `Hi ${name},\n\nYour HypeBite Hosting account is ready. Open your dashboard:\n${dashboardUrl}\n\nManage security settings anytime:\n${securityUrl}`
      const html = wrapEmailHtml(
        "Welcome to HypeBite Hosting",
        `<p>Hi ${escapeHtml(name)},</p><p>Your account is ready. You can review your linked Discord account, active sessions, and security settings from the console.</p>`,
        { label: "Open dashboard", url: dashboardUrl }
      )
      return { subject, text, html }
    }

    case "auth.password_reset_request": {
      const url = String(payload.url ?? `${config.canonicalAppUrl}/reset-password`)
      const expiresMinutes = Number(payload.expiresMinutes ?? 30)
      const subject = "Reset your HypeBite Hosting password"
      const text = `We received a request to reset your HypeBite Hosting password.\n\nUse this one-time link within ${expiresMinutes} minutes:\n${url}\n\nIf you didn't request this, you can ignore this email.`
      const html = wrapEmailHtml(
        "Reset your password",
        `<p>We received a request to reset the password for your HypeBite Hosting account. This link works once and expires in ${expiresMinutes} minutes.</p><p>If you didn't request a reset, you can safely ignore this email.</p>`,
        { label: "Reset password", url }
      )
      return { subject, text, html }
    }

    case "auth.password_reset_done": {
      const subject = "Your HypeBite Hosting password was reset"
      const text = `Your HypeBite Hosting password was changed at ${timestamp}. All previous sessions were signed out.\n\nIf you didn't do this, secure your account immediately: ${securityUrl}`
      const html = wrapEmailHtml(
        "Password reset confirmed",
        `<p>Your HypeBite Hosting password was reset on <strong>${escapeHtml(timestamp)}</strong>, and all previously active sessions were revoked.</p><p>If you did not make this change, contact support and review your account security immediately.</p>`,
        { label: "Open Account Security", url: securityUrl }
      )
      return { subject, text, html }
    }

    case "auth.email_changed": {
      const oldEmail = String(payload.oldEmail ?? "previous email")
      const newEmail = String(payload.newEmail ?? "new email")
      const subject = "Security alert: your HypeBite email was changed"
      const text = `Your HypeBite Hosting email changed from ${oldEmail} to ${newEmail} at ${timestamp}.\n\nIf you didn't authorize this, review Account Security: ${securityUrl}`
      const html = wrapEmailHtml(
        "Account email changed",
        `<p>Your HypeBite Hosting account email was changed from <strong>${escapeHtml(oldEmail)}</strong> to <strong>${escapeHtml(newEmail)}</strong> at <strong>${escapeHtml(timestamp)}</strong>.</p><p>If you did not authorize this change, open Account Security immediately.</p>`,
        { label: "Review Account Security", url: securityUrl }
      )
      return { subject, text, html }
    }

    case "auth.discord_replaced": {
      const oldUsername = String(payload.oldDiscordUsername ?? "previous Discord account")
      const newUsername = String(payload.newDiscordUsername ?? "new Discord account")
      const subject = "Security alert: your linked Discord account was replaced"
      const text = `Your linked Discord account was replaced from ${oldUsername} to ${newUsername} at ${timestamp}.\n\nReview Account Security: ${securityUrl}`
      const html = wrapEmailHtml(
        "Discord link replaced",
        `<p>Your linked Discord account was changed from <strong>${escapeHtml(oldUsername)}</strong> to <strong>${escapeHtml(newUsername)}</strong> at <strong>${escapeHtml(timestamp)}</strong>.</p><p>If this wasn't you, revoke active sessions and change your password right away.</p>`,
        { label: "Review Account Security", url: securityUrl }
      )
      return { subject, text, html }
    }

    case "auth.signin": {
      const method = String(payload.method ?? "Email & Password")
      const isFallback = Boolean(payload.dmFallback)
      const subject = isFallback
        ? "Sign-in alert (Discord DM unavailable) — HypeBite Hosting"
        : "New sign-in to HypeBite Hosting"
      const fallbackNote = isFallback
        ? `<p style="color:#fbbf24;">We tried sending this alert to your Discord DMs first, but it couldn't be delivered (for example, DMs are disabled for our bot).</p>`
        : ""
      const text = `${isFallback ? "We could not deliver this alert via Discord DM.\n\n" : ""}A new sign-in occurred on your HypeBite Hosting account.\n\nMethod: ${method}\nTime (UTC): ${timestamp}\n\nReview sessions: ${securityUrl}`
      const html = wrapEmailHtml(
        "New sign-in detected",
        `${fallbackNote}<p>A new session was created for your HypeBite Hosting account.</p><ul><li><strong>Method:</strong> ${escapeHtml(method)}</li><li><strong>Time (UTC):</strong> ${escapeHtml(timestamp)}</li></ul>`,
        { label: "Open Account Security", url: securityUrl }
      )
      return { subject, text, html }
    }

    case "auth.discord_linked": {
      const isFallback = Boolean(payload.dmFallback)
      const subject = isFallback
        ? "Welcome to HypeBite Hosting (Discord DM unavailable)"
        : "Discord account linked — HypeBite Hosting"
      const text = `${isFallback ? "We tried sending your welcome DM on Discord, but DMs could not be delivered.\n\n" : ""}Your Discord account is now linked to HypeBite Hosting.\n\nManage security settings: ${securityUrl}`
      const html = wrapEmailHtml(
        "Discord linked",
        `${isFallback ? `<p style="color:#fbbf24;">We couldn't deliver your welcome DM on Discord — please enable DMs from server members/bots if you'd like Discord security alerts.</p>` : ""}<p>Your Discord account is now linked to HypeBite Hosting.</p>`,
        { label: "Open Account Security", url: securityUrl }
      )
      return { subject, text, html }
    }

    default: {
      const subject = String(payload.subject ?? "Notification from HypeBite Hosting")
      const message = String(payload.message ?? "")
      return {
        subject,
        text: `${message}\n\n${securityUrl}`,
        html: wrapEmailHtml(subject, `<p>${escapeHtml(message)}</p>`, { label: "Open console", url: dashboardUrl }),
      }
    }
  }
}
