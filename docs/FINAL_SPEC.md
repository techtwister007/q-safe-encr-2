# VectorScale Business OS — Final Specification (v1.0, build-ready)

UX for every role: `docs/UX_SPEC.md`.

This is the single reference to build from. It consolidates and supersedes the decisions spread across:
- `docs/platform/PLATFORM_PLAN.md` — platform reasoning, spin-offs, future verticals
- `docs/salon-os/MVP_PLAN.md` — salon workflow study and reasoning

Legend for every feature: **MVP** = first release for pilot salons · **P2** = next release ·
**P3** = later · **Future** = spin-off / long term.

---

## 1. Product in one page

**What it is:** one multi-tenant platform that VectorScale (agency) uses to run every client business —
salons first, then bakeries, clinics, cafés, restaurants. Each client gets a counter app, an owner
dashboard, a branded website/app and automated customer retention. VectorScale controls all clients from
one Control Centre, and AI agents can operate everything through API and MCP.

**Why salons use it daily:** billing, appointments and cash closing get easier for the receptionist;
the owner sees sales and leakage from anywhere; stylists' commission is calculated from app bills.

**Why VectorScale gets paid every month:** each bill with a phone number powers review requests, revisit
reminders, loyalty, prepaid/membership nudges, birthday/festival messages and a dashboard section that
shows what VectorScale delivered.

**North-star adoption metric:** % of bills entered in the app with the customer's phone number
(target ≥ 80% in week 1 of a pilot).

**Design principles**
1. The receptionist does only: find/add customer → bill → take payment (and confirm bookings).
   Everything else happens automatically.
2. Customers never install anything or create an account; identity = phone number.
3. Everything is a setting (feature switches), set centrally or per business.
4. Everything the UI can do, the API can do; AI agents are first-class operators.
5. Generic core, thin vertical packs. Never name core things after salons.
6. The app never talks to WhatsApp directly; it hands message requests to VectorScale's WhatsApp system.
7. Every money and balance change is a ledger entry and in the audit log.
8. English only; all UI text kept in one strings file.

---

## 2. Users, roles and access

| Role | Who | Sees / does |
|---|---|---|
| **Platform admin** | VectorScale owner | Everything, all businesses, billing of clients |
| **Agency manager** | VectorScale team member | Assigned businesses only: setup, sites, campaigns, support |
| **AI agent** | Claude Code, Codex, other agents | Via API/MCP with a scoped key (agency-wide or per business; read or write) |
| **Business owner** | Salon owner | All data of own business (all branches), dashboard, approvals, permitted switches |
| **Manager** | Salon manager (optional) | Like owner minus switches, refunds and balance corrections unless granted |
| **Receptionist** | Front desk | Counter: customers, bills, appointments, booking requests, follow-ups, closing |
| **Staff (stylist)** | Stylist / artist | MVP: no login. P2: read-only "my appointments & earnings" |
| **Customer** | Salon's customer | Public site, booking request, loyalty/prepaid card page via secure link, tap page |
| **WhatsApp system** | VectorScale's separate WhatsApp/chatbot service | API key per business: reads menu, creates customers/requests/leads, reports opt-in/out, consumes outbox |

Permission highlights (owner-configurable where sensible):
- Discounts above X% or ₹Y → owner approval or reason required.
- Bill edit/cancel after save → reason required, owner notified.
- Refunds, prepaid/package transfers, validity extensions, balance corrections → owner only.
- Customer phone numbers can be masked for receptionists (switch) to reduce data theft.
- Data export → owner and platform admin only.

---

## 3. Complete feature list

### 3.1 Platform core (shared by every vertical)

