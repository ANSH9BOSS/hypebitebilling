import fs from "node:fs"
import { describe, expect, it } from "vitest"
import { LEGAL_DOCUMENTS, PENDING_BUSINESS_DETAILS } from "../server/routes/launch-ops.ts"

describe("Phase 1–5 Launch Readiness Invariants", () => {
  it("provides all 6 extended legal drafts and flags all 12 unapproved business details", () => {
    const slugs = LEGAL_DOCUMENTS.map((d) => d.slug)
    expect(slugs).toEqual(["sla", "acceptable-use", "cookie-policy", "abuse", "cancellation-policy", "affiliate-terms"])
    expect(LEGAL_DOCUMENTS.every((d) => d.requiresLegalReview)).toBe(true)
    expect(PENDING_BUSINESS_DETAILS.length).toBe(12)
  })

  it("keeps migration 026 safe by default with targeted seq_scan indexes", () => {
    const mig = fs.readFileSync("server/db/migrations/026_monitoring_beta_launch_legal.sql", "utf8")
    expect(mig).toContain("notification_jobs_queue_idx")
    expect(mig).toContain("invoices_awaiting_due_idx")
    expect(mig).toContain("services_active_renewal_idx")
    expect(mig).toContain(`"discord_alerts_enabled" boolean NOT NULL DEFAULT false`)
    expect(mig).toContain(`"daily_report_enabled" boolean NOT NULL DEFAULT false`)
    expect(mig).toContain(`"auto_restart_enabled" boolean NOT NULL DEFAULT false`)
    expect(mig).toContain(`"private_beta_enabled" boolean NOT NULL DEFAULT false`)
  })

  it("gates launch controls with requireRecentAuth and keeps public status sanitized", () => {
    const src = fs.readFileSync("server/routes/launch-ops.ts", "utf8")
    expect(src).toContain("launchAdminRouter.use(requireOnboardingComplete, requireOwner)")
    expect(src).toContain('"/launch/controls", requireRecentAuth')
    expect(src).toContain("public_visible")
    expect(src).toContain("NEVER exposes internal IPs")
  })
})
