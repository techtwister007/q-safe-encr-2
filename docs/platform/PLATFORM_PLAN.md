# VectorScale Business OS — Platform Plan

Status: planning only. No code yet.
Companion doc: `docs/salon-os/MVP_PLAN.md` (the first vertical, salons).

---

## 1. What changed in the thinking

VectorScale is not building "a salon app". It serves **salons, restaurants, cafés, bakeries, clinics and
more**, and wants to:

- run **one platform, one database, one set of subscriptions** for all of them;
- see **one complete picture** of every client business;
- control **all client websites and apps from one screen** (features on/off, layouts, content);
- still make any two clients look **completely different** when wanted;
- let **AI agents (Claude Code, Codex, etc.) see and change everything** safely through API and MCP;
- be ready for future businesses, such as a **local aggregator** built on top of the client network.

So the right product is a **multi-vertical platform**: one shared core that every business uses, plus a
thin "vertical pack" per business type. Salons are the first pack.

```
                    VectorScale Control Centre  (agency UI + API + MCP for AI agents)
                                      │
   ┌──────────────────────────────────┴───────────────────────────────────┐
   │                         SHARED CORE (one codebase, one database)      │
   │  Businesses · Users/Roles · Customers · Catalogue · Bookings · Orders │
   │  Payments · Loyalty · Reviews/Feedback · Campaigns · Messaging        │
   │  Smart links (QR/NFC) · Sites & Themes · Analytics · Events ·        │
   │  Automations · Feature flags · Audit log · Billing of clients        │
   └──────┬────────────┬─────────────┬─────────────┬───────────────┬──────┘
          │            │             │             │               │
     Salon pack   Restaurant/   Bakery pack   Clinic pack     (future packs)
                  Café pack
```

---

## 2. One platform, one database — how

### 2.1 What "one subscription" means in practice

| Need | One shared service |
|---|---|
| Database | One managed PostgreSQL (India region) for every business of every type |
| App hosting | One deployment serving all client apps, sites and dashboards |
| File/media storage | One storage bucket + CDN, folder per business |
| WhatsApp | One messaging layer; each business connects its own number (or a shared one) |
| Payments | One payment-gateway account with per-business sub-accounts (later) |
| Monitoring, backups, email | One each |

A single small-business client generates very little data. One well-run PostgreSQL instance can serve
thousands of them. The cost grows slowly with clients instead of one subscription per client.

### 2.2 How data stays separate

- Every row carries `business_id` (and `location_id` where relevant).
- Isolation is enforced **inside the database** (row-level security), so a bug in one screen cannot show
  one salon's customers to another.
- Per-business secrets (WhatsApp tokens, payment keys) stored encrypted.
- Escape hatch: because everything is keyed by `business_id`, a very large client (a chain) can later be
  moved to its own database without changing the code.

### 2.3 How one schema serves different business types

Core tables use **generic names**, and each vertical renames them in the UI:

| Core concept | Salon | Restaurant / Café | Bakery | Clinic |
|---|---|---|---|---|
| Catalogue item | Service / product | Menu item | Product / custom cake | Consultation / procedure |
| Staff member | Stylist / artist | Chef / waiter | Baker | Doctor / nurse |
| Booking | Appointment | Table reservation | Pre-order pickup slot | Appointment |
| Order / bill | Bill | KOT + bill | Order | Invoice |
| Resource | Chair / room | Table | Oven capacity (later) | Room / equipment |
| Revisit interval | Haircut every 30–45 days | Not used much | Birthday/anniversary cakes yearly | Follow-up visit |

Vertical-specific fields go in **extension tables per vertical** (e.g. `salon_bill_line.stylist_id`,
`restaurant_order.table_id`) or validated custom-field JSON. The core never needs to change when a new
vertical is added.

**The decision to make today:** even though salons come first, all code and tables use the generic core
names. Renaming later is the expensive mistake to avoid.

### 2.4 One customer, many businesses (careful)