| # | Feature | Phase |
|---|---|---|
| C1 | Hierarchy: Platform → Agency → Business → Location (branch) | MVP (single location used; model ready) |
| C2 | Multi-tenant data isolation enforced in the database (row-level security) | MVP |
| C3 | Business types (verticals) with UI labels per vertical (stylist/doctor/chef) | MVP (salon), model generic |
| C4 | Users, roles, permissions; owner + staff logins; quick PIN switch on shared counter device | MVP |
| C5 | Feature switches: platform → vertical → plan → group → business → location; who-can-change rules | MVP |
| C6 | Plans (Basic / Premium) mapped to switches; pause features on non-payment without deleting data | MVP |
| C7 | Event log (`bill.created`, `appointment.confirmed`, …) driving automations | MVP |
| C8 | Scheduled jobs and queue (reminders, summaries, expiries) with retries | MVP |
| C9 | Audit log: who/what/when/old→new for every sensitive action, incl. AI agents | MVP |
| C10 | Ledger: loyalty points, prepaid credit, package sessions, membership benefits | MVP |
| C11 | Message outbox: message requests for the WhatsApp system (webhook + pull API), status tracking | MVP |
| C12 | Consent registry: opt-in / opt-out per customer per business, source and time | MVP |
| C13 | Smart links: per-placement short codes, redirect, tap/scan counting, re-pointable | MVP |
| C14 | Site engine: templates, themes (design tokens), sections, content, overrides, publish/preview/rollback | MVP (2 salon templates) |
| C15 | Custom code per business: custom CSS (MVP), custom sections / full custom homepage (P2) | MVP / P2 |
| C16 | Hosting: `vectorscale.in/<slug>`; custom domain with automatic HTTPS and 301 redirect | MVP (path) / P2 (custom domain) |
| C17 | Footer credit "Crafted by VectorScale" (switch, style per template) | MVP |
| C18 | Media library per business, image compression, CDN | MVP |
| C19 | Public REST API covering everything + OpenAPI spec + JSON Schemas | MVP |
| C20 | MCP server over the API (tools + resources + AGENTS.md / llms.txt) | MVP (core tools) / P2 (full) |
| C21 | Scoped API keys, dry-run for bulk changes, approval queue for risky actions, kill switch | MVP |
| C22 | Outgoing webhooks for events (for WhatsApp system and future tools) | MVP |
| C23 | Data import (CSV/Excel/phone contacts) with duplicate merge | MVP |
| C24 | Data export per business (offboarding, owner request) | MVP |
| C25 | Global person identity + per-business customer relationship | MVP (model) |
| C26 | Shared taxonomy for categories/services across businesses | MVP (salon list) |
| C27 | Billing of VectorScale's own clients (plans, invoices, dues, auto-pause) | P2 (manual in MVP) |
| C28 | Config-as-code: export/import site, theme, template config to git | P2 |
| C29 | Backups, restore drills, uptime monitoring, error tracking | MVP |
| C30 | Strings file (English) for all UI and message text | MVP |
| C31 | Offline billing on the counter PWA with sync | P2 |
| C32 | Payment gateway integration (online prepaid purchase, advance payments online) | P2 |
| C33 | Support tickets / change requests from clients, executable by AI agent with approval | P2 |

### 3.2 Salon setup (done by agency during onboarding; editable later)

| # | Feature | Phase |
|---|---|---|
| S1 | Business profile: name, logo, address, map pin, hours, contact, UPI ID, Google review link, Instagram link, GSTIN | MVP |
| S2 | Salon type tags: unisex, women's, men's, bridal/makeup studio | MVP |
| S3 | Staff list: name, role, level (junior/senior/director), commission rules, active/inactive | MVP |
| S4 | Service menu with categories (see pricing 3.3) | MVP |
| S5 | Revisit interval per service (e.g. haircut 30–45 days) | MVP |
| S6 | Loyalty rule (one rule: % of bill as points OR every Nth visit reward) | MVP |
| S7 | Prepaid / package / membership products (see 3.6) | MVP |
| S8 | Discount policy (max without approval, reasons list) | MVP |
| S9 | Message preferences (which automations on, send times, quiet hours) | MVP |
| S10 | Import existing customers and their balances/packages | MVP |
| S11 | Onboarding checklist in Control Centre (tracks setup completion) | MVP |
| S12 | Multiple branches | P3 |

### 3.3 Service-wise pricing

