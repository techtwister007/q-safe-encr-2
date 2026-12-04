# VectorScale Salon OS — Workflow Study & MVP Plan

Status: planning only. No code yet.
Scope: the app as one part of VectorScale's Basic and Premium salon subscriptions.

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
- Hindi / Hinglish is often more comfortable than English for staff and customers.

---

## 3. Each stakeholder: real workflow, real pain, what the app must do

### 3.1 Customer

| Moment | Today | What the app/service gives |
|---|---|---|
| Discovers salon | Google Maps, Instagram, word of mouth | GBP + SEO + Instagram (agency services) all point to **one salon page** with a tracked link |
| Asks price / books | Calls or WhatsApps, waits for reply | **WhatsApp chatbot** answers prices/timings from the salon's menu, takes a **booking request** |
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
| WhatsApp Chatbot | Bot flows, tone | Bot reads services/prices/hours from salon profile; booking requests and enquiries land in the app |
| WhatsApp Lead Mgmt & Retention | Campaign strategy | Leads list, revisit reminders, win-back lists — all driven by app data |
| Birthday / Festival / Offers | Festival calendar, creatives, copy | Customer list + birthdays + consent from the app; sending through the app's message layer |
| Organic Google Review Boosting | Strategy, GBP replies | Post-visit review message triggered by every bill; NFC/QR taps counted |
| Loyalty Card | Programme design with owner | Points/stamps calculated on every bill; digital card page per customer |
| Instagram / Social Media | Content, posting | Tracked Instagram booking link; (later) stylists upload work photos to a content inbox for the agency |
| Website | Design | Salon page + booking request form, fed by the salon profile |
| App | — | Customer-facing salon web app (PWA) + staff app |
| Owner's Dashboard | Monthly review call | Operations + **VectorScale impact** section |
| **Premium:** Chatbot on own number | Meta verification for client number | Same bot, different number — a configuration switch, not new code |
| **Premium:** Branded App | — | Same PWA with salon's own domain, name, icon (optionally a Play Store listing) |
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
- Staff list with simple commission % (per stylist, optionally per service category).
- Loyalty rule: **one** simple rule chosen by owner (e.g. X% of bill as points, or every Nth visit a reward).
- Import existing customers from Excel/CSV/phone contacts. **This is a launch feature** — nobody will
  retype 2,000 customers.
- Plan flags: Basic / Premium.

**B. Counter (receptionist) — phone-first**
- Customer lookup by phone number; quick add (name; birthday optional — "for your birthday gift").
- Duplicate detection on phone number.
- New bill: services (+ stylist per line), products as free-text lines, discount (amount + reason),
  loyalty redemption, payment mode (cash / UPI / card / split), optional GST invoice format.
- Bill saved → digital bill sent on WhatsApp automatically.
- Edit/cancel a saved bill only with a reason; owner is notified (audit log).
- Simple appointment register: date, time, customer, service, stylist (optional);
  status booked → arrived → completed (opens bill) / no-show.
- **Booking requests inbox**: requests from chatbot/website appear here; receptionist confirms or
  proposes another time with one tap; customer gets WhatsApp confirmation; reminder before the visit.
- Customer notes (preferences, "likes short fade", allergies).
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
- Tap/QR page (used by NFC card): leave a Google review, follow on Instagram, view loyalty card,
  save salon contact.

**E. WhatsApp chatbot (basic)**
- Answers price / timing / location questions from the salon profile.
- Takes booking requests (service, day, preferred time) → booking requests inbox.
- Conversations that don't end in a request → lead in a follow-up list (with source).
- Hands over to a human when stuck.
- Basic plan: runs on VectorScale's shared number; each salon's entry links carry a salon code so the
  bot knows which salon the customer means. Premium: client's own number.

**F. Owner dashboard** — see section 6.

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
| Memberships / prepaid packages | Common in India, but need balance tracking and refunds — first follow-up after MVP |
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
6. **Salon profile as single source of truth** for website, chatbot, billing, catalogue.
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

1. Memberships / prepaid packages; offline billing.
2. Referral programme (inside loyalty card + tap page).
3. Real-time online slot booking; walk-in queue.
4. Stylist earnings view; content inbox for Instagram photos.
5. WhatsApp Shop sync; GBP API (reviews, insights); AI review reply drafts.
6. AI owner assistant, AI segmentation and insights; multi-branch; inventory.

---

## 12. Open questions for VectorScale

1. **NFC Tap Card features** — the list stopped at "Rating". What else should a tap do (Instagram
   follow, save contact, loyalty card, payment, menu)?
2. **"App" (Basic) vs "Branded App" (Premium)** — proposed: Basic = salon page under a VectorScale
   address; Premium = salon's own domain, name and icon (optionally Play Store). Agree?
3. **Basic WhatsApp chatbot** — confirm it runs on one VectorScale number shared across Basic salons.
4. **Target salons** — unisex / ladies' parlour / men's; city tier; do they already use billing software?
5. **Language** — Hindi/Hinglish UI and message templates needed from day one?
6. **GST** — how many target salons are GST-registered?
7. **Prepaid packages / memberships** — how common in your clients? (Decides whether it moves into MVP.)