- A **person** (phone number) can be a customer of several client businesses.
- Each business has its **own relationship record** with that person (visits, spend, notes, consent).
- A business **never sees** another business's data about the same person.
- The platform can count unique people across the network (for the agency's own view and future
  aggregator) — but using that data beyond reporting needs customer consent and contract terms
  (see section 9).

---

## 3. Sites and apps: control everything from one screen, yet every client unique

### 3.1 How a client site is built

Every client site/app is **rendered from data**, not hand-written per client:

```
Site = Template  +  Theme  +  Page layout (sections)  +  Content  +  Overrides  +  Feature flags
```

- **Template**: a base design per vertical (e.g. "Salon – Luxe", "Salon – Bold", "Bridal Studio",
  "Café – Minimal"). Templates are where agency-wide changes happen.
- **Theme (design tokens)**: colours, fonts, corner radius, spacing, button style, logo, imagery style.
  Changing tokens alone makes two salons look different.
- **Page layout**: an ordered list of sections chosen from a section library: hero, services/menu,
  offers, team, gallery, before/after, reviews, Instagram feed, booking, map/hours, FAQ, bridal packages,
  loyalty, custom block.
- **Content**: text, photos, prices — mostly pulled live from the business's catalogue, team, reviews.
- **Overrides**: per-client changes on top of the template (a different hero, a custom section order).
- **Custom code escape hatch**: per-client custom CSS, custom section components, or a fully custom
  homepage — for when a premium client must look nothing like anyone else. Custom code is sandboxed and
  reviewed so it cannot break the platform.

### 3.2 How one change reaches 50 sites

- Edit a **template** → every client on that template updates, **except fields the client has
  overridden**.
- Toggle a **feature flag** for a group (e.g. "all salons on Premium in Indore") → done.
- **Bulk operations** always show a preview first: which businesses change, before/after, then publish.
- Every site change is **versioned** (draft → preview → publish), with a diff and **one-click rollback**.
  This is essential when an AI agent is making changes.

### 3.3 Addresses and domains

- Default: **path** on the agency domain `vectorscale.in` — e.g. `vectorscale.in/glamour-studio` (sub-pages
  `/glamour-studio/book`, `/glamour-studio/t/…` for tap pages).
- Optional: move to the client's own domain (`glamourstudio.in`) from the Control Centre. The platform
  handles DNS verification and automatic HTTPS; the old path **permanently redirects (301)** to the new
  domain so Google ranking is not lost.
- Strategic note: path-based hosting builds **VectorScale's own domain authority**. With many businesses
  under one domain, that domain becomes the natural home of a future local discovery/aggregator site
  (section 8). Custom domains build the client's authority instead. Both are valid; keep both.

### 3.4 Branding credit

- Footer: **"Crafted by VectorScale"** (or "Made with ♥ by VectorScale"), linking to a VectorScale
  landing page with tracking. Every client site becomes a lead source for the agency.
- Controlled by a flag: default on; style per template (light text, small logo); can be removed for
  specific clients if commercially needed.
- Keep the link plain branded text, not keyword-stuffed, to stay clear of search-engine link-scheme
  issues.

### 3.5 Branded app (Premium)

- Same PWA, shown under the business's name, icon, splash screen and colours; installable to home
  screen ("Add Glamour Studio to Home screen").
- Optional Play Store listing later by wrapping the PWA (Trusted Web Activity), under the client's name.
- Basic clients get the same functionality on the standard template, with VectorScale credit more
  visible.

---

## 4. Feature flags — central and per-business switches

Every feature is a switch, resolved in this order (later wins):

```
Platform default → Vertical default → Plan (Basic / Premium) → Group (city, campaign) → Business → Location
```

- **Who can switch what:** the agency can switch everything; the business owner can switch a permitted
  subset (e.g. GST invoices, loyalty on/off, online booking on/off, discounts needing approval).
- Examples: GST invoicing, loyalty, booking requests, advance payments, review automation, birthday
  wishes, festival campaigns, VectorScale footer, branded app, custom domain, NFC/QR tap page buttons,
  WhatsApp receipts, daily owner summary.
- Plan enforcement uses the same flags (Premium features off for Basic; everything paused if a client's
  subscription lapses, without deleting data).