| # | Feature | Phase |
|---|---|---|
| PR1 | Base price and duration per service | MVP |
| PR2 | Variants with own price/duration: hair length/type, stylist level, gender, package tier | MVP |
| PR3 | "Starting from" price with allowed range, final price at billing | MVP |
| PR4 | Add-ons per service | MVP |
| PR5 | Member price per service or % off per category | MVP |
| PR6 | Tax-inclusive / tax-exclusive pricing per GST switch; GST rate per service | MVP |
| PR7 | Retail products (name, price, GST) sold on bills — no stock tracking | MVP |
| PR8 | Offers / coupon codes (flat or %, validity, per service/category, combinability) | MVP (simple) |
| PR9 | Branch-specific prices; weekday / off-peak prices | P3 |

### 3.4 Customers (CRM)

| # | Feature | Phase |
|---|---|---|
| CU1 | Lookup by phone (also by name); create with name + phone; birthday, anniversary, gender optional | MVP |
| CU2 | Duplicate detection and merge | MVP |
| CU3 | Profile: visits, spend, average bill, last visit, favourite services, preferred stylist | MVP |
| CU4 | Notes: preferences, allergies, skin/hair type, formula notes (e.g. colour shade) | MVP |
| CU5 | Badges at lookup: member, prepaid balance, package sessions, loyalty points, birthday this week, due for revisit, open complaint | MVP |
| CU6 | Family linking (shared prepaid/package where allowed) | MVP |
| CU7 | Source of first visit (walk-in, Instagram, Google, website, WhatsApp, referral, tap/QR) | MVP |
| CU8 | Consent status and message history (from outbox) | MVP |
| CU9 | "Send link" button: review, loyalty/prepaid card, booking, price list | MVP |
| CU10 | Segments: due for revisit, inactive 60/90 days, birthdays, high spenders, members expiring, unused sessions | MVP |
| CU11 | Customer photos (reference / before-after) with consent | P2 |
| CU12 | Custom tags | P2 |

### 3.5 Counter: billing, appointments, closing

| # | Feature | Phase |
|---|---|---|
| B1 | New bill: services (variant + stylist per line), add-ons, products, offers, discounts with reason | MVP |
| B2 | Apply member price, package session, loyalty points automatically in fixed order | MVP |
| B3 | Payment modes: cash, UPI, card, prepaid balance, split payments; pending/partial payment | MVP |
| B4 | GST invoice when switch on (GSTIN, HSN/SAC, tax breakup); plain bill otherwise | MVP |
| B5 | Bill number series per business | MVP |
| B6 | Digital bill via WhatsApp (message request) + printable/shareable bill page | MVP |
| B7 | Edit/cancel with reason; refund with owner approval; all audited | MVP |
| B8 | Stylist commission recorded per bill line (% per stylist, optional per category) | MVP |
| B9 | Selling prepaid/package/membership as a bill | MVP |
| B10 | Advance payments against a booking, adjusted in final bill | MVP |
| A1 | Appointment register: day view (list + per-stylist columns), week view | MVP |
| A2 | Create/edit/cancel; customer, services, stylist (optional), time, duration, notes | MVP |
| A3 | Multi-person bookings and event date (bridal) | MVP |
| A4 | Status: requested → confirmed → arrived → completed (opens bill) / no-show / cancelled | MVP |
| A5 | Clash warning when same stylist double-booked | MVP |
| A6 | Booking requests inbox (from website, tap page, WhatsApp system): confirm / suggest other time | MVP |
| A7 | Confirmation and reminder messages | MVP |
| A8 | No-show count on customer profile | MVP |
| A9 | Real-time online slot booking (customer picks exact slot) | P2 |
| A10 | Walk-in digital queue with wait time | P3 |
| A11 | Home / on-location service bookings with address | P2 |
| D1 | Daily closing: totals by mode, cash counted, difference, notes; sent to owner | MVP |
| D2 | Expenses (petty cash) at closing | P2 |
| F1 | Follow-up list: booking requests, leads, unconfirmed tomorrow, no-shows, complaints, pending payments, expiring memberships | MVP |

### 3.6 Prepaid, packages, memberships

