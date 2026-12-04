# VectorScale Salon OS — Workflow Study & MVP Plan

Status: planning only. No code yet.
Scope: the app as one part of VectorScale's Basic and Premium salon subscriptions.
Platform context: salons are the first vertical of VectorScale Business OS — see
`docs/platform/PLATFORM_PLAN.md` (shared core, one database, site control, API/MCP, NFC/QR, spin-offs).

**Decisions so far**
- Covers all salon types: unisex, women's beauty parlours, men's, bridal/makeup studios.
- English only (all UI text kept in one strings file).
- WhatsApp chatbot is built by VectorScale separately on each client's number — **not part of this app**;
  the app exposes API + webhooks the chatbot uses.
- Hosting: `vectorscale.in/<salon-slug>` by default; movable to the client's own domain.
- GST and every other feature are switches, set centrally by the agency or by the salon where allowed.

---

## 1. The one idea that shapes everything

The app should not be the thing VectorScale sells. VectorScale sells **more customers, more repeat
visits, better reviews and owner control**, delivered through a bundle of services (Google Business,
SEO, WhatsApp, reviews, Instagram, loyalty, website, app, dashboard).

Almost every one of those services needs the **same data**: who the customer is (phone number), what
they had done, when, by whom, and for how much. Today that data lives in a paper bill book or nowhere.

So the app's real job is to be the **data spine of the subscription**:

```
            Counter (billing)  ──►  customer + visit + amount + stylist
                     │
     ┌───────────────┼──────────────────────────────────────────────┐
     ▼               ▼               ▼              ▼                 ▼
 Review request   Revisit reminder  Loyalty points  Birthday/festival  Owner dashboard
 (Google boost)   (retention)       (loyalty card)  wishes (CRM)       + VectorScale impact report
```

If the counter captures a bill with a phone number, every service in the bundle works and VectorScale
can **prove** its value. If it doesn't, retention, reviews, loyalty and the dashboard all go dark.

**Therefore the MVP is judged by one number: % of bills entered in the app with the customer's phone
number.** Everything in the MVP should either raise that number or turn that data into visible value.

---

## 2. How a typical Indian salon actually runs (ground reality)

Assumptions to validate with the first pilot salons:

- Mostly **walk-ins and phone/WhatsApp bookings**. Very few customers book through a website.
- Receptionist (sometimes the owner or a senior stylist) uses an **Android phone**, maybe a cheap
  tablet or old desktop. Staff turnover is high, so the app must be learnable in ~15 minutes.
- Billing is a **paper bill book** or a basic billing app. Payment is mostly **UPI and cash**.
- Stylists work on **commission**; month-end commission is calculated by hand and often disputed.
- Owner is often **not at the salon** and worries about **cash leakage**, unauthorised discounts and
  staff taking clients with them when they leave.
- Many small salons are **not GST-registered**; some are.
- Customers will share their phone number readily **if there is a reason** (loyalty points, digital
  bill, birthday offer).
- Bridal/makeup studios work differently: high-value bookings fixed weeks ahead, trials, **advance
  payments**, several people in one booking (bride + family), sometimes at the venue.

---

## 3. Each stakeholder: real workflow, real pain, what the app must do

### 3.1 Customer

| Moment | Today | What the app/service gives |
|---|---|---|
| Discovers salon | Google Maps, Instagram, word of mouth | GBP + SEO + Instagram (agency services) all point to **one salon page** with a tracked link |
| Asks price / books | Calls or WhatsApps, waits for reply | **WhatsApp chatbot** (built separately by VectorScale) answers from the salon's menu via the app's API and creates a **booking request** in the app |
| Visits | Waits, gets service | Recognised by phone number; stylist knows preferences (notes) |
| Pays | Cash/UPI, paper bill or none | **Digital bill on WhatsApp** with loyalty balance |
| After visit | Nothing | One WhatsApp: thank you + **Google review link** + "something wrong? tell the owner" |
| 30–45 days later | Forgets, may try another salon | **Revisit reminder** with one-tap booking |
| Birthday / Diwali | Nothing | Wish + offer |
| At the counter | — | **NFC tap card / QR** → review, Instagram, loyalty card, save contact |

