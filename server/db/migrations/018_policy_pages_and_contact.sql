-- Policy pages CMS (Cashfree website whitelisting readiness) & public contact form inquiries
-- No fabricated business addresses, legal registrations, refund deadlines, or guarantees.

CREATE TABLE IF NOT EXISTS "policy_pages" (
  "slug" text PRIMARY KEY,
  "title" text NOT NULL,
  "subtitle" text NOT NULL DEFAULT '',
  "meta_description" text NOT NULL DEFAULT '',
  "sections_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "missing_details_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'published' CHECK ("status" IN ('draft', 'published')),
  "version" integer NOT NULL DEFAULT 1,
  "published_at" timestamptz,
  "updated_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "policy_page_versions" (
  "id" text PRIMARY KEY,
  "slug" text NOT NULL REFERENCES "policy_pages" ("slug") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "title" text NOT NULL,
  "subtitle" text NOT NULL DEFAULT '',
  "meta_description" text NOT NULL DEFAULT '',
  "sections_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "missing_details_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'draft',
  "change_note" text NOT NULL DEFAULT '',
  "edited_by_user_id" text REFERENCES "user" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "ppv_slug_created_idx" ON "policy_page_versions" ("slug", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "contact_inquiries" (
  "id" text PRIMARY KEY,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "department" text NOT NULL CHECK ("department" IN ('general', 'support', 'billing', 'abuse', 'partnerships')),
  "subject" text NOT NULL,
  "message" text NOT NULL,
  "ip_hash" text,
  "user_agent" text,
  "status" text NOT NULL DEFAULT 'new' CHECK ("status" IN ('new', 'read', 'replied', 'spam', 'closed')),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "ci_status_created_idx" ON "contact_inquiries" ("status", "created_at" DESC);

-- Seed 5 publicly accessible pages with honest, non-fabricated HypeBite Hosting copy.
-- Every missing legal/business item is explicitly tracked in missing_details_json for owner confirmation in /admin/website/policies.

INSERT INTO "policy_pages" ("slug", "title", "subtitle", "meta_description", "sections_json", "missing_details_json", "status", "version", "published_at")
VALUES (
  'contact',
  'Contact Us',
  'Reach the HypeBite Hosting team for sales, technical support, billing questions, or abuse reports.',
  'Contact HypeBite Hosting via mail@hypebite.host, support@hypebite.host, billing@hypebite.host, Discord, or our online inquiry form.',
  $contact_json$[
    {
      "id": "how-to-reach-us",
      "heading": "Direct Contact Channels",
      "body": "HypeBite Hosting handles general inquiries, technical support, and billing requests through dedicated email addresses and our official Discord community. Signed-in customers can also open and track support tickets directly from the customer dashboard.",
      "bullets": [
        "General enquiries: mail@hypebite.host",
        "Technical support: support@hypebite.host",
        "Billing and invoices: billing@hypebite.host",
        "Abuse reports: abuse@hypebite.host",
        "Partnerships: partnerships@hypebite.host"
      ]
    },
    {
      "id": "custom-orders",
      "heading": "Custom VPS, VDS & Community Support",
      "body": "Custom VPS and VDS configurations are scoped directly with our team through the official HypeBite Discord server. If you already have an active service or invoice, include your server identifier or invoice number so we can assist you faster."
    }
  ]$contact_json$::jsonb,
  $contact_missing$[
    "Registered business/legal entity name and legal form (e.g., Sole Proprietorship, LLP, Private Limited)",
    "Physical business / registered operating address (city, state, postal code, India)",
    "Official support business hours and target response time SLA",
    "Official business phone number (if required by Cashfree onboarding)"
  ]$contact_missing$::jsonb,
  'published',
  1,
  now()
),
(
  'terms',
  'Terms & Conditions',
  'Terms governing your use of HypeBite Hosting websites, billing portal, and digital hosting services.',
  'Terms and Conditions for HypeBite Hosting covering accounts, services, payments, acceptable use, suspensions, availability, and liability.',
  $terms_json$[
    {
      "id": "acceptance",
      "heading": "1. Overview & Acceptance",
      "body": "These Terms & Conditions govern access to and use of HypeBite Hosting services provided through hypebite.host, billing.hypebite.host, and panel.hypebite.host. By creating an account, placing an order, or using any HypeBite Hosting service, you agree to follow these terms and our linked Privacy, Refund, and Service Delivery policies."
    },
    {
      "id": "accounts",
      "heading": "2. Account Responsibilities",
      "body": "You are responsible for maintaining accurate account details, verifying your email address, linking a valid Discord account where required for onboarding and alerts, and keeping your login credentials and authenticator devices secure.",
      "bullets": [
        "Public signups create customer accounts for your own authorized use.",
        "You must promptly notify support@hypebite.host if you suspect unauthorized access to your account.",
        "You are responsible for activity performed through your account, control panel credentials, and invited subusers.",
        "HypeBite Hosting may require email verification codes or two-factor authentication (2FA) for sign-in and sensitive security actions."
      ]
    },
    {
      "id": "services",
      "heading": "3. Hosting Services",
      "body": "HypeBite Hosting provides digital, self-managed game server, Minecraft, Hourly Testing Lab, Discord bot, and VPS/VDS hosting services. Available resource allocations, locations, software eggs, and billing options are displayed on each plan page and at checkout. Custom VPS and VDS plans are scoped directly with our team before invoicing.",
      "bullets": [
        "Services are provisioned strictly within the purchased RAM, CPU, storage, backup, database, and port limits.",
        "Resource availability depends on live capacity at the selected datacenter location (currently Delhi, Mumbai, and Noida where eligible).",
        "Customers remain responsible for backing up important worlds, databases, bot files, and application data."
      ]
    },
    {
      "id": "payments-renewals",
      "heading": "4. Payments, Invoicing & Renewals",
      "body": "All listed prices are denominated in Indian Rupees (INR / ₹) and generated server-side from published catalog rates. Invoices are issued before payment is collected, and unpaid pending invoices may expire automatically if not completed.",
      "bullets": [
        "Online payments are processed through Cashfree Payments (currently in verification/sandbox staging until live production activation).",
        "Recurring plans (weekly, monthly, yearly) renew according to the billing cycle shown on your invoice and service page. Hourly Testing Lab bookings do not auto-renew.",
        "When you change or cancel auto-renewal before a renewal payment is processed, future recurring charges stop while existing paid access continues as configured.",
        "Already-issued invoices retain their billed amounts and specifications even if catalog prices change later for new orders."
      ]
    },
    {
      "id": "acceptable-use",
      "heading": "5. Acceptable Usage & Prohibited Activities",
      "body": "You may use HypeBite Hosting only for lawful game hosting, bot hosting, software testing, and general compute workloads compatible with your purchased plan. You must not use our network or servers to harm others, degrade shared infrastructure, or violate applicable law.",
      "bullets": [
        "No DDoS attacks, DoS floods, packet spoofing, port scanning, network abuse, or unauthorized access attempts.",
        "No malware, phishing, credential harvesting, spam, botnets, or distribution of malicious payloads.",
        "No cryptocurrency mining or sustained abuse designed to starve shared CPU, memory, disk I/O, or bandwidth.",
        "No illegal, infringing, or harmful content prohibited under applicable Indian or international law.",
        "No attempts to bypass resource limits, container isolation, panel permissions, or billing controls."
      ]
    },
    {
      "id": "suspension-termination",
      "heading": "6. Service Suspension & Termination",
      "body": "HypeBite Hosting may suspend or terminate a service or account if an invoice remains unpaid past its due date and grace period, if an Hourly Testing Lab session expires, if we detect prohibited activity or abuse, or when required by law or security risk.",
      "bullets": [
        "Overdue services may be suspended automatically and can be restored once verified payment clears, unless suspended for abuse or policy enforcement.",
        "Accounts or services suspended for abuse or owner-imposed restrictions are not automatically reactivated by making a payment.",
        "Upon termination or end of data retention windows, server data may be permanently deleted and cannot be recovered."
      ]
    },
    {
      "id": "availability",
      "heading": "7. Service Availability & Maintenance",
      "body": "We work to keep hosting nodes, control panels, and billing systems reliable and publish platform updates through our status page (status.hypebite.host) and announcements. Scheduled or emergency maintenance, hardware faults, upstream network events, DDoS mitigation, or third-party provider outages may temporarily interrupt access."
    },
    {
      "id": "liability",
      "heading": "8. Limitation of Liability & Responsibilities",
      "body": "To the extent permitted by applicable law, HypeBite Hosting provides digital hosting services on an as-available basis and is not liable for indirect, incidental, or consequential losses, including lost game saves, community revenue, or third-party plugin failures caused by customer configuration or software updates. Where liability cannot be excluded by law, any claim is governed by applicable law after direct review by our team.",
      "callout": "Questions about these terms can be sent to mail@hypebite.host or abuse@hypebite.host for abuse reports."
    }
  ]$terms_json$::jsonb,
  $terms_missing$[
    "Full legal entity name, CIN/GSTIN (if registered), and registered business address",
    "Governing law jurisdiction and designated dispute-resolution city/courts in India",
    "Whether listed INR prices are inclusive or exclusive of GST (tax treatment)",
    "Exact overdue grace period and terminated-server data retention window to state publicly",
    "Formal uptime SLA percentage and whether SLA credits apply (remove or clarify any marketing SLA references)",
    "Minimum customer age requirement and effective date of the final legal terms"
  ]$terms_missing$::jsonb,
  'published',
  1,
  now()
),
(
  'refund-policy',
  'Refunds & Cancellations',
  'How cancellations, duplicate payments, failed provisioning, and refund requests are handled at HypeBite Hosting.',
  'Refund and Cancellation Policy for HypeBite Hosting covering eligibility, cancellations, duplicate payments, failed provisioning, auto-renewal, and hourly bookings.',
  $refund_json$[
    {
      "id": "eligibility",
      "heading": "1. Refund Eligibility",
      "body": "Because HypeBite Hosting provides digital server resources that are allocated upon payment confirmation, refund eligibility is reviewed on a case-by-case basis by our billing team unless a specific refund term is explicitly stated on your invoice or confirmed in writing. No blanket refund guarantee is implied for completed and delivered hosting terms.",
      "bullets": [
        "Verified duplicate charges for the same invoice are eligible for refund after reconciliation.",
        "Verified payments where HypeBite Hosting is unable to provision the ordered service and no acceptable alternative is agreed may be refunded or credited after review.",
        "Services suspended or terminated for acceptable-use violations or abuse are not eligible for refunds."
      ]
    },
    {
      "id": "cancellation",
      "heading": "2. Cancellation Procedure",
      "body": "You can request cancellation of a hosting service from your customer dashboard under Services, or by contacting billing@hypebite.host from your registered email address with your invoice number or server name. Cancellations take effect according to the option selected (such as end of the current billing period)."
    },
    {
      "id": "auto-renewal",
      "heading": "3. Auto-Renewal Cancellation",
      "body": "If you wish to prevent future recurring invoices or renewals, disable auto-renewal in your service management panel or submit a cancellation request before the renewal invoice is paid or processed. Stopping auto-renewal prevents future billing cycles without immediately removing an already-paid current term unless you request immediate termination."
    },
    {
      "id": "duplicate-payments",
      "heading": "4. Duplicate Payments",
      "body": "If more than one successful payment is received for the same invoice, our payment webhook handler flags the additional transaction for manual review without duplicating fulfillment or issuing a second server. Contact billing@hypebite.host with the invoice number and payment reference so our team can verify and process the reversal or refund."
    },
    {
      "id": "failed-provisioning",
      "heading": "5. Failed Server Provisioning",
      "body": "If payment succeeds but automated provisioning encounters an error (for example, node maintenance or temporary capacity exhaustion), the order is queued for recovery and flagged in our operations queue. You may contact support@hypebite.host or billing@hypebite.host to complete deployment, move to an eligible alternative location/node with your consent, or request a billing review for refund or account credit."
    },
    {
      "id": "hourly-hosting",
      "heading": "6. Hourly Testing Lab Cancellation",
      "body": "Hourly Testing Lab bookings are one-time, time-limited sessions (1–24 hours) that do not auto-renew and expire automatically at the end of the purchased window. Once an hourly session has started and server resources are allocated, unused time is generally non-refundable unless caused by a verified platform or provisioning fault."
    },
    {
      "id": "processing",
      "heading": "7. Refund Processing",
      "body": "Approved refunds are initiated back to the original payment method through Cashfree Payments (where supported by the payment instrument and bank). Exact settlement timelines depend on your bank, UPI app, or card issuer after the refund is initiated.",
      "callout": "To request a refund or dispute a charge, email billing@hypebite.host with your invoice number, account email, and payment reference ID."
    },
    {
      "id": "contact",
      "heading": "8. Billing Support Contact",
      "body": "For all cancellation, duplicate payment, invoice, and refund enquiries, reach our billing team at billing@hypebite.host or open a Billing ticket inside the customer dashboard."
    }
  ]$refund_json$::jsonb,
  $refund_missing$[
    "Specific refund request window / deadline (e.g., within 24 hours, 48 hours, or 7 days — none fabricated)",
    "Exact refund processing timeline in business days (e.g., 5–7 business days via original payment method)",
    "Whether customer-initiated mid-cycle cancellations are non-refundable, prorated, or credited to wallet",
    "Whether setup fees, add-ons, VPS, or custom VDS orders are strictly non-refundable once provisioned",
    "Official refund approval SLA / billing review turnaround time"
  ]$refund_missing$::jsonb,
  'published',
  1,
  now()
),
(
  'privacy',
  'Privacy Policy',
  'How HypeBite Hosting collects, uses, secures, and retains account, billing, Discord, and payment information.',
  'Privacy Policy for HypeBite Hosting covering customer data collection, Discord OAuth, cookies, Cashfree payment processing, security, retention, and privacy requests.',
  $privacy_json$[
    {
      "id": "data-collected",
      "heading": "1. Information We Collect",
      "body": "We collect only the information needed to operate your HypeBite Hosting account, issue invoices, deliver hosting services, and protect platform security.",
      "bullets": [
        "Account information: name, email address, verification status, password hash (when a password is set), and optional MFA configuration.",
        "Profile and billing information: optional phone number, company name, tax ID, and billing address fields you provide for invoicing.",
        "Service and support records: purchased plans, server identifiers, invoices, payment statuses, support tickets, replies, and contact inquiries.",
        "Security and audit records: sign-in timestamps, sign-in method, IP address, user agent, active sessions, and sensitive account action logs."
      ]
    },
    {
      "id": "discord-oauth",
      "heading": "2. Discord OAuth & Community Integration",
      "body": "When you choose Continue with Discord or link your Discord account, we request identity and email information along with permission to add your account to the official HypeBite Discord community server when disclosed during authorization. We store your Discord user ID, username/display metadata, avatar reference, and membership status to authenticate you, enforce one-to-one account linking, and send security, billing, and service alerts via Discord DM.",
      "bullets": [
        "OAuth access tokens used for guild join checks are processed server-side and are not returned to your browser.",
        "If Discord blocks a direct message, account sign-in continues working and alerts fall back to your verified email address.",
        "You can review or replace your linked Discord account from Account Security after recent authentication."
      ]
    },
    {
      "id": "cookies-sessions",
      "heading": "3. Cookies & Sessions",
      "body": "HypeBite Hosting uses essential HTTP-only session cookies to keep you signed in securely, validate CSRF/OAuth state, and manage authentication challenges. Local or session storage may also remember your selected UI theme (Obsidian / Porcelain / System) and temporary checkout selection before an invoice is generated."
    },
    {
      "id": "cashfree",
      "heading": "4. Payment Processing Through Cashfree",
      "body": "Online payments are processed through Cashfree Payments. When you pay an invoice, HypeBite Hosting sends the required order reference, invoice amount in INR, currency, and customer contact details to Cashfree to create a checkout session. Card numbers, UPI PINs, and banking credentials are entered directly inside Cashfree's hosted checkout — HypeBite Hosting does not collect or store your card numbers or UPI PINs."
    },
    {
      "id": "security-retention",
      "heading": "5. Data Security & Retention",
      "body": "All traffic to billing.hypebite.host is served over HTTPS. Passwords and verification codes are stored as cryptographic hashes or protected values, privileged API keys and credentials remain exclusively on our backend servers, and database access is restricted to private interfaces.",
      "bullets": [
        "We retain account, invoice, and payment records as needed to provide services, resolve disputes, maintain audit integrity, and meet applicable legal or accounting requirements.",
        "Active sessions can be revoked from Account Security at any time. Pending unpaid invoices expire automatically according to our system cleanup schedule.",
        "When an account deletion is processed, personal profile access is removed while required financial/invoice history may be retained for lawful record-keeping."
      ]
    },
    {
      "id": "privacy-requests",
      "heading": "6. Your Privacy Requests",
      "body": "You may view and update your profile and notification preferences in your dashboard, manage active sessions in Account Security, or email mail@hypebite.host or support@hypebite.host from your verified account address to request data access, correction, or account deletion. Security, verification, and required billing messages cannot be disabled while an account remains active.",
      "callout": "Marketing preferences start unchecked by default and remain optional."
    }
  ]$privacy_json$::jsonb,
  $privacy_missing$[
    "Official legal entity / Data Fiduciary name and registered address in India",
    "Designated Privacy Contact / Grievance Officer name and dedicated email address (required under India's DPDP Act / IT Rules if applicable)",
    "Exact numeric data retention periods for closed accounts, audit logs, and support tickets",
    "Full list of third-party sub-processors to disclose (e.g., Resend for email delivery, Cloudflare if used, hosting datacenter providers)",
    "Effective / last-updated date after legal review"
  ]$privacy_missing$::jsonb,
  'published',
  1,
  now()
),
(
  'delivery-policy',
  'Service Delivery Policy',
  'How HypeBite Hosting delivers, activates, and notifies customers about digital hosting services.',
  'Service Delivery Policy for HypeBite Hosting covering digital delivery, server activation, provisioning delays, account access, and delivery notifications.',
  $delivery_json$[
    {
      "id": "digital-delivery",
      "heading": "1. Digital Hosting Delivery",
      "body": "HypeBite Hosting delivers exclusively digital hosting services — no physical products are shipped. Services include Minecraft servers, Hourly Testing Lab sessions, Discord bot hosting, game servers, and custom VPS/VDS hosting provisioned across eligible datacenter locations (Delhi, Mumbai, and Noida where available)."
    },
    {
      "id": "activation",
      "heading": "2. Server Activation & Order Flow",
      "body": "After you select a plan, location, and supported software egg at checkout, an invoice is generated in INR. Once payment is verified server-side by Cashfree webhook or status reconciliation, the order transitions through payment confirmation, node allocation, provisioning, installation, and activation.",
      "bullets": [
        "Automated provisioning runs only when provisioning is enabled for the selected plan and live capacity is available on an eligible node.",
        "If automated provisioning is temporarily paused during staging or maintenance, verified orders are queued for manual or scheduled activation by our team.",
        "Custom VPS and VDS orders are scoped and confirmed with our team on Discord before deployment."
      ]
    },
    {
      "id": "delays",
      "heading": "3. Provisioning Delays",
      "body": "Occasional delays can occur if a selected node enters maintenance, runs low on free RAM, storage, or network allocations, or experiences an upstream image download or panel sync issue. If a deployment is delayed, your service status updates live in the dashboard and our operations team receives an alert to retry or coordinate an alternative eligible node with you. No fixed delivery-time guarantee is claimed where third-party or manual review steps apply."
    },
    {
      "id": "account-access",
      "heading": "4. Account & Control Panel Access",
      "body": "Billing, invoices, renewals, and service management live at billing.hypebite.host. Once a server is provisioned, runtime controls and server details are linked with your Pterodactyl control panel account at panel.hypebite.host. Customers must complete email verification and Discord linking during onboarding to access checkout and service controls."
    },
    {
      "id": "notifications",
      "heading": "5. Delivery & Account Notifications",
      "body": "HypeBite Hosting sends transactional updates for account verification, sign-in alerts, invoice creation, verified payment receipts, provisioning status changes, renewals, and support ticket replies via email and linked Discord direct messages (with email fallback if Discord DMs are blocked).",
      "callout": "If you have not received activation details or your service shows pending after verified payment, contact support@hypebite.host with your invoice number."
    }
  ]$delivery_json$::jsonb,
  $delivery_missing$[
    "Expected typical activation window for automated game/Minecraft/bot servers once live provisioning is turned on",
    "Expected manual provisioning timeframe for custom VPS and VDS orders",
    "Exact contact escalation window if a verified order stays in Provisioning Failed or Queued state",
    "Note before Cashfree review: confirm when PROVISIONING_ENABLED will be turned on for live customer orders"
  ]$delivery_missing$::jsonb,
  'published',
  1,
  now()
)
ON CONFLICT ("slug") DO NOTHING;