| # | Feature | Phase |
|---|---|---|
| PM1 | Prepaid card: pay X get Y credit, validity, top-up, use partly/fully at billing | MVP |
| PM2 | Service packages: N sessions of one or more services (incl. bridal bundles), validity | MVP |
| PM3 | Membership: fee + validity + member prices/% off + monthly free benefits | MVP |
| PM4 | Family sharing switch per product | MVP |
| PM5 | Combinability switches (member + offer; points on prepaid redemption) | MVP |
| PM6 | Refund / transfer / extension / correction — owner only, audited | MVP |
| PM7 | Customer card page (secure link): balance, sessions left, expiry, history | MVP |
| PM8 | Automations: purchase confirmation, low balance, unused sessions nudge, expiry 15/3 days, renewal | MVP |
| PM9 | GST at sale or at use (setting) | MVP |
| PM10 | Online purchase of prepaid/membership from the site | P2 |
| PM11 | Gift cards (buy for someone else) | P2 |

### 3.7 Loyalty and referrals

| # | Feature | Phase |
|---|---|---|
| L1 | Points or visit stamps per bill (one rule per business) | MVP |
| L2 | Redemption at billing; expiry of points (optional) | MVP |
| L3 | Loyalty shown on WhatsApp bill and card page | MVP |
| L4 | Referral code/link per customer; reward on referred customer's first paid visit | P2 |
| L5 | Coalition loyalty across businesses | Future |

### 3.8 Reviews, feedback, complaints

| # | Feature | Phase |
|---|---|---|
| R1 | Post-visit message to every customer: thank you + Google review link + private "tell the owner" | MVP |
| R2 | Private feedback form: rating + comment; low rating → complaint opened, owner alerted | MVP |
| R3 | Complaint record: status, assignee, resolution note, time to resolve | MVP |
| R4 | Review link clicks and tap-page "Rate us" counts | MVP |
| R5 | Google rating and review count (entered monthly by agency) | MVP |
| R6 | Google Business Profile API: reviews, ratings, insights; AI reply drafts with owner approval | P3 |

### 3.9 Retention and campaigns

| # | Feature | Phase |
|---|---|---|
| RT1 | Revisit reminder per service interval; stops on booking/visit | MVP |
| RT2 | Birthday and anniversary wishes (+ optional offer) | MVP |
| RT3 | Inactive 60 / 90 day segments | MVP |
| RT4 | Campaigns by agency: segment + template + schedule, owner approval, sent via outbox | MVP |
| RT5 | Festival calendar (Diwali, Holi, Karva Chauth, Eid, Raksha Bandhan, wedding season…) with ready templates per vertical | MVP (calendar + templates) |
| RT6 | Attribution: bookings and revenue from customers who received a reminder/campaign within N days | MVP |
| RT7 | Per-business daily cap on promotional messages | MVP |
| RT8 | AI-suggested segments and campaigns | P3 |

### 3.10 Leads

| # | Feature | Phase |
|---|---|---|
| LD1 | Leads from website form, tap page, WhatsApp system (API), manual (calls) | MVP |
| LD2 | Status: new → contacted → booked / lost (reason); interested service; source | MVP |
| LD3 | Follow-up reminder if untouched | MVP |
| LD4 | Lead conversion by source in dashboard | MVP |

### 3.11 Customer-facing site and branded app

| # | Feature | Phase |
|---|---|---|
| W1 | Salon site: hero, services & prices (with variants), offers, team, gallery, reviews, Instagram, map/hours, FAQ, bridal packages, memberships | MVP |
| W2 | Booking request form (service, date, preferred time, name, phone) → booking requests inbox | MVP |
| W3 | Installable PWA with salon name, icon, colours (branded app) | MVP (Premium switch) |
| W4 | SEO: per-business sitemap, structured data (HairSalon/BeautySalon), meta, fast pages | MVP |
| W5 | Two salon templates + full theme control; custom CSS | MVP |
| W6 | Customer card page (loyalty, prepaid, packages, past visits) via secure link | MVP |
| W7 | Play Store listing (TWA) under client's name | P3 |

### 3.12 NFC and QR

