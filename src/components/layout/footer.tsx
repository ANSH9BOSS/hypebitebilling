import { ArrowUpRight } from "lucide-react"
import { CONTACT_MAILBOXES, OFFICIAL_LINKS } from "../../catalog/data"
import { RouteLink } from "../../router"
import { HypeBiteWordmark } from "../brand"
import { CopyButton } from "../ui/motion-primitives"

export function Footer() {
  return (
    <footer className="border-t border-border bg-surface-subtle">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <RouteLink
              to="/"
              className="inline-flex rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              <HypeBiteWordmark />
            </RouteLink>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted-foreground">
              Minecraft, game, Discord bot, VPS, and custom VDS hosting in Delhi, Mumbai, and Noida.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
              <span>Delhi</span>
              <span aria-hidden="true">·</span>
              <span>Mumbai</span>
              <span aria-hidden="true">·</span>
              <span>Noida</span>
            </div>
          </div>

          <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:col-span-8">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
                Hosting
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm text-muted-foreground">
                <li>
                  <RouteLink to="/minecraft/budget" className="transition-colors hover:text-foreground">
                    Minecraft Servers
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/minecraft/testing" className="transition-colors hover:text-foreground">
                    Hourly Testing Lab
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/discord-bots" className="transition-colors hover:text-foreground">
                    Discord Bot Hosting
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/games" className="transition-colors hover:text-foreground">
                    Game Servers (15 Titles)
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/vps" className="transition-colors hover:text-foreground">
                    VPS Hosting
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/#vds-hosting" className="transition-colors hover:text-foreground">
                    Custom VDS
                  </RouteLink>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
                Official Links
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm text-muted-foreground">
                <li>
                  <a
                    href={OFFICIAL_LINKS.website}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
                  >
                    Website
                    <ArrowUpRight className="size-3.5 opacity-60" aria-hidden="true" />
                  </a>
                </li>
                <li>
                  <a
                    href={OFFICIAL_LINKS.controlPanel}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
                  >
                    Control Panel
                    <ArrowUpRight className="size-3.5 opacity-60" aria-hidden="true" />
                  </a>
                </li>
                <li>
                  <a
                    href={OFFICIAL_LINKS.billingPortal}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
                  >
                    Billing Portal
                    <ArrowUpRight className="size-3.5 opacity-60" aria-hidden="true" />
                  </a>
                </li>
                <li>
                  <a
                    href={OFFICIAL_LINKS.statusPage}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
                  >
                    Status Page
                    <ArrowUpRight className="size-3.5 opacity-60" aria-hidden="true" />
                  </a>
                </li>
                <li>
                  <a
                    href={OFFICIAL_LINKS.vdsDiscordOrder}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
                  >
                    VDS Orders (Discord)
                    <ArrowUpRight className="size-3.5 opacity-60" aria-hidden="true" />
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
                Policies &amp; Support
              </h3>
              <ul className="mt-4 space-y-2.5 text-sm text-muted-foreground">
                <li>
                  <RouteLink to="/pricing" className="transition-colors hover:text-foreground">
                    Plans &amp; Pricing (INR)
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/contact" className="transition-colors hover:text-foreground">
                    Contact Us
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/terms" className="transition-colors hover:text-foreground">
                    Terms &amp; Conditions
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/refund-policy" className="transition-colors hover:text-foreground">
                    Refunds &amp; Cancellations
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/privacy" className="transition-colors hover:text-foreground">
                    Privacy Policy
                  </RouteLink>
                </li>
                <li>
                  <RouteLink to="/delivery-policy" className="transition-colors hover:text-foreground">
                    Service Delivery Policy
                  </RouteLink>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
                Contact Mailboxes
              </h3>
              <ul className="mt-4 space-y-2 text-xs text-muted-foreground">
                {CONTACT_MAILBOXES.map((box) => (
                  <li key={box.email} className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="block text-foreground/85">{box.department}</span>
                      <a
                        href={`mailto:${box.email}`}
                        className="block break-all font-mono text-[11px] leading-snug text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {box.email}
                      </a>
                    </div>
                    <CopyButton text={box.email} label="" copiedLabel="Copied" className="shrink-0 px-1.5" />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} HypeBite Hosting. All prices in INR (₹).</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <RouteLink to="/contact" className="hover:text-foreground">
              Contact
            </RouteLink>
            <RouteLink to="/terms" className="hover:text-foreground">
              Terms
            </RouteLink>
            <RouteLink to="/refund-policy" className="hover:text-foreground">
              Refund Policy
            </RouteLink>
            <RouteLink to="/privacy" className="hover:text-foreground">
              Privacy Policy
            </RouteLink>
            <RouteLink to="/delivery-policy" className="hover:text-foreground">
              Service Delivery
            </RouteLink>
            <RouteLink to="/pricing" className="hover:text-foreground">
              Pricing
            </RouteLink>
            <RouteLink to="/invoices" className="hover:text-foreground">
              Billing
            </RouteLink>
            <RouteLink to="/auth" className="hover:text-foreground">
              Sign in
            </RouteLink>
          </div>
        </div>
      </div>
    </footer>
  )
}