The customer never has to install anything or create an account. Their identity is their phone number.

### 3.2 Receptionist (the most important user for adoption)

Day in the life: opens salon → answers calls and WhatsApps all day → writes bookings in a register →
greets walk-ins → assigns stylists → writes bills, calculates totals and discounts → collects cash/UPI →
tallies cash at closing → tells the owner the day's total.

Pains: phone keeps ringing, WhatsApp messages get missed, mental arithmetic on bills, cash tally
mismatch, can't remember regulars, owner asking "how much today?".

**The app must make the receptionist's day easier, not add work.** Minimum actions:

1. Type phone number → customer found (or add name once).
2. Tap services + stylist → total, discount, loyalty shown automatically.
3. Tap payment mode → bill saved, WhatsApp bill sent automatically.
4. See today's appointments / booking requests and confirm with one tap.
5. At closing: enter cash counted → done.

Everything else (receipts, reminders, review requests, loyalty, wishes, reports) happens without them.

### 3.3 Stylist

Cares about: their commission being right, their regular clients, not doing admin work.

**Not in the MVP as a separate app.** Stylists rarely use phones during work and an attendance/leave
app is not why salons buy this. Instead:

- Stylist is selected on every bill line → commission is calculated automatically.
- This creates a **natural pressure for every service to be billed in the app**: a stylist whose
  service is not in the system does not get commission for it. This is the strongest driver of
  data capture and should be explained to staff on onboarding day.
- Later: a read-only "my earnings this month" link per stylist (cheap to add once bills exist).

### 3.4 Salon owner (the paying customer)

Wants: today's sales from anywhere, no leakage, staff accountability, more customers, proof that
VectorScale's fee is worth it.

Reality: many owners will **not open a dashboard daily**. So the most valuable owner feature is a
**daily WhatsApp summary at closing time**, with the dashboard as the place to dig deeper.

Detailed dashboard plan in section 6.

### 3.5 VectorScale team (agency)

Runs 10–50 salons with a small team. Needs to: onboard a salon in a day, set up menu/templates once,
run festival and win-back campaigns for all salons, see failures (WhatsApp not delivered, salon stopped
billing), and generate the monthly report that justifies renewal.

---

## 4. How each subscription service connects to the app

| Service in the bundle | Done outside the app (agency work) | Where the app plugs in |
|---|---|---|
| Google Business Manager | Profile, posts, photos, Q&A | Booking link + review link on GBP point to app's tracked links; rating/review count shown in dashboard |
| AI Engine Listing / SEO | Content, citations, schema | Website is generated from the app's **salon profile** (services, prices, stylists, hours, reviews) with structured data — one source of truth |
| WhatsApp Chatbot | Built and run by VectorScale on the client's number | App provides API (menu, prices, hours, create customer/booking request/lead) + webhooks |
| WhatsApp Lead Mgmt & Retention | Campaign strategy | Leads list, revisit reminders, win-back lists — all driven by app data |
| Birthday / Festival / Offers | Festival calendar, creatives, copy | Customer list + birthdays + consent from the app; sending through the app's message layer |
| Organic Google Review Boosting | Strategy, GBP replies | Post-visit review message triggered by every bill; NFC/QR taps counted |
| Loyalty Card | Programme design with owner | Points/stamps calculated on every bill; digital card page per customer |
| Instagram / Social Media | Content, posting | Tracked Instagram booking link; (later) stylists upload work photos to a content inbox for the agency |
| Website | Design | Salon page + booking request form, fed by the salon profile |
| App | — | Customer-facing salon web app (PWA) + staff app |
| Owner's Dashboard | Monthly review call | Operations + **VectorScale impact** section |
| **Premium:** Branded App | — | Same PWA under the salon's name and icon at `vectorscale.in/<slug>` (or their domain), "Crafted by VectorScale" credit |
| **Premium:** WhatsApp Shop | Catalogue setup | Services/products synced from salon profile to WhatsApp catalogue (phase 2) |
| **Premium:** NFC Tap Card | Printing, placement | Card points to a VectorScale redirect URL → smart tap page; taps counted |