| # | Feature | Phase |
|---|---|---|
| N1 | Smart link per physical item (counter standee, mirror/chair sticker, NFC card) on short domain | MVP |
| N2 | Tap page: Rate on Google, Follow Instagram, My card (number → secure link via WhatsApp), Pay by UPI, Save contact, WhatsApp us, Price list, Request booking, Offers | MVP |
| N3 | Buttons configurable per business and per placement | MVP |
| N4 | Tap/scan counts per placement in dashboard | MVP |
| N5 | Printable QR artwork export (PNG/PDF) per placement; NFC write-and-lock guide for the team | MVP |
| N6 | Works without NFC/QR: printed short link + receptionist "Send link" | MVP |

### 3.13 Owner dashboard and reports

| # | Feature | Phase |
|---|---|---|
| O1 | **Today:** sales, by payment mode, bills, new vs returning, appointments/no-shows, discounts (by whom), edited/cancelled bills, closing difference | MVP |
| O2 | **This month:** revenue vs last month, average bill, repeat %, top services, revenue & commission per stylist | MVP |
| O3 | **Money collected vs service revenue** (prepaid sales separated) | MVP |
| O4 | **Prepaid/packages/memberships:** sold, outstanding balance owed, active members, expiring 30 days | MVP |
| O5 | **Customers:** due for revisit, inactive, birthdays, top spenders | MVP |
| O6 | **Feedback:** open/resolved complaints, average resolution time, ratings | MVP |
| O7 | **Growth — "What VectorScale did for you":** reviews gained, rating, taps/scans, leads & booking requests by source, customers returned after reminders + revenue, messages sent | MVP |
| O8 | Approvals inbox: discounts, refunds, campaigns | MVP |
| O9 | Daily WhatsApp summary at closing (message request) | MVP |
| O10 | Monthly impact report (page + PDF), reviewed by agency before sending | MVP |
| O11 | Commission report export | MVP |
| O12 | Staff performance with hours/attendance context | P2 |
| O13 | AI owner assistant (questions over own data) | P3 |
| O14 | Area benchmarks (anonymised) | Future |

### 3.14 VectorScale Control Centre (agency)

| # | Feature | Phase |
|---|---|---|
| V1 | All businesses list with health: bills today/week, % bills with phone, last activity, failed messages, plan, dues | MVP |
| V2 | Create business from template (vertical + plan) with onboarding checklist | MVP |
| V3 | Edit any business: profile, menu, pricing, products, switches, site | MVP |
| V4 | Site editor: theme, sections, content, preview, publish, rollback, version history | MVP |
| V5 | Template management; changes flow to all businesses except overrides | MVP |
| V6 | Bulk operations with preview (switches, templates, message templates) across filtered businesses | MVP |
| V7 | Message templates library per vertical; per-business overrides | MVP |
| V8 | Campaign launcher across businesses (with owner approvals) | MVP |
| V9 | Outbox monitor: pending, sent, failed, per business usage | MVP |
| V10 | Smart link manager: create placements, print artwork, re-point | MVP |
| V11 | API keys and agent access management; audit viewer | MVP |
| V12 | Agency team members and assignment to businesses | MVP |
| V13 | Network-wide view: all businesses, all verticals, totals | MVP |
| V14 | Client billing (plans, invoices, dues) | P2 |
| V15 | Custom domain management | P2 |

### 3.15 Interface with VectorScale's WhatsApp system (built separately)

| # | Feature | Phase |
|---|---|---|
| WA1 | Per-business WhatsApp mode setting (A shared / B own number) — stored for the WhatsApp system to read | MVP |
| WA2 | Outbox: message requests (type, business, customer, template key, data, links, priority, send-after) via webhook + pull API; acknowledge/status back | MVP |
| WA3 | Inbound API: create/update customer, booking request, lead; record opt-in/opt-out; record delivery status | MVP |
| WA4 | Read API: business profile, hours, services/variants/prices, offers, memberships, staff, availability (approximate) | MVP |
| WA5 | Catalogue export for WhatsApp catalogue (Mode B) | P2 |

### 3.16 Security and compliance

