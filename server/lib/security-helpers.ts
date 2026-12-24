export function parseDeviceLabel(userAgent: string | null | undefined): string {
  if (!userAgent || !userAgent.trim()) return "Browser session"
  const ua = userAgent

  let os = "Unknown OS"
  if (/iPhone/i.test(ua)) os = "iPhone"
  else if (/iPad/i.test(ua)) os = "iPad"
  else if (/Android/i.test(ua)) os = "Android"
  else if (/Windows NT/i.test(ua)) os = "Windows"
  else if (/Macintosh|Mac OS X/i.test(ua)) os = "macOS"
  else if (/Linux/i.test(ua)) os = "Linux"

  let browser = "Browser"
  if (/Edg\//i.test(ua)) browser = "Edge"
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera"
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = "Chrome"
  else if (/Firefox\//i.test(ua)) browser = "Firefox"
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari"
  else if (/curl/i.test(ua)) browser = "HTTP client"

  return os === "Unknown OS" ? browser : `${browser} on ${os}`
}

export function maskIpAddress(ip: string | null | undefined): string | null {
  if (!ip || !ip.trim()) return null
  const clean = ip.trim()
  if (clean.includes(":")) {
    const parts = clean.split(":").filter(Boolean)
    return parts.length >= 2 ? `${parts[0]}:${parts[1]}:••••` : "IPv6"
  }
  const octets = clean.split(".")
  if (octets.length === 4) {
    return `${octets[0]}.${octets[1]}.•••.•••`
  }
  return "Masked"
}

export function formatSecurityEvent(eventType: string): { title: string; detail: string } {
  switch (eventType) {
    case "auth.signin":
      return { title: "Signed in", detail: "A new session was created." }
    case "auth.reauthenticated":
      return { title: "Identity re-confirmed", detail: "Recent authentication window refreshed." }
    case "auth.password_changed":
      return { title: "Password changed", detail: "Other active sessions were signed out." }
    case "auth.password_set":
      return { title: "Password added", detail: "Email and password sign-in enabled." }
    case "auth.password_reset_requested":
      return { title: "Password reset requested", detail: "A one-time reset link was sent to your verified email." }
    case "auth.password_reset_completed":
      return { title: "Password reset completed", detail: "All previous sessions were signed out." }
    case "auth.email_verified":
      return { title: "Email verified", detail: "Your account email was confirmed." }
    case "auth.email_change_requested":
      return { title: "Email change requested", detail: "Confirmation link sent to the new address." }
    case "auth.discord_linked":
      return { title: "Discord account linked", detail: "Discord identity connected to your account." }
    case "auth.discord_replaced":
      return { title: "Discord account replaced", detail: "Your linked Discord identity was updated." }
    case "discord.guild_join_attempt":
      return { title: "Discord server membership checked", detail: "Community server join status updated." }
    case "auth.mfa_enrolled":
      return { title: "Two-factor authentication enabled", detail: "Authenticator app verification is now active." }
    case "auth.mfa_disabled":
      return { title: "Two-factor authentication disabled", detail: "Authenticator verification was turned off." }
    case "auth.mfa_recovery_regenerated":
      return { title: "Recovery codes regenerated", detail: "Previous recovery codes were invalidated." }
    case "auth.session_revoked":
      return { title: "Session revoked", detail: "A signed-in device was signed out." }
    case "auth.other_sessions_revoked":
      return { title: "Other sessions revoked", detail: "All other signed-in devices were signed out." }
    case "account.profile_updated":
      return { title: "Profile updated", detail: "Personal or billing details saved." }
    case "account.preferences_updated":
      return { title: "Preferences updated", detail: "Theme or notification settings saved." }
    case "billing.invoice_created":
      return { title: "Invoice created", detail: "A new unpaid invoice was issued." }
    default:
      return { title: "Account activity", detail: "Security-relevant account event recorded." }
  }
}

export function formatAuthMethodLabel(method: string | null | undefined): string {
  switch (method) {
    case "discord":
      return "Discord"
    case "discord+mfa":
      return "Discord + MFA"
    case "password+mfa":
      return "Password + MFA"
    case "signup":
      return "Email signup"
    default:
      return "Email & password"
  }
}