- Every change to a flag goes in the audit log (who, when, old → new).

---

## 5. Built for AI agents (Claude Code, Codex, etc.)

The agency will be run largely by AI agents. So:

### 5.1 API-first

- **Everything** the Control Centre UI can do, the API can do. The UI itself uses the same API. No
  setting is UI-only.
- Machine-readable contracts: OpenAPI spec for the API, JSON Schema for site config, themes, sections
  and flags — so an agent can validate a change before sending it.
- Webhooks for events (new booking, bill created, review received, complaint) so external tools —
  including **your own WhatsApp chatbot** — can react.

### 5.2 MCP server

An MCP server over the same API, so agents can work in natural language. Example tools:

| Area | Tools (examples) |
|---|---|
| Discover | `list_businesses`, `get_business`, `search_businesses(filter)` |
| Sites | `get_site`, `update_theme`, `update_section`, `add_section`, `preview_site`, `publish_site`, `rollback_site` |
| Bulk | `bulk_update(template/flag, filter, dry_run=true)` |
| Features | `get_flags`, `set_flag(scope, key, value)` |
| Catalogue | `list_catalogue`, `upsert_item`, `update_prices` |
| Marketing | `list_segments`, `draft_campaign`, `request_campaign_approval` |
| Insights | `query_metrics(business, metric, period)`, `get_monthly_report` |
| Ops | `list_failed_messages`, `list_open_complaints`, `get_audit_log` |

Plus MCP resources: schemas, section library, template docs, and an `AGENTS.md` / `llms.txt` describing
how the platform works.

### 5.3 Config-as-code (best fit for Claude Code / Codex)

- Every business's site, theme and template can be **exported to a git repository as files**
  (JSON/YAML + custom CSS/components). An agent edits files, opens a pull request, the platform shows a
  preview, merging publishes. This gives history, review and rollback for free.
- Live operational actions (campaigns, flags, data queries) go through the API/MCP instead.

### 5.4 Guardrails so an agent cannot cause damage

- **Scoped keys:** agency-wide, per-business, read-only, write; separate key per agent.
- **Dry run by default** for bulk changes; result shows exactly what would change.
- **Human approval** required for: messages to customers (campaigns), deleting data, price changes
  across many businesses, domain changes, anything touching payments.
- **Everything versioned and audited** with the actor (`agent:claude-code`, `user:shanu`).
- Rate limits and a kill switch per key.

---

## 6. WhatsApp: two modes, one messaging layer

### 6.1 The two modes (VectorScale's decision)