| # | Feature | Phase |
|---|---|---|
| SC1 | Database-level tenant isolation + automated isolation tests | MVP |
| SC2 | Encrypted secrets; HTTPS everywhere; hashed PINs/passwords | MVP |
| SC3 | Consent capture wording at counter; opt-out honoured before any message request | MVP |
| SC4 | Signed, expiring links for customer card pages | MVP |
| SC5 | Rate limits on public forms and tap page (spam protection) | MVP |
| SC6 | Data stored in India region; daily backups; restore tested | MVP |
| SC7 | Phone masking for receptionists (switch) | MVP |
| SC8 | Data processing terms in client contracts (DPDP) — business task, not code | MVP |
| SC9 | Stricter area for clinic health data | When clinic pack starts |

### 3.17 Future verticals and spin-offs (model prepared now, not built)

Bakery pack (2nd: pre-orders with pickup date, custom cake notes/photo, occasions calendar) · Clinic pack ·
Café pack (coffee pass, table QR) · Restaurant growth layer on top of their POS · Local aggregator on
`vectorscale.in` · Coalition loyalty · Cross-promotion network · Gift cards · Payments with platform fee ·
Revenue-based financing partners · Benchmarks · White-label for other agencies · Self-serve SaaS tier ·
Hiring marketplace · Event/bridal bundles across businesses · Local ads.

---

## 4. Key workflows (must work end to end in MVP)

1. **Walk-in regular, under 30 seconds:** phone → badges → services (variant, stylist) → automatic
   member price / package / points → payment → bill saved → WhatsApp bill, ledger, commission, revisit
   date, post-visit message request.
2. **New customer from Instagram/Google:** smart link → site → booking request → confirm → reminders →
   visit → bill with source → dashboard attribution.
3. **Revisit reminder:** interval passed → message request → booking → visit → "returned after reminder".
4. **Unhappy customer:** post-visit message → private feedback → complaint → owner resolves. (Google link
   was sent too; no filtering.)
5. **Owner away:** daily summary at closing → dashboard.
6. **Prepaid/package/membership:** sell → confirmation → used across visits → low balance / unused
   sessions / expiry nudges → renewal.
7. **Bridal booking:** multi-person booking with event date → advance payment → reminders → final bill
   adjusts advance.
8. **Agency bulk change:** change template/switch for a filtered set → preview → publish → rollback if
   needed — by a human or an AI agent with approval.
9. **Onboarding a salon in one day:** create from template → menu & pricing → staff → products →
   import customers → links & print → train → go live.

---

## 5. Data model outline (generic core names)

```
platform ─ agency ─ business(vertical, plan, settings) ─ location
user ─ membership(user ↔ business, role)            api_key(scope, permissions)
feature_flag(scope_type, scope_id, key, value)
person(phone)  ─ customer(business, person, name, birthday, notes, source, consent…)
customer_link(family)
catalogue_category ─ catalogue_item(type: service|product, duration, revisit_interval, gst)
item_variant(price, duration, attributes)            item_addon
price_rule(member price / % off / offer / coupon)
staff(business, level, commission_rule)
booking(business, location, status, event_date, source) ─ booking_line(customer?, item, variant, staff, start, duration)
booking_request (= booking with status 'requested')
order (= bill)(number, status, totals, gst) ─ order_line(item, variant, staff, price, discount, commission)
payment(order, mode, amount)                          advance_payment(booking)
stored_value_product(type: prepaid|package|membership, rules)
customer_entitlement(customer, product, validity, family_shared)
ledger_entry(entitlement|loyalty, type: credit|debit|expire|refund|adjust, amount/sessions, order)
loyalty_rule
lead(source, status, interested_item)
feedback(order, rating, comment) ─ complaint(status, assignee, resolution)
segment(definition)  campaign(segment, template, schedule, approval)
message_request(outbox: type, customer, template_key, data, status)
consent(customer, channel, status, source, at)
smart_link(code, business, placement, destination) ─ link_event(tap/scan)
site(business, template, theme, sections, overrides, custom_css) ─ site_version
template  theme  section_definition
media_asset
daily_closing(expected by mode, counted cash, difference)
event(type, payload)   audit_log(actor, action, before, after)
approval_request(type, payload, status)
```

