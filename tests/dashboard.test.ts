import { describe, expect, it } from "vitest"
import { renderDiscordDm, renderEmail } from "../server/notifications/templates.ts"

describe("support ticket notification templates", () => {
  it("renders ticket_created Discord embed and email with escaped text and canonical URL", () => {
    const payload = {
      ticketNumber: "TK-1001",
      ticketSubject: "<script>alert(1)</script> @everyone Node help",
      url: "https://billing.hypebite.host/dashboard/tickets/tk-1",
    }

    const dm = renderDiscordDm("support.ticket_created", payload)
    expect(dm.allowed_mentions).toEqual({ parse: [] })
    expect(dm.embeds[0].title).toContain("TK-1001")
    expect(dm.embeds[0].description).not.toMatch(/@everyone(?!\u200b)/)
    expect(dm.components?.[0].components[0].url).toBe("https://billing.hypebite.host/dashboard/tickets/tk-1")

    const mail = renderEmail("support.ticket_created", payload)
    expect(mail.subject).toContain("TK-1001")
    expect(mail.html).not.toContain("<script>")
    expect(mail.html).toContain("&lt;script&gt;")
    expect(mail.text).toContain("https://billing.hypebite.host/dashboard/tickets/tk-1")
  })

  it("renders ticket_replied Discord embed and email with awaiting reply status", () => {
    const payload = {
      ticketNumber: "TK-1002",
      ticketSubject: "Billing address question",
      url: "https://billing.hypebite.host/dashboard/tickets/tk-2",
    }

    const dm = renderDiscordDm("support.ticket_replied", payload)
    expect(dm.embeds[0].title).toContain("TK-1002")
    expect(dm.embeds[0].fields?.some((f) => f.value.includes("Awaiting"))).toBe(true)

    const mail = renderEmail("support.ticket_replied", payload)
    expect(mail.subject).toContain("TK-1002")
    expect(mail.html).toContain("Read reply")
  })
})