| | Mode A — Shared (client's number not connected) | Mode B — Own number (client opts in) |
|---|---|---|
| Sending number | VectorScale's own WhatsApp Business number | Client's own business number, via **ChatSync coexistence** (owner keeps using the WhatsApp Business app on their phone) |
| Messages | Transactional + promotional sent **on the client's behalf**, business name inside every template ("Glamour Studio: your bill of ₹850…") | Same messages, from the client's own number |
| Chatbot | None (replies handled by routing, see 6.3) | Dedicated chatbot — **custom logic built by VectorScale**, not part of this platform |
| Catalogue | Not available | WhatsApp catalogue hosted, synced from the platform catalogue |

The platform treats each mode as a **channel configuration per business**. Switching a client from A to B
is a setting change, not new code.

### 6.2 How the pieces connect

```
           Customer's WhatsApp
                  │
             Meta Cloud API
                  │
   ┌──────────────┴──────────────┐
   │  ChatSync (Mode B numbers)  │   Provider for VectorScale's shared number (Mode A)
   └──────────────┬──────────────┘                     │
                  ▼                                     ▼
        ┌─────────────────────────────────────────────────────┐
        │  Platform messaging layer                            │
        │  • receives inbound webhooks first                   │
        │  • records opt-in / STOP / opt-out centrally         │
        │  • logs every message against business + customer    │
        │  • sends bills, reminders, wishes, campaigns          │
        │  • metering per business (cost + quotas)              │
        └───────────────┬─────────────────────────────────────┘
                        │ forwards inbound (Mode B)
                        ▼
              Your custom chatbot program
              (uses platform API/MCP: menu, prices, hours,
               create customer / booking request / lead,
               send reply through the messaging layer)
```

Recommendation: let **inbound messages hit the platform first**, then forward to your chatbot. That way
opt-outs, message history and lead tracking stay in one place no matter what the bot does. If ChatSync
can only send webhooks to one URL, that URL should be the platform's.

**To verify with ChatSync before building:** API for sending template and session messages, webhook
forwarding of inbound messages and delivery/read statuses, catalogue API access under coexistence, and
any coexistence limits (throughput, message types). The adapter is written against what they actually
offer.

### 6.3 Rules specific to Mode A (shared number)

- **Business name in every template**, and messages start with it so the customer knows who is writing.
- **Replies routing:** a reply to the shared number is assigned to the business that last messaged that
  customer. If the customer deals with several VectorScale businesses and it's unclear, an automatic
  reply asks which one. Routed replies appear in that business's follow-up list.
- **Opt-out per business:** "STOP" stops messages from that business; a separate "STOP ALL" stops the
  shared number entirely.
- **Shared reputation risk:** Meta rates the number's quality. One business sending spammy promotions
  can lower it for everyone. Protect it with: per-business daily caps on promotional messages, campaigns
  approved by the agency, and the option to run separate shared numbers per vertical later.
- **Consent wording** at the counter covers messages "from <Business> via VectorScale".

### 6.4 Both modes

- Message templates are managed centrally (per vertical, per business overrides) and pre-approved with Meta.
- Every link in a message uses the business's site address (`vectorscale.in/<slug>` or their domain),
  not the short domain — full branded links look more trustworthy in WhatsApp.
- Costs are metered per business so plans can include a monthly message quota.

---

## 7. NFC and QR — works on every phone

### 7.1 The physical kit

| Item | Where | Has |
|---|---|---|
| Counter standee | Billing counter | NFC chip + QR + short link + "WhatsApp us" number |
| Mirror / table sticker | Each chair or table | QR + short link (NFC optional) |
| NFC Tap Card | Handed over at billing / kept at counter | NFC chip + QR printed on the back |
| Bill / receipt | WhatsApp receipt | Same links, clickable |

### 7.2 Every phone covered

| Customer's phone | How it works |
|---|---|
| Android with NFC, iPhone XS or newer | Tap → page opens |
| Smartphone without NFC | Scan QR with camera / Google Lens / any UPI app scanner habit |
| Phone that can't scan | Type the short link printed on the card (e.g. `vsc.in/g7k2`) |
| Basic / feature phone | Receptionist taps **"Send link"** on the customer's profile → link sent on WhatsApp (or SMS later; SMS in India needs DLT registration) |

### 7.3 Smart links (the backbone)

- **Short domain:** a separate short `.in` domain used **only for printed QR/NFC/short links**, so the
  printed code is short enough to type. Candidates, in order of preference (check availability before
  buying): `vscl.in`, `vsgo.in`, `vscale.in`. Example printed link: `vscl.in/g7k2`. Messages and websites
  use `vectorscale.in`; the short domain only redirects.

- Every QR/NFC/short link points to a **VectorScale smart link** — unique per physical item
  (`/t/<code>`), mapped to business + placement (counter, chair 3, table 5).
- Destination can be changed any time without reprinting.
- Every tap/scan is counted per placement → dashboard ("Chair 3 sticker: 41 scans this month").
- **NFC chips are written once and locked**, so nobody can rewrite them to a fake/malicious link.

### 7.4 The tap page (lightweight, loads on slow mobile data)

Configurable buttons per business and per placement (flags):

- **Rate us on Google** — opens the Google review box directly. Shown to everyone equally.
- **Follow us on Instagram**.
- **My loyalty card** — customer enters phone number → secure link sent on WhatsApp (no one can view
  another person's points by typing their number; this also records WhatsApp opt-in).
- **Pay by UPI** — opens UPI apps with the business's UPI ID (amount optional).
- **Save our contact** (vCard), **WhatsApp us**, **Book / Request appointment**, **Price list / Menu**,
  **Offers**, **Refer a friend** (later).
- Vertical extras: café Wi-Fi password, restaurant menu/table ordering, clinic report/appointment.

---

## 8. Future spin-offs — and what to do today to be ready

| Spin-off | What it is | Prepare today by |
|---|---|---|
| **Local aggregator / discovery app** ("Swiggy for local businesses") | City-wise listing, search, book/order across all VectorScale clients | Standard taxonomy for categories/services across businesses; store geo-location, hours, prices, ratings in structured form; path-based sites on the agency domain; client contract allows listing (opt-in) |
| **Commission-free marketplace angle** | Clients pay subscription instead of 20–30% commission | Unified booking/ordering engine in the core |
| **Coalition loyalty** | Points earned at a café usable at a salon nearby | Loyalty in the core, points as a ledger (not just a counter), person identity across businesses |
| **Cross-promotion network** | Non-competing local businesses promote each other (bakery ↔ bridal salon) | Campaign engine that can target "customers of business A" only with consent and partner approval |
| **Gift cards & vouchers** | Sellable digital gift cards | Wallet/ledger in core |
| **Payments with platform fee** | Online payments via a licensed gateway with split settlement | Payment abstraction in core; never hold client money yourselves (RBI rules) |
| **Revenue-based loans / insurance** | Partner NBFC lends using real sales data | Clean, verifiable sales data; consent clause |
| **Benchmarks** | "Your salon vs area average" reports (anonymised) | Same metrics definitions across all businesses |
| **White-label for other agencies** | Sell the platform to agencies in other cities | Agency (reseller) as a level above businesses in the data model from day one |
| **Self-serve SaaS tier** | Businesses sign up without agency service; upsell to agency plans | Onboarding fully driven by templates + flags |
| **B2B supplies / group buying** | Bulk buying salon products, bakery ingredients | Product usage data (later inventory) |
| **Hiring marketplace** | Stylists, chefs, staff for local businesses | Staff profiles in core |
| **Events & bridal bundles** | Bridal makeup + cake + venue café as one package | Multi-business bookings possible in the model |
| **Local ads** | Sponsored listings in aggregator; offers on tap pages | Smart links and placements already counted |

**Three structural choices to make now:**
1. Hierarchy `Platform → Agency → Business → Location` (agency level enables white-label later).
2. Global person identity + per-business relationship, with consent records.
3. Shared taxonomy and metric definitions across all businesses.

---

## 9. Points you hadn't mentioned (that matter)

1. **Data ownership & consent (DPDP Act, India).** Each business owns its customers' data; VectorScale is
   the processor. Put a data-processing clause in client contracts now, including permission for
   anonymised analytics and, if a customer opts in, a platform-level account (for aggregator/loyalty).
   Retrofitting consent later is very hard.
2. **Clinics are different.** Health data is sensitive. Keep clinical notes out of the MVP for clinics, or
   store them in a separate, stricter, encrypted area with tighter access and logging.
3. **Billing VectorScale's own clients.** Plans, invoices, payment reminders, auto-pause of features on
   non-payment, usage add-ons (extra WhatsApp messages). This lives in the platform too.
4. **Agency team roles.** Account managers see only their assigned clients; AI agents have their own keys.
5. **Client support & change requests.** Owners message the agency ("change price of facial"). Capture
   these as tickets that an AI agent can pick up and execute through MCP, with approval.
6. **SEO at scale.** Per-business sitemaps, structured data (`HairSalon`, `BeautySalon`, `Restaurant`,
   `Bakery`, `MedicalClinic`), unique content per site (no copy-paste duplicates across 50 salons),
   Google Business Profile link-up.
7. **Media library.** Per-business photo storage, automatic image compression for slow networks.
8. **Backups, restore drills, uptime monitoring, India data residency.**
9. **Offboarding.** Clean export of a business's data if they leave (builds trust when selling).
10. **Staging/preview.** Every site change previewable before going live.
11. **Text in one place.** English only, but keep all UI text in one strings file (no extra cost now,
    and keeps the door open).
12. **Bridal & beauty specifics** (added to the salon MVP): advance/deposit payments, event date, trial
    sessions, multi-person bookings, home/on-location service (later).

---

## 10. What else VectorScale can offer clients (on the same platform)

- Digital gift cards and vouchers.
- Prepaid packages / memberships (salon, clinic), subscription plans (café coffee pass, bakery bread
  subscription).
- Pre-orders with pickup slots (bakery cakes, festive hampers).
- Table QR menu and ordering (restaurant/café).
- Customer feedback kiosks (tablet at exit).
- Monthly "business health" report with area benchmarks.
- Festival campaign kits (ready creatives + messages) pushed to all businesses of a vertical in one click.
- Staff incentive leaderboards (opt-in).

---

## 11. Which business type comes second

Estimated by how much of the core it reuses, how much it gains from retention (where VectorScale's value
is), how hard it is to win against existing software, and data risk:

| Vertical | Core reuse (est.) | Retention value | Competition / switching | Data risk | Verdict |
|---|---|---|---|---|---|
| **Bakery** | ~85% | High: birthdays/anniversaries every year, festive orders | Low — most use paper or basic billing | Low | **2nd** |
| **Clinic** (dental, skin, physio, small practices) | ~80% | High: follow-ups, recalls, treatment courses | Medium — some use practice software | **High** (health data) | 3rd, without clinical records at first |
| **Café** | ~70% | Medium: frequent visits, loyalty/coffee passes | Medium–High — POS systems common | Low | 4th, integrate with existing POS |
| **Restaurant** | ~55% | Medium | **High** — established POS, delivery-app integrations, kitchen tickets, inventory | Low | Last; offer growth layer on top of their POS rather than replacing it |

Why **bakery second:** it reuses almost everything built for salons — catalogue, bills, loyalty,
**advance payments** (already built for bridal bookings → cake pre-orders with pickup date), booking
requests (→ pre-orders), birthday reminders (→ "Riya's birthday is in 10 days — order her cake"). The
new pieces are small: pre-order with pickup/delivery date, custom cake notes and photo, and an
occasions calendar per customer. It also proves the core is truly generic.

Why **restaurants last:** replacing their billing means competing with entrenched restaurant POS products
and delivery-app integrations. The better offer for restaurants is the growth layer (reviews, loyalty,
WhatsApp, website, tap pages, dashboard) connected to the POS they already use.

These estimates are judgement, not measured. Your actual client count per vertical should override them:
if you already have 15 cafés and 2 bakeries, do cafés second.

## 12. Build order

1. **Core platform foundations** (generic names, multi-tenant, flags, events, audit, API, smart links,
   messaging layer with Mode A / Mode B channels, site renderer + themes + templates).
2. **Salon pack MVP** on top (see `docs/salon-os/MVP_PLAN.md`) — pilot with 2–3 salons.
3. **Control Centre + MCP** good enough for the agency/AI agents to onboard and run salons.
4. **Bakery pack** (unless client numbers say otherwise) — proves the core is reusable.
5. Spin-off groundwork only where cheap (taxonomy, consent, ledger-based loyalty).

Open-source note: Pronto/Openfront are single-business salon apps. For a multi-vertical, multi-tenant
platform they are useful **references** (booking, POS flows), not foundations. The core should be our own;
mature building blocks (managed PostgreSQL with row-level security, auth, storage, a headless CMS/page
builder, payment gateway SDKs) can be used underneath. Stack choice to be finalised before coding.

## 13. Open questions

Answered: chatbot provider (ChatSync coexistence, custom bot logic), WhatsApp modes (A shared / B own
number), main domain (`vectorscale.in`), short domain (proposed above), second vertical (bakery,
estimated).

Still open:
1. ChatSync's API capabilities (section 6.2 checklist) — can you share their API docs?
2. Footer wording preference: "Crafted by VectorScale" vs "Made with ♥ by VectorScale".
3. Your current client count per vertical, to confirm the second-vertical choice.