Vertical-specific fields go in extension tables (e.g. future `bakery_preorder_detail`), never in core.

---

## 6. Events and message types

**Events (MVP):** `customer.created`, `customer.merged`, `order.created`, `order.edited`, `order.cancelled`,
`order.refunded`, `payment.recorded`, `booking.requested`, `booking.confirmed`, `booking.reminder_due`,
`booking.arrived`, `booking.completed`, `booking.no_show`, `entitlement.sold`, `entitlement.used`,
`entitlement.low`, `entitlement.expiring`, `entitlement.expired`, `loyalty.earned`, `loyalty.redeemed`,
`feedback.received`, `complaint.opened`, `complaint.resolved`, `lead.created`, `lead.stale`,
`customer.revisit_due`, `customer.inactive`, `customer.birthday`, `consent.changed`, `link.tapped`,
`closing.submitted`, `campaign.approved`, `site.published`, `flag.changed`.

**Message request types (MVP):** `bill_receipt`, `booking_confirmation`, `booking_reminder`,
`booking_request_reply`, `post_visit_feedback_review`, `revisit_reminder`, `birthday_wish`,
`anniversary_wish`, `entitlement_purchase`, `entitlement_low_balance`, `entitlement_unused_sessions`,
`entitlement_expiry`, `membership_renewal`, `card_link`, `send_link`, `campaign`, `festival_wish`,
`owner_daily_summary`, `owner_alert`, `complaint_update`.

Each request carries: business, customer phone/name, type, template key, data fields, links,
transactional vs promotional, send-after time. The WhatsApp system decides Mode A/B and sends.

---

## 7. API and MCP

- REST API, versioned (`/api/v1`), JSON, OpenAPI spec published; same API used by all UIs.
- Auth: user sessions for UIs; scoped API keys for agents and the WhatsApp system.
- Every write supports `dry_run`; bulk endpoints require a filter preview before execution.
- Risky actions (campaign send, bulk price change, deletion, domain change, refunds) create an
  approval request instead of executing when called by an agent.
- Outgoing webhooks with signatures and retries.
- **MCP server (MVP tools):** `list_businesses`, `get_business`, `get_settings`, `set_flag`, `list_catalogue`,
  `upsert_item`, `update_prices`, `get_site`, `update_theme`, `update_section`, `preview_site`, `publish_site`,
  `rollback_site`, `bulk_update` (dry-run first), `list_segments`, `draft_campaign`, `query_metrics`,
  `get_report`, `list_outbox`, `list_failed_messages`, `list_open_complaints`, `get_audit_log`.
  Resources: schemas, section library, templates, AGENTS.md.

---

## 8. Technology and infrastructure (recommended; confirm before M0)

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | One language for UI, API, MCP; AI agents handle it very well |
| Repo | Monorepo: `apps/web` (sites, counter, dashboard, control centre), `apps/mcp`, `packages/core`, `packages/db`, `packages/ui`, `packages/verticals/salon` | Shared components, clean vertical packs |
| Web | Next.js (App Router), installable PWA, Tailwind + component library with theme tokens | Sites, apps and dashboards in one deployment; theming per business |
| Database | One managed PostgreSQL (Supabase, Mumbai region) with row-level security | One subscription; DB-enforced isolation; auth + storage included |
| ORM / migrations | Drizzle | Typed schema, plain SQL migrations, agent-friendly |
| Jobs / queue | Postgres-based queue (pg-boss) + scheduled jobs | No extra subscription |
| Auth | Supabase Auth (owners/agency) + PIN switch for counter staff; API keys for agents | Simple for low-tech staff |
| Storage | Supabase Storage + CDN image transforms | Same subscription |
| Hosting | Vercel (or similar) with domains API for custom domains | Path + custom domains with auto HTTPS |
| MCP | Official TypeScript MCP SDK, calling the REST API | No duplicate logic |
| Monitoring | Error tracking + uptime checks | Small cost, essential |

Approximate running cost at pilot scale: one database plan + one hosting plan + domains; grows slowly
with clients. (WhatsApp costs sit with the separate WhatsApp system.)

---

## 9. Non-functional requirements