Two design decisions follow from this table:

1. **Salon profile is the single source of truth.** Services, prices, durations, stylists, hours,
   offers are entered once and feed the website, chatbot, GBP, WhatsApp catalogue and billing.
2. **Every physical or digital link goes through a VectorScale redirect** (QR, NFC, Instagram bio,
   GBP booking button, campaign links). This gives attribution for the dashboard and lets the
   destination change later without reprinting cards.

---

## 5. MVP scope (thin, useful, extensible)

### 5.1 In the MVP

**A. Salon setup (agency does this during onboarding)**
- Salon profile: name, logo, address, hours, contact, Google review link, Instagram link.
- Service menu: category, name, price, typical duration, revisit interval (e.g. haircut 30–45 days).
  Full pricing rules in **H** below.
- Staff list with simple commission % (per stylist, optionally per service category).
- Loyalty rule: **one** simple rule chosen by owner (e.g. X% of bill as points, or every Nth visit a reward).
- Import existing customers from Excel/CSV/phone contacts. **This is a launch feature** — nobody will
  retype 2,000 customers.
- Plan flags: Basic / Premium.

**B. Counter (receptionist) — phone-first**
- Customer lookup by phone number; quick add (name; birthday optional — "for your birthday gift").
- Duplicate detection on phone number.
- New bill: services (+ stylist per line), products as free-text lines, discount (amount + reason),
  loyalty redemption, payment mode (cash / UPI / card / split), GST invoice when the GST switch is on.
- Bill saved → digital bill sent on WhatsApp automatically.
- Edit/cancel a saved bill only with a reason; owner is notified (audit log).
- Simple appointment register: date, time, customer, service, stylist (optional);
  status booked → arrived → completed (opens bill) / no-show.
- **Booking requests inbox**: requests from chatbot/website appear here; receptionist confirms or
  proposes another time with one tap; customer gets WhatsApp confirmation; reminder before the visit.
- **Advance payments** on a booking (bridal, makeup, packages): amount received, mode, adjusted in
  the final bill. Booking can hold several people and an event date.
