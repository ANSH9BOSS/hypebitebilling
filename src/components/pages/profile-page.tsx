import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Shield,
  UserRound,
} from "lucide-react"
import * as React from "react"
import { apiJson } from "../../lib/auth-client"
import { RouteLink } from "../../router"
import { useTheme, type ThemePreference } from "../../theme"
import { DiscordIcon } from "../brand"

export interface UserProfileData {
  firstName: string
  lastName: string
  phoneCountryCode: string
  phoneNumber: string
  companyName: string
  taxId: string
  addressLine1: string
  addressLine2: string
  city: string
  stateRegion: string
  postalCode: string
  country: string
  themePreference: ThemePreference
  language: "en"
  billingContactPreference: "account_email" | "discord_and_email"
  notifyProductUpdates: boolean
  notifySupportUpdates: boolean
  notifyMarketing: boolean
  updatedAt: string | null
}

interface ProfileResponse {
  user: {
    id: string
    name: string
    email: string
    emailVerified: boolean
    image: string | null
    role: string
    isStaff: boolean
    twoFactorEnabled: boolean
    hasPassword: boolean
  }
  profile: UserProfileData
  completion: {
    percent: number
    complete: boolean
    billingReady: boolean
    missingFields: string[]
  }
  discord: {
    discordUserId: string
    username: string
    globalName: string | null
    avatar: string | null
    linkedAt: string
    guildMembershipStatus?: string
    guildMembershipCheckedAt?: string | null
    guildMembershipError?: string | null
  } | null
  providers: {
    discordOAuthConfigured: boolean
    discordGuildConfigured: boolean
    discordInviteUrl: string | null
  }
}

const COUNTRY_CODES = ["+91", "+1", "+44", "+61", "+65", "+49", "+33", "+971", "+81"]

const panel = "rounded-2xl border border-border bg-card p-6 text-card-foreground"
const inputClass =
  "mt-1.5 block h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
const labelClass = "block text-xs font-medium text-muted-foreground"

function guildStatusBadge(status: string | undefined) {
  switch (status) {
    case "joined":
    case "already_member":
      return {
        label: "Membership confirmed",
        detail: "You are in the HypeBite community Discord server.",
        cls: "border-success/35 bg-success/10 text-success",
        canJoin: false,
      }
    case "pending_screening":
      return {
        label: "Complete server rules in Discord.",
        detail: "Finish membership screening inside Discord to unlock all channels.",
        cls: "border-warning/35 bg-warning/10 text-warning",
        canJoin: true,
      }
    case "banned":
      return {
        label: "Restricted from server",
        detail: "This Discord account cannot be added to the HypeBite server.",
        cls: "border-destructive/35 bg-destructive/10 text-destructive",
        canJoin: false,
      }
    case "missing_scope":
      return {
        label: "Permission needed",
        detail: "Grant fresh Discord authorization to join the HypeBite community server.",
        cls: "border-warning/35 bg-warning/10 text-warning",
        canJoin: true,
      }
    case "not_configured":
      return {
        label: "Pending server setup",
        detail: "Community auto-join is not enabled yet. You can use the invite link below.",
        cls: "border-border bg-surface-subtle text-muted-foreground",
        canJoin: false,
      }
    case "failed":
      return {
        label: "Needs attention",
        detail: "Automatic join did not finish. Retry below or use the public invite link.",
        cls: "border-warning/35 bg-warning/10 text-warning",
        canJoin: true,
      }
    default:
      return {
        label: "Not verified yet",
        detail: "Click Join HypeBite Discord to confirm or restore your server membership.",
        cls: "border-border bg-surface-subtle text-muted-foreground",
        canJoin: true,
      }
  }
}