- Counter screens usable on a ₹10k Android phone over 4G; bill save < 1 s typical.
- Public pages and tap page load in < 2 s on slow mobile data (tap page < 100 KB).
- Mobile-first for counter and owner; desktop-friendly for Control Centre.
- 99.5% uptime target for pilot; daily backups, monthly restore test.
- All money in paise (integers); all times stored UTC, shown IST.
- Every list paginated; every sensitive action audited; every public form rate-limited.
- Accessibility basics: large tap targets, readable contrast.

---

## 10. Build milestones and done-criteria

API endpoints, permissions, audit and tests are built inside every milestone, not at the end.

| # | Milestone | Done when |
|---|---|---|
| M0 | Foundations: monorepo, DB with tenancy + RLS, auth/roles, flags, events, audit, jobs, API skeleton, CI | Two test businesses cannot see each other's data (automated test); a flag resolves correctly through all scopes |
| M1 | Business setup: profile, staff, catalogue, variants, add-ons, products, pricing rules, import customers | A salon menu with variants is set up via UI and via API; CSV of 2,000 customers imports with duplicates merged |
| M2 | Counter billing: lookup, badges, bill, payments, GST switch, edit/cancel/refund, commission, daily closing | Flow 1 completes in < 30 s on a phone; closing report matches bills |
| M3 | Ledger products: loyalty, prepaid, packages, memberships, family sharing, approvals | Sell → use → expire scenarios reconcile line by line; owner-only actions enforced |
| M4 | Appointments & booking requests: register, multi-person/bridal, advance payments, requests inbox, follow-up list | Request → confirm → arrive → bill with advance adjusted |
| M5 | Outbox & automations: message requests, consent, all MVP message types, segments, campaigns with approval, attribution | Each automation produces the right request at the right time in tests; opted-out customers never get one |
| M6 | Owner dashboard, daily summary, monthly report, approvals inbox | Every number matches underlying bills/ledger; summary request generated at closing |
| M7 | Sites & smart links: site engine, 2 templates, themes, sections, custom CSS, booking form, card page, tap page, QR export | Two salons look clearly different from the same template; tap page works via NFC, QR and typed link |
| M8 | Control Centre + MCP: health list, bulk ops with preview, template propagation, outbox monitor, keys, audit viewer; MCP core tools | An AI agent changes a theme for 3 salons via MCP with dry-run → publish → rollback |
| M9 | Pilot: 2–3 salons onboarded, feedback loop | ≥ 80% of bills with phone in week 1; owner uses daily summary; no data-isolation incidents |

---

## 11. Decisions log

| Topic | Decision |
|---|---|
| Product | Multi-vertical platform; salons first; bakery likely second |
| Database | One shared PostgreSQL, tenant isolation in DB |
| Hosting | `vectorscale.in/<slug>`; custom domain optional with 301 |
| Short domain | Separate short `.in` domain for printed links only (candidates: `vscl.in`, `vsgo.in`, `vscale.in` — check availability) |
| Footer | "Crafted by VectorScale" |
| Language | English only |
| WhatsApp | Built separately by VectorScale (ChatSync coexistence, custom bot). Mode A shared number with business name; Mode B own number + bot + catalogue. App only exchanges message requests and inbound data via API/webhooks |
| Salon types | All: unisex, women's, men's, bridal/makeup |
| GST | Switch per business; GST on prepaid at sale or use (setting) |
| In MVP | Service-wise pricing, prepaid, packages, memberships, advance payments, loyalty, NFC/QR tap page |
| Not in MVP | Stylist app, real-time slot booking, queue, inventory, referrals, AI assistant, GBP API, offline billing, multi-branch |
| Open source | Used as reference only; core is our own |
| Code location | Separate branch; existing repo files untouched |

---

## 12. Remaining items (none block M0)

1. Confirm the tech stack in section 8 (or name preferences).
2. Short domain: check availability and buy.
3. Client contract: add data-processing clause (DPDP).
4. Pilot salons: pick 2–3 and collect their menus, price lists and customer lists.
5. GST treatment of prepaid/packages: confirm with an accountant.
