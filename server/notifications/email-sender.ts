import nodemailer, { type Transporter } from "nodemailer"
import { config } from "../config.ts"
import type { DeliveryOutcome } from "./discord-sender.ts"
import type { EmailMessagePayload } from "./templates.ts"

let cachedTransporter: Transporter | null = null

function getSmtpTransporter(): Transporter | null {
  if (!config.SMTP_HOST) return null
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT ?? (config.SMTP_SECURE ? 465 : 587),
      secure: config.SMTP_SECURE,
      auth:
        config.SMTP_USER && config.SMTP_PASS
          ? {
              user: config.SMTP_USER,
              pass: config.SMTP_PASS,
            }
          : undefined,
      connectionTimeout: 10_000,
      socketTimeout: 15_000,
    })
  }
  return cachedTransporter
}

export function resolveActiveEmailProvider(): "resend" | "smtp" | "console" | "disabled" {
  if (config.EMAIL_PROVIDER === "console") return "console"
  if (config.EMAIL_PROVIDER === "disabled") return "disabled"
  if (config.EMAIL_PROVIDER === "resend") return config.RESEND_API_KEY ? "resend" : "disabled"
  if (config.EMAIL_PROVIDER === "smtp") return config.SMTP_HOST ? "smtp" : "disabled"
  // auto
  if (config.RESEND_API_KEY) return "resend"
  if (config.SMTP_HOST) return "smtp"
  return "disabled"
}

export async function sendEmail(to: string, message: EmailMessagePayload, eventType: string): Promise<DeliveryOutcome> {
  const provider = resolveActiveEmailProvider()

  if (provider === "disabled") {
    return {
      kind: "not_configured",
      provider: "email",
      error: "No email provider configured (set SMTP_HOST or RESEND_API_KEY)",
    }
  }

  if (provider === "console") {
    console.log(`[email:console] event=${eventType} to=${to} subject="${message.subject}"`)
    return {
      kind: "sent",
      provider: "console",
      messageId: `console-${Date.now()}`,
      httpStatus: 200,
    }
  }

  if (provider === "resend") {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: config.EMAIL_FROM,
          to: [to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: AbortSignal.timeout(12_000),
      })

      const body = (await res.json().catch(() => null)) as { id?: string; message?: string } | null
      if (res.ok) {
        return {
          kind: "sent",
          provider: "resend",
          messageId: body?.id ?? null,
          httpStatus: res.status,
        }
      }
      if (res.status === 429) {
        return {
          kind: "rate_limited",
          provider: "resend",
          httpStatus: 429,
          retryAfterMs: 10_000,
          error: body?.message ?? "Resend rate limited",
        }
      }
      if (res.status >= 500) {
        return {
          kind: "temporary_error",
          provider: "resend",
          httpStatus: res.status,
          error: body?.message ?? `Resend error (${res.status})`,
        }
      }
      return {
        kind: "permanent_error",
        provider: "resend",
        httpStatus: res.status,
        error: body?.message ?? `Resend rejected message (${res.status})`,
      }
    } catch (err) {
      return {
        kind: "temporary_error",
        provider: "resend",
        error: (err as Error).message,
      }
    }
  }

  // SMTP via nodemailer
  const transporter = getSmtpTransporter()
  if (!transporter) {
    return {
      kind: "not_configured",
      provider: "smtp",
      error: "SMTP_HOST is not configured",
    }
  }

  try {
    const info = await transporter.sendMail({
      from: config.EMAIL_FROM,
      to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    })
    return {
      kind: "sent",
      provider: "smtp",
      messageId: info.messageId ?? null,
      httpStatus: 250,
    }
  } catch (err) {
    const e = err as { responseCode?: number; code?: string; message: string }
    const permanent = typeof e.responseCode === "number" && e.responseCode >= 500 && e.responseCode < 600 && e.responseCode !== 554
    return {
      kind: permanent ? "permanent_error" : "temporary_error",
      provider: "smtp",
      httpStatus: e.responseCode,
      errorCode: e.code,
      error: e.message,
    }
  }
}