- Customer notes (preferences, "likes short fade", allergies, skin type).
- **Send link** button on a customer: sends review / loyalty card / booking link on WhatsApp (for
  customers whose phones can't tap or scan).
- Daily closing: system shows totals by payment mode; receptionist enters cash counted; difference
  recorded and sent to owner.

**C. Automations (run by themselves)**
- Post-visit message (every bill, same for everyone): thank you + Google review link + private
  "tell the owner" feedback link. Low rating or complaint → owner alert, open/resolved status.
- Revisit reminder when a customer passes the service's interval; stops if they book or visit.
- Birthday wish (+ optional offer) for customers with birthday and consent.
- Inactive list at 60 / 90 days (agency launches win-back campaigns from it).
- Appointment confirmation and reminder.
- Daily owner summary on WhatsApp at closing.
- Monthly impact report (generated; agency reviews before sending).

**D. Customer-facing (no install, no login)**
- Salon page: services and prices, hours, map, WhatsApp, Instagram, reviews, booking request form.
- My loyalty card page (opened from the WhatsApp bill link): points/stamps, past visits.
- Tap/QR page (NFC card, standee, mirror stickers): Google review, Instagram, loyalty card (secure
  link via WhatsApp), pay by UPI, save contact, WhatsApp us, price list. Works on every phone: NFC tap,
  QR scan, printed short link, or receptionist's "Send link". Details in platform plan §7.

**E. Chatbot connection (the bot itself is built separately)**
- API for the bot: read menu/prices/hours/offers; create customer, booking request, lead.
- Webhooks to the bot: booking confirmed, bill created (if the bot sends messages).
- Enquiries that don't become bookings appear as leads in the follow-up list (with source).
- App messages (bills, reminders, wishes) are handed to VectorScale's separate WhatsApp system as
  message requests; that system sends them (Mode A or B). See platform plan §6.2.

**F. Owner dashboard** — see section 6.

**H. Service-wise pricing**
Salon prices are rarely one number per service. Each service can have:
- **Base price** (e.g. Haircut ₹300).
- **Variants**, each with its own price and duration — set per service, only the ones that apply:
  - by hair length / type (short, medium, long, extra long) — colour, spa, smoothening, keratin;
  - by stylist level (junior, senior, creative director / celebrity artist);
  - by gender for unisex salons (men's haircut vs women's haircut);
  - by package tier (bridal: basic / premium / HD / airbrush).
- **"Starting from" price** for services whose final price is decided after consultation (e.g. hair
  colour from ₹1,500); receptionist enters the final price at billing within an allowed range.
- **Add-ons** (e.g. head massage +₹150 with hair spa).
- **Member price** per service (see I) — a fixed member price or a % off.
- **GST**: prices entered tax-inclusive or tax-exclusive, per the salon's GST switch.
- Later (no change to the design needed): different prices per branch, weekday/off-peak prices.

At billing the receptionist picks service → variant (only if the service has variants) → stylist; the
right price fills in automatically. Manual price change only within the allowed range or with a discount
reason.

**I. Prepaid, packages and memberships (what the salon sells to its own customers)**
Three simple products, all configured by the agency/owner per salon, all optional (switches):

| Product | Example | How it works |
|---|---|---|
| **Prepaid card (wallet)** | Pay ₹5,000, get ₹6,000 credit, valid 12 months | Balance used as a payment mode at billing, partly or fully. Top-ups allowed. |
| **Service package** | 6 haircuts for ₹1,200; 4-session facial course; bridal package (makeup + hair + draping + pre-bridal) | Sessions per service tracked; each visit uses one; bill shows ₹0 for that service and "4 of 6 left". |
| **Membership** | ₹999/year: 20% off all hair services, member price on facials, 1 free head massage a month | Gives member prices/discounts (per service or per category) and free monthly benefits while active. |

Rules (set once per salon):
- Validity / expiry for each product; who can use it — the customer only, or **family members** linked
  to the account (common in Indian households).
- Whether member discount combines with offers, and whether loyalty points are earned on prepaid
  redemptions — simple on/off switches, so bills are never ambiguous.
- Refund, transfer, extension of validity, or manual balance correction: **owner approval only**,
  always in the audit log.

At the counter:
- Phone lookup shows a badge: **"Member · ₹2,350 balance · 3 haircuts left · expires 12 Mar"**.
- Billing applies prices in a fixed order: variant price → member price/discount → offer → package
  session → loyalty points → payment (prepaid balance, then cash/UPI/card for the rest).
- WhatsApp bill shows what was used and what is left.
- Selling a prepaid card, package or membership is itself a bill (counted as a sale on that day).

Automatic messages (as message requests to the WhatsApp system):
- Purchase confirmation with balance/sessions.
- Low balance, sessions unused for a long time ("You still have 3 haircuts left — book now") — a strong
  retention nudge.
- Expiry reminder 15 and 3 days before; membership renewal reminder.

Built on the platform's **ledger** (every credit, use, expiry, refund is a ledger entry), the same one used
for loyalty points — so the balance is always explainable line by line, and bakery/café plans (coffee
pass, cake club) reuse it later.

**G. Agency console (internal, minimal)**
- List of salons with health: bills today/this week, % bills with phone number, messages failed.
- Edit salon profile, menu, templates, plan.
- Launch a campaign to a segment (inactive 60/90 days, festival to all opted-in) — template + send.
- Message log and failures.

### 5.2 Deliberately NOT in the MVP (and why)

| Feature from the ChatGPT plan | Why it waits |
|---|---|
| Customer real-time slot booking engine | Needs accurate durations and stylist availability; salons don't maintain them yet. Booking *requests* confirmed by reception give 90% of the value |
| Stylist app, attendance, leave, shifts | Not why salons buy; stylists won't use it daily |
| Walk-in digital queue | Useful only for high-volume salons; add per demand |
| Referral engine | Phase 2; loyalty card and NFC page are where it will live |
| Inventory | Not core to the growth promise |
| AI owner assistant, AI campaign generation | Only valuable once months of clean data exist |
| Campaign builder UI for owners | Agency runs campaigns; owner approves |
| AI review replies, GBP API sync | GBP API needs approval; agency handles replies manually at first |
| WhatsApp Shop | Premium, phase 2 |
| Multi-branch | Phase 3 |
| Offline billing | Phase 2; in MVP, show a clear "you're offline" state and let reception retry |

---

## 6. Owner dashboard (MVP)

Mobile-first, five sections. Every number taps through to the list behind it.

**1. Today** (also the daily WhatsApp summary)
- Total sales; split by cash / UPI / card.
- Number of bills; new vs returning customers.
- Appointments: booked / completed / no-show.
- Total discounts given (and by whom).
- Bills edited or cancelled (with reasons).
- Closing: expected cash vs counted cash, difference.

**2. This month**
- Revenue vs same period last month; average bill value.
- Repeat customer %.
- Top services by revenue.
- Revenue per stylist and **commission payable** (this alone saves the owner hours every month).

**3. Customers**
- Due for revisit this week; inactive 60 / 90 days (with their past spend).
- Birthdays this week.
- Top customers by spend.

- Prepaid, packages, memberships: sold this month, **outstanding balance owed to customers** (prepaid
  credit and unused sessions), active members, expiring in the next 30 days.
- Two separate figures: **money collected** (includes prepaid sales) and **service revenue** (services
  actually delivered) — so a month with large prepaid sales doesn't look better than it is.

**4. Feedback**
- Open complaints / low ratings, resolved, average time to resolve.

**5. Growth — "What VectorScale did for you"** (the renewal section)
- Google rating and reviews gained this month (entered by agency or from GBP when API access exists).
- Review link opens and NFC/QR taps.
- Enquiries and booking requests from WhatsApp, website, Instagram, Google (by source).
- Customers who came back after a reminder or campaign, and the revenue from them.
- Messages sent (bills, reminders, wishes, campaigns).

---

## 7. The core end-to-end flows the MVP must nail

**Flow 1 — Walk-in regular (most common, must take < 30 seconds)**
Phone number → customer found, notes and loyalty visible → add services + stylist → total →
UPI → save. Automatically: WhatsApp bill with points, visit history updated, stylist commission
recorded, review/feedback message queued, next revisit date set.

**Flow 2 — New customer from Instagram/Google**
Taps tracked link → salon page → booking request → receptionist confirms → WhatsApp confirmation +
reminder → visit → Flow 1 (first bill records source = Instagram) → dashboard shows "new customer
from Instagram, ₹X".

**Flow 3 — Customer slipping away**
Haircut 40 days ago, interval 30–45 → reminder with booking link → books → visit → dashboard shows
"returned after reminder, ₹X". If no visit by 90 days → inactive list → agency win-back campaign.

**Flow 4 — Unhappy customer**
Post-visit message → taps "tell the owner" → owner alert → owner calls, marks resolved. The Google
review link was sent to this customer too (no filtering of unhappy customers).

**Flow 5 — Owner away from salon**
Closing time → WhatsApp: "Today ₹18,400 · 31 bills · 9 new · cash short ₹200 · 2 bills edited".
Taps link → dashboard.

---

## 8. Architecture choices that let later features plug in easily

These are cheap to do now and expensive to retrofit:

1. **Multi-tenant from day one.** Every record carries `salon_id`; isolation enforced in the database
   (e.g. row-level security), not just hidden in the UI. One deployment serves all salons, which the
   shared WhatsApp number and agency console require anyway.
2. **Event log.** Every action emits an event (`bill.created`, `bill.cancelled`, `appointment.confirmed`,
   `customer.created`, `lead.created`, `link.tapped`, `feedback.received`). Automations subscribe to
   events. New features later (referrals, memberships, AI insights) are new subscribers, not rewrites.
3. **Messaging layer.** Templates, consent/opt-out, scheduled queue, retries, and a provider adapter.
   Shared number vs client's own number is configuration. Never use unofficial WhatsApp Web libraries.
4. **Tracked link / redirect service.** All QR, NFC, Instagram, GBP and campaign links. The basis of
   all attribution.
5. **Customer identity = phone number** (normalised), with merge for duplicates.
6. **Salon profile as single source of truth** for website, chatbot (via API), billing, catalogue.
10. **Generic core names** (catalogue item, staff, booking, order) so restaurants, cafés, bakeries and
    clinics reuse the same core — see platform plan §2.3.
7. **Plan / feature flags** per salon (Basic, Premium, add-ons).
8. **Audit log** for edits, cancellations, discounts.
9. **One PWA, role-based views** (customer pages, counter, owner, agency) rather than separate apps.

Open-source: as discussed, check Pronto (WhatsApp Cloud API, PWA POS) and Openfront first, but only
reuse them if multi-tenancy can be added cleanly. Since the MVP above is deliberately small, building it
fresh on a standard stack with those projects as references is a realistic alternative. That decision
comes out of the code assessment, not before it.

---

## 9. Compliance and cost guardrails

- **Google reviews:** ask every customer the same way; no rewards for reviews; never send the review
  link only to happy customers.
- **WhatsApp:** official Business Platform only; opt-in recorded; opt-out honoured; marketing messages
  need approved templates. Business-initiated messages cost money per message — include a monthly
  message quota in each plan.
- **Data protection (India DPDP Act):** record consent for marketing; let customers opt out; salon data
  isolated; export on request.
- **Instagram:** track link clicks; do not claim to verify follows.

---

## 10. Onboarding day (agency playbook the app must support)

1. Salon profile, service menu with prices and revisit intervals, staff and commission %.
2. Import existing customer list.
3. WhatsApp: shared-number entry links (Basic) or start Meta verification of client's number (Premium,
   takes days).
