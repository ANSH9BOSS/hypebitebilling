import { describe, expect, it } from "vitest"
import { isCrawlablePolicyOrPricingPath } from "../server/lib/policy-html.ts"
import { renderEmail } from "../server/notifications/templates.ts"
import { PUBLIC_POLICY_SLUGS } from "../server/routes/policies.ts"

describe("Cashfree whitelisting policy pages", () => {
  it("exposes all 5 required policy slugs", () => {
    expect(PUBLIC_POLICY_SLUGS).toEqual([
      "contact",
      "terms",
      "refund-policy",
      "privacy",
      "delivery-policy",
    ])
  })

  it("recognizes policy and pricing paths for crawlable HTTP 200 HTML injection", () => {
    expect(isCrawlablePolicyOrPricingPath("/contact")).toBe(true)
    expect(isCrawlablePolicyOrPricingPath("/terms")).toBe(true)
    expect(isCrawlablePolicyOrPricingPath("/refund-policy/")).toBe(true)
    expect(isCrawlablePolicyOrPricingPath("/privacy")).toBe(true)
    expect(isCrawlablePolicyOrPricingPath("/delivery-policy")).toBe(true)
    expect(isCrawlablePolicyOrPricingPath("/pricing")).toBe(true)
    expect(isCrawlablePolicyOrPricingPath("/admin/website/policies")).toBe(false)
    expect(isCrawlablePolicyOrPricingPath("/dashboard")).toBe(false)
  })

  it("renders escaped contact inquiry email notifications", () => {
    const email = renderEmail("support.contact_inquiry", {
      referenceId: "HB-INQ-123456",
      senderName: "Alex <script>alert(1)</script>",
      senderEmail: "alex@example.com",
      department: "billing",
      subject: "Invoice question",
      message: "Need help with invoice INV-100 & payment.",
      url: "https://billing.hypebite.host/admin/tickets/inquiries",
    })
    expect(email.subject).toContain("HB-INQ-123456")
    expect(email.html).toContain("HB-INQ-123456")
    expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(email.html).not.toContain("<script>alert(1)</script>")
    expect(email.text).toContain("billing")
    expect(email.text).toContain("alex@example.com")
  })
})