export function ProfilePage({
  queryParams,
  onNavigate,
  onRefreshAuth,
}: {
  queryParams: URLSearchParams
  onNavigate: (path: string) => void
  onRefreshAuth: () => Promise<void>
}) {
  const { setPreference } = useTheme()
  const [data, setData] = React.useState<ProfileResponse | null>(null)
  const [draft, setDraft] = React.useState<UserProfileData | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({})
  const [notice, setNotice] = React.useState<{ tone: "success" | "error" | "warning"; text: string } | null>(null)

  // Initial password setup for Discord-only customers
  const [newPassword, setNewPassword] = React.useState("")
  const [confirmPassword, setConfirmPassword] = React.useState("")
  const [settingPw, setSettingPw] = React.useState(false)

  const load = React.useCallback(async () => {
    setLoading(true)
    try {
      const res = await apiJson<ProfileResponse>("/api/account/profile")
      if (res.status === 401) {
        onNavigate("/auth?returnTo=/profile")
        return
      }
      if (res.ok) {
        setData(res.data)
        setDraft(res.data.profile)
      }
    } finally {
      setLoading(false)
    }
  }, [onNavigate])

  React.useEffect(() => {
    void load()
  }, [load])

  React.useEffect(() => {
    const guildParam = queryParams.get("guild")
    const errParam = queryParams.get("error")
    if (guildParam === "joined" || guildParam === "already_member") {
      setNotice({ tone: "success", text: "You're connected to the HypeBite Discord server." })
    } else if (guildParam === "pending_screening") {
      setNotice({ tone: "warning", text: "Complete server rules in Discord." })
    } else if (guildParam === "banned") {
      setNotice({ tone: "error", text: "This Discord account is restricted from joining the server." })
    } else if (guildParam === "failed" || guildParam === "missing_scope") {
      setNotice({ tone: "warning", text: "We couldn't add you automatically. Try again or use the invite link." })
    } else if (errParam === "discord_canceled") {
      setNotice({ tone: "warning", text: "Discord authorization was canceled." })
    } else if (errParam === "discord_account_mismatch") {
      setNotice({ tone: "error", text: "Authorize with the same Discord account already linked to your profile." })
    }
  }, [queryParams])

  const isDirty = React.useMemo(() => {
    if (!data || !draft) return false
    return JSON.stringify(data.profile) !== JSON.stringify(draft)
  }, [data, draft])

  const updateField = <K extends keyof UserProfileData>(key: K, value: UserProfileData[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev))
    setFieldErrors((prev) => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
    if (key === "themePreference") {
      setPreference(value as ThemePreference)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft) return
    setFieldErrors({})
    setNotice(null)

    const localErrors: Record<string, string> = {}
    if (draft.phoneNumber && !/^[0-9\s\-()]{6,20}$/.test(draft.phoneNumber.trim())) {
      localErrors.phoneNumber = "Enter a valid phone number."
    }
    if (draft.postalCode && !/^[A-Za-z0-9\s\-]{3,20}$/.test(draft.postalCode.trim())) {
      localErrors.postalCode = "Enter a valid postal code."
    }
    if (!draft.country.trim()) {
      localErrors.country = "Enter a country."
    }
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors)
      setNotice({ tone: "error", text: "Please fix the highlighted fields." })
      return
    }

    setSaving(true)
    try {
      const res = await apiJson<{
        ok?: boolean
        profile?: UserProfileData
        completion?: ProfileResponse["completion"]
        error?: string
        fieldErrors?: Record<string, string>
      }>("/api/account/profile", {
        method: "PUT",
        body: JSON.stringify({
          firstName: draft.firstName,
          lastName: draft.lastName,
          phoneCountryCode: draft.phoneCountryCode,
          phoneNumber: draft.phoneNumber,
          companyName: draft.companyName,
          taxId: draft.taxId,
          addressLine1: draft.addressLine1,
          addressLine2: draft.addressLine2,
          city: draft.city,
          stateRegion: draft.stateRegion,
          postalCode: draft.postalCode,
          country: draft.country,
          themePreference: draft.themePreference,
          language: draft.language,
          billingContactPreference: draft.billingContactPreference,
          notifyProductUpdates: draft.notifyProductUpdates,
          notifySupportUpdates: draft.notifySupportUpdates,
          notifyMarketing: draft.notifyMarketing,
        }),
      })
      if (!res.ok) {
        if (res.data.fieldErrors) setFieldErrors(res.data.fieldErrors)
        setNotice({ tone: "error", text: res.data.error || "Could not save profile settings." })
        return
      }
      if (res.data.profile && res.data.completion) {
        setData((prev) => (prev ? { ...prev, profile: res.data.profile!, completion: res.data.completion! } : prev))
        setDraft(res.data.profile)
      }
      setNotice({ tone: "success", text: "Profile settings saved." })
      await onRefreshAuth()
    } finally {
      setSaving(false)
    }
  }

  const handleCancel = () => {
    if (!data) return
    setDraft(data.profile)
    setFieldErrors({})
    setPreference(data.profile.themePreference)
    setNotice(null)
  }

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setNotice(null)
    if (newPassword.length < 8) {
      setNotice({ tone: "error", text: "Password must be at least 8 characters." })
      return
    }
    if (newPassword !== confirmPassword) {
      setNotice({ tone: "error", text: "Passwords do not match." })
      return
    }
    setSettingPw(true)
    try {
      const res = await apiJson<{ ok?: boolean; error?: string }>("/api/account/password/set", {
        method: "POST",
        body: JSON.stringify({ newPassword }),
      })
      if (!res.ok) {
        setNotice({ tone: "error", text: res.data.error || "Could not set password." })
        return
      }
      setNewPassword("")
      setConfirmPassword("")
      setData((prev) => (prev ? { ...prev, user: { ...prev.user, hasPassword: true } } : prev))
      setNotice({ tone: "success", text: "Password added to your account." })
    } finally {
      setSettingPw(false)
    }
  }

  if (loading || !data || !draft) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className={`${panel} flex items-center gap-3 text-sm text-muted-foreground`}>
          <Loader2 className="size-4 animate-spin" />
          Loading profile settings…
        </div>
      </div>
    )
  }

  const badge = guildStatusBadge(data.discord?.guildMembershipStatus)
  const avatarSrc = data.discord?.avatar
    ? `https://cdn.discordapp.com/avatars/${data.discord.discordUserId}/${data.discord.avatar}.png`
    : data.user.image
  const initials = (data.user.name || data.user.email).slice(0, 2).toUpperCase()

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-silver/75">Account</p>
          <h1 className="mt-1.5 text-3xl font-semibold tracking-[-0.025em] text-foreground">
            Profile Settings
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your account info, billing address, preferences, and Discord community connection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-44 rounded-xl border border-border bg-card px-3.5 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Billing profile</span>
              <span className="font-mono font-semibold text-foreground tabular-nums">
                {data.completion.percent}%
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${data.completion.percent}%` }}
              />
            </div>
          </div>
          <RouteLink
            to="/account/security"
            className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:border-silver/45"
          >
            <Shield className="size-4" aria-hidden="true" />
            <span>Security</span>
          </RouteLink>
        </div>
      </div>

      {/* Status notices */}
      {notice && (
        <div
          role="status"
          className={`mt-5 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            notice.tone === "success"
              ? "border-success/35 bg-success/10 text-success"
              : notice.tone === "warning"
                ? "border-warning/35 bg-warning/10 text-warning"
                : "border-destructive/35 bg-destructive/10 text-destructive"
          }`}
        >
          {notice.tone === "success" ? (
            <CheckCircle2 className="size-4 shrink-0" />
          ) : (
            <AlertCircle className="size-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {!data.completion.billingReady && (
        <div className="mt-5 rounded-xl border border-warning/30 bg-warning/8 px-4 py-3 text-xs text-warning">
          <strong>Missing billing details:</strong> {data.completion.missingFields.join(", ")}. Complete these so
          future invoices prefill accurately.
        </div>
      )}

      <form onSubmit={handleSave} noValidate className="mt-6 space-y-5">
        {/* Top Row: Overview + Account Information */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,320px)_1fr]">
          <section className={panel}>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <UserRound className="size-4 text-silver" />
              Profile overview
            </h2>
            <div className="mt-5 flex flex-col items-center text-center">
              {avatarSrc ? (
                <img
                  src={avatarSrc}
                  alt={data.user.name}
                  className="size-20 rounded-2xl border border-border object-cover"
                />
              ) : (
                <div className="grid size-20 place-items-center rounded-2xl border border-border bg-surface-subtle text-xl font-semibold text-foreground">
                  {initials}
                </div>
              )}
              <p className="mt-3 text-base font-semibold text-foreground">{data.user.name}</p>
              <p className="text-xs text-muted-foreground">{data.user.email}</p>

              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    data.user.emailVerified
                      ? "border-success/35 bg-success/10 text-success"
                      : "border-warning/35 bg-warning/10 text-warning"
                  }`}
                >
                  {data.user.emailVerified ? "Email verified" : "Email unverified"}
                </span>
                {data.discord ? (
                  <span className="rounded-full border border-discord/35 bg-discord/10 px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                    @{data.discord.username}
                  </span>
                ) : (
                  <span className="rounded-full border border-warning/35 bg-warning/10 px-2.5 py-0.5 text-[11px] font-medium text-warning">
                    Discord unlinked
                  </span>
                )}
              </div>
            </div>
          </section>

          <section className={panel}>
            <h2 className="text-sm font-semibold text-foreground">Account information</h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="pf-first" className={labelClass}>
                  First name
                </label>
                <input
                  id="pf-first"
                  type="text"
                  value={draft.firstName}
                  onChange={(e) => updateField("firstName", e.target.value)}
                  className={inputClass}
                  placeholder="Alex"
                />
              </div>
              <div>
                <label htmlFor="pf-last" className={labelClass}>
                  Last name
                </label>
                <input
                  id="pf-last"
                  type="text"
                  value={draft.lastName}
                  onChange={(e) => updateField("lastName", e.target.value)}
                  className={inputClass}
                  placeholder="Rivera"
                />
              </div>
              <div>
                <label className={labelClass}>Email address</label>
                <div className="mt-1.5 flex h-11 items-center justify-between rounded-xl border border-input bg-surface-subtle px-3.5 text-sm">
                  <span className="truncate text-foreground/90">{data.user.email}</span>
                  <RouteLink
                    to="/account/security"
                    className="ml-2 shrink-0 text-xs font-medium text-foreground underline underline-offset-4 hover:text-silver"
                  >
                    Change
                  </RouteLink>
                </div>
              </div>
              <div>
                <label htmlFor="pf-phone" className={labelClass}>
                  Phone number
                </label>
                <div className="mt-1.5 flex gap-2">
                  <select
                    aria-label="Country code"
                    value={draft.phoneCountryCode}
                    onChange={(e) => updateField("phoneCountryCode", e.target.value)}
                    className="h-11 rounded-xl border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring"
                  >
                    {COUNTRY_CODES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                  <input
                    id="pf-phone"
                    type="tel"
                    value={draft.phoneNumber}
                    onChange={(e) => updateField("phoneNumber", e.target.value)}
                    placeholder="98765 43210"
                    className={`${inputClass} mt-0 flex-1`}
                  />
                </div>
                {fieldErrors.phoneNumber && (
                  <p className="mt-1 text-xs text-destructive">{fieldErrors.phoneNumber}</p>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Billing Information */}
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Billing information</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Used to prefill checkout. Already-issued invoices keep their original billing details.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="pf-company" className={labelClass}>
                Company name (optional)
              </label>
              <input
                id="pf-company"
                type="text"
                value={draft.companyName}
                onChange={(e) => updateField("companyName", e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="pf-tax" className={labelClass}>
                Tax ID / GSTIN (optional)
              </label>
              <input
                id="pf-tax"
                type="text"
                value={draft.taxId}
                onChange={(e) => updateField("taxId", e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="pf-addr1" className={labelClass}>
                Address line 1
              </label>
              <input
                id="pf-addr1"
                type="text"
                value={draft.addressLine1}
                onChange={(e) => updateField("addressLine1", e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="pf-addr2" className={labelClass}>
                Address line 2 (optional)
              </label>
              <input
                id="pf-addr2"
                type="text"
                value={draft.addressLine2}
                onChange={(e) => updateField("addressLine2", e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="pf-city" className={labelClass}>
                City
              </label>
              <input
                id="pf-city"
                type="text"
                value={draft.city}
                onChange={(e) => updateField("city", e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="pf-state" className={labelClass}>
                State or region
              </label>
              <input
                id="pf-state"
                type="text"
                value={draft.stateRegion}
                onChange={(e) => updateField("stateRegion", e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="pf-postal" className={labelClass}>
                Postal code
              </label>
              <input
                id="pf-postal"
                type="text"
                value={draft.postalCode}
                onChange={(e) => updateField("postalCode", e.target.value)}
                className={inputClass}
              />
              {fieldErrors.postalCode && (
                <p className="mt-1 text-xs text-destructive">{fieldErrors.postalCode}</p>
              )}
            </div>
            <div>
              <label htmlFor="pf-country" className={labelClass}>
                Country
              </label>
              <input
                id="pf-country"
                type="text"
                value={draft.country}
                onChange={(e) => updateField("country", e.target.value)}
                className={inputClass}
              />
              {fieldErrors.country && (
                <p className="mt-1 text-xs text-destructive">{fieldErrors.country}</p>
              )}
            </div>
          </div>
        </section>

        {/* Preferences & Notifications */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className={panel}>
            <h2 className="text-sm font-semibold text-foreground">Account preferences</h2>
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="pf-theme" className={labelClass}>
                  Theme
                </label>
                <select
                  id="pf-theme"
                  value={draft.themePreference}
                  onChange={(e) => updateField("themePreference", e.target.value as ThemePreference)}
                  className={inputClass}
                >
                  <option value="obsidian">Obsidian (dark)</option>
                  <option value="porcelain">Porcelain (light)</option>
                  <option value="system">System</option>
                </select>
              </div>
              <div>
                <label htmlFor="pf-contact" className={labelClass}>
                  Default billing contact
                </label>
                <select
                  id="pf-contact"
                  value={draft.billingContactPreference}
                  onChange={(e) =>
                    updateField("billingContactPreference", e.target.value as UserProfileData["billingContactPreference"])
                  }
                  className={inputClass}
                >
                  <option value="account_email">Verified account email</option>
                  <option value="discord_and_email">Discord DM + verified email</option>
                </select>
              </div>
              <div>
                <label htmlFor="pf-lang" className={labelClass}>
                  Language
                </label>
                <select
                  id="pf-lang"
                  value={draft.language}
                  onChange={(e) => updateField("language", e.target.value as "en")}
                  className={inputClass}
                >
                  <option value="en">English (INR)</option>
                </select>
              </div>
            </div>
          </section>

          <section className={panel}>
            <h2 className="text-sm font-semibold text-foreground">Notifications</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Security alerts, password resets, and required billing invoices are always sent regardless of these
              settings.
            </p>
            <div className="mt-4 space-y-3">
              {(
                [
                  {
                    key: "notifyProductUpdates",
                    title: "Product updates",
                    desc: "New hosting tiers, maintenance notices, and feature updates.",
                  },
                  {
                    key: "notifySupportUpdates",
                    title: "Support updates",
                    desc: "Optional status updates and follow-ups from the support team.",
                  },
                  {
                    key: "notifyMarketing",
                    title: "Marketing & announcements",
                    desc: "Occasional offers and community news. Off by default.",
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-border bg-surface-subtle p-3.5"
                >
                  <div>
                    <p className="text-sm font-medium text-foreground">{item.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{item.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft[item.key]}
                    onChange={(e) => updateField(item.key, e.target.checked)}
                    className="mt-1 size-4 accent-primary"
                  />
                </label>
              ))}
            </div>
          </section>
        </div>

        {/* Save Bar */}
        <div className="flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-border bg-card px-5 py-4">
          {isDirty && (
            <span className="mr-auto text-xs text-warning">You have unsaved changes.</span>
          )}
          <button
            type="button"
            disabled={!isDirty || saving}
            onClick={handleCancel}
            className="inline-flex h-10 items-center rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:border-silver/45 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !isDirty}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saving && <Loader2 className="size-4 animate-spin" />}
            Save changes
          </button>
        </div>
      </form>

      {/* Bottom Row: Connected Discord & Security */}
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className={panel}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <DiscordIcon className="size-4.5 text-discord" />
              Connected Discord
            </h2>
            <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>
              {badge.label}
            </span>
          </div>

          {data.discord ? (
            <div className="mt-4 space-y-3">
              <div className="rounded-xl border border-border bg-surface-subtle p-4 text-xs">
                <p className="text-sm font-medium text-foreground">
                  {data.discord.globalName || data.discord.username}
                </p>
                <p className="mt-0.5 font-mono text-muted-foreground">ID: {data.discord.discordUserId}</p>
                <p className="mt-2 text-muted-foreground">{badge.detail}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {data.providers.discordOAuthConfigured && (badge.canJoin || data.discord.guildMembershipStatus === "joined" || data.discord.guildMembershipStatus === "already_member") && (
                  <a
                    href="/api/auth/discord/start?mode=join_guild&next=/profile"
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-discord px-4 text-sm font-medium text-discord-foreground hover:opacity-90"
                  >
                    <RefreshCw className="size-3.5" />
                    {data.discord.guildMembershipStatus === "joined" || data.discord.guildMembershipStatus === "already_member"
                      ? "Rejoin HypeBite Discord"
                      : "Join HypeBite Discord"}
                  </a>
                )}
                {data.providers.discordInviteUrl && (
                  <a
                    href={data.providers.discordInviteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground hover:border-silver/45"
                  >
                    <span>Open invite link</span>
                    <ExternalLink className="size-3.5" />
                  </a>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Continuing with Discord will also request permission to join the HypeBite community server.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              <a
                href="/api/auth/discord/start?mode=link&next=/profile"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-discord px-4 text-sm font-medium text-discord-foreground hover:opacity-90"
              >
                <DiscordIcon className="size-4" />
                Link Discord
              </a>
              <p className="text-[11px] text-muted-foreground">
                Continuing with Discord will also request permission to join the HypeBite community server.
              </p>
            </div>
          )}
        </section>

        <section className={panel}>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Shield className="size-4 text-silver" />
            Security & password
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Manage authenticator MFA, active sessions, and linked Discord replacement in Account Security.
          </p>

          {!data.user.hasPassword ? (
            <form onSubmit={handleSetPassword} className="mt-4 space-y-3 rounded-xl border border-border bg-surface-subtle p-4">
              <p className="text-xs font-medium text-foreground">
                Your account was created via Discord. Set a password to enable email/password sign-in too.
              </p>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (8+ characters)"
                className={`${inputClass} mt-0`}
              />
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className={`${inputClass} mt-0`}
              />
              <button
                type="submit"
                disabled={settingPw || !newPassword || !confirmPassword}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                {settingPw && <Loader2 className="size-4 animate-spin" />}
                Set password
              </button>
            </form>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2.5">
              <RouteLink
                to="/account/security"
                className="inline-flex h-10 items-center rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground hover:border-silver/45"
              >
                Manage MFA & sessions
              </RouteLink>
              <RouteLink
                to="/forgot-password"
                className="inline-flex h-10 items-center rounded-xl border border-border bg-background px-4 text-sm font-medium text-foreground hover:border-silver/45"
              >
                Reset password
              </RouteLink>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