4. Google review link, Instagram link, print QR + NFC cards.
5. 15-minute receptionist training on Flow 1; explain to stylists that commission comes from app bills.
6. Owner: dashboard login and daily summary on.

**Success checks:** Week 1 — ≥ 80% of bills in the app with a phone number. Month 1 — reviews gained,
customers returned after reminders, owner opens summary daily.

---

## 11. After the MVP (in order)

1. Offline billing.
2. Referral programme (inside loyalty card + tap page).
3. Real-time online slot booking; walk-in queue.
4. Stylist earnings view; content inbox for Instagram photos.
5. WhatsApp Shop sync; GBP API (reviews, insights); AI review reply drafts.
6. AI owner assistant, AI segmentation and insights; multi-branch; inventory.

---

## 12. Open questions for VectorScale

Answered: NFC/QR (designed in platform plan §7), branded app & hosting, chatbot (external), salon types
(all), language (English), GST (switch).

Prepaid, packages, memberships and service-wise pricing: **in the MVP** (section 5.1 H and I).

To confirm with each salon's accountant: how GST applies to prepaid cards and packages (at sale or at
use). The app supports both via a setting.

WhatsApp decided: Mode A (VectorScale shared number, business name in every message) or Mode B (client's
own number via ChatSync coexistence + custom chatbot + catalogue). See platform plan §6.
