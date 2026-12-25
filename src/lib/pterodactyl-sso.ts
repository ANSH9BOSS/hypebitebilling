import { apiJson } from "./auth-client"

/**
 * Initiates a short-lived, single-use Pterodactyl SSO handoff using a hidden
 * cross-origin POST form so tickets never appear in URLs, history, or Referer headers.
 */
export async function openPterodactylSso(serviceId?: string): Promise<{
  ok: boolean
  error?: string
  fallbackUrl?: string
}> {
  const res = await apiJson<{
    actionUrl?: string
    ticket?: string
    error?: string
    fallbackUrl?: string
  }>("/api/pterodactyl/sso", {
    method: "POST",
    body: JSON.stringify(serviceId ? { serviceId } : {}),
  })

  if (!res.ok || !res.data?.actionUrl || !res.data?.ticket) {
    return {
      ok: false,
      error: res.data?.error || "Single sign-on is temporarily unavailable.",
      fallbackUrl: res.data?.fallbackUrl || "https://panel.hypebite.host/auth/login",
    }
  }

  const form = document.createElement("form")
  form.method = "POST"
  form.action = res.data.actionUrl
  form.target = "_blank"
  form.rel = "noopener"
  form.style.display = "none"

  const input = document.createElement("input")
  input.type = "hidden"
  input.name = "ticket"
  input.value = res.data.ticket
  form.appendChild(input)

  document.body.appendChild(form)
  form.submit()
  setTimeout(() => form.remove(), 1000)

  return { ok: true }
}
