# VectorScale WhatsApp Engine: requirements

Status: **revision 3**. Revision 2 applied the owner's decisions and added the customer lifecycle and gap review (§17–§21). Revision 3 adds:

- the ChatSync adapter, mapped against ChatSync's real API docs (§22);
- minimum order value on every discount (§23);
- review routing (§24);
- the stylist switch (§25);
- salon types (§26);
- further gaps (§27);
- the salon onboarding checklist (§28).

When it's agreed, a dedicated session builds it.

This is the "WhatsApp system" that `docs/FINAL_SPEC.md` keeps outside the core app. It covers:

- transactional and promotional messages;
- the chatbot;
- the shared inbox;
- lead management;
- retention journeys;
- growth measurement.

Everything is controllable through the REST API and MCP, so the owner's AI agent (Claude) can run it.

---

## 0. What this must achieve (growth, not features)

Every feature below exists to move one of these numbers for a salon. Each is measured per salon, every month, and reported in the owner dashboard and the monthly "What VectorScale did for you" report.

| Goal | Metric |
|---|---|
| **G1. Convert more enquiries** | Lead → booking rate; median time to first reply (target under 1 minute, any hour) |
| **G2. Fill the calendar** | Bookings made on WhatsApp; slots refilled after cancellations; no-show rate (target −30%) |
| **G3. Bring customers back sooner** | Repeat-visit rate; average days between visits; win-backs of customers inactive 60/90 days |
| **G4. Raise spend per customer** | Memberships, prepaid and packages sold through WhatsApp journeys; add-on uptake |
| **G5. Reputation and referrals** | Google reviews gained; new customers from referrals |
| **G6. Prove it** | Incremental revenue against a hold-out group, cost of WhatsApp messages, ROI |

It must also protect what makes growth possible:

- **The number's health:** quality rating, opt-out rate, staying within Meta's messaging limits.
- **Trust:** consent, sensible frequency, no spam.
- **Cost:** pay for marketing messages only when they're likely to earn more than they cost.

---

## 1. Context and constraints

### 1.1 The two modes (a per-salon setting, switchable)

| | **Mode A: Shared number** | **Mode B: Own number** |
|---|---|---|
| Number | VectorScale's WhatsApp number, sending on the salon's behalf | The salon's own number, connected through **ChatSync with coexistence** (the owner keeps using the WhatsApp Business app on the phone) |
| Branding | Every message names the salon ("Glamour Studio: your appointment…") | Salon's own profile, name and logo |
| Transactional and promotional messages | Yes | Yes |
| Chatbot | **Minimal "service replies" only** (§6.9): booking buttons, my card, STOP, "contact the salon" | **Full chatbot** (§6) |
| WhatsApp catalogue | No | Yes (§7) |
| Shared inbox | Replies routed to the right salon; read-only alert to the owner | Full inbox (§5) |
| Who pays Meta | VectorScale (built into the plan price) | The salon's WhatsApp account, through ChatSync |
| Templates | One VectorScale set with a `{{salon}}` variable | Approved per salon account; pushed in bulk from the Control Centre |

- **Switching A → B** is a guided flow in the Control Centre:
  - connect the number;
  - submit and approve templates;
  - optionally send a one-time "we now have our own WhatsApp" message to customers who opted in;
  - flip the mode.

  Consent is held per salon, so it carries over.
- **Switching B → A** is also possible, e.g. when a salon disconnects its number.
- The mode is already stored in core (`whatsapp.mode` switch) and is included in every outbox message.

### 1.2 How it fits the existing app
- **Core** (`packages/core`) stays the source of truth for:
  - customers, consent, bookings, slots, bills, cards;
  - leads (the table exists);
  - offers, and which messages are due (the outbox).
- It already provides:
  - the outbox, delivered by pull API or a signed `message.due` webhook;
  - status callbacks;
  - inbound APIs: find/create customer, booking request, lead, consent;
  - a read API: salon profile, hours, menu, offers, staff.
- **The WhatsApp engine** is a new service in this monorepo (`apps/whatsapp`). It owns:
  - the number connections;
  - templates;
  - conversations and messages;
  - chatbot flows and their state;
  - the message send queue;
  - lead follow-up sequences;
  - WhatsApp metrics.
- It talks to core **only through core's API**, using a key of kind `whatsapp`, plus core's webhooks. Core never calls WhatsApp directly. This keeps the two independent and lets the WhatsApp provider change without touching core.
- **Data:** its tables live in the same Postgres cluster under a separate schema (`wa`). Every row carries `business_id` and is row-level secured like core.
- **Staff logins:** staff use their existing core login (single sign-on via a session check against core). The **Inbox** appears as a tab in the staff app.
- **Core additions this project will need** (built in core, with tests):
  - referral codes and rewards (spec L4, brought forward from P2);
  - a booking waitlist;
  - lead follow-up fields (assignee, next follow-up, score, lost reason);
  - more message types (§4.2);
  - events the engine subscribes to.

### 1.3 ChatSync (the WhatsApp provider)
- ChatSync connects each client number with **coexistence**.
- **The chatbot is not ChatSync's bot builder.** All chatbot logic is ours: ChatSync is used only for sending, receiving and number/template management.
- Everything provider-specific sits behind a **provider adapter** interface, so that:
  - a Meta Cloud API adapter could be added later without changing anything else;
  - a **fake provider** (simulator) runs all tests and demos without real WhatsApp.

  The interface covers:
  - sending text, templates, media, interactive messages (buttons/lists), product messages and Flows;
  - managing templates;
  - media upload;
  - number status (quality, limits);
  - catalogue sync;
  - parsing webhooks (incoming messages, statuses, coexistence echoes, template status changes, number quality changes);
  - verifying webhook signatures.
- **ChatSync's API docs have now been reviewed.** §22 maps every capability this spec needs to a ChatSync endpoint and lists the gaps and the questions to put to ChatSync. The most important gap: **no inbound or status webhook is documented**.

### 1.4 WhatsApp rules the design must respect
These are Meta policy and change over time; the build must check the current versions.

- **24-hour customer service window:**
  - after a customer messages the salon, free-form replies are allowed for 24 hours;
  - outside that window, only **approved templates** may be sent;
  - templates have a category: **marketing**, **utility** or **authentication**;
  - customers arriving from click-to-WhatsApp ads open a longer free window.
- **Pricing (per message, by category):**
  - service replies and utility templates sent inside an open window are free or cheaper;
  - marketing costs the most.

  The engine must **prefer the cheapest compliant way** to send each message, and log the cost of every message.
- **Opt-in is required, and opt-out must be honoured** (STOP keyword, the template's opt-out button).
- **Meta caps marketing messages per person.** It may refuse sends with a "healthy ecosystem" error; those must not be retried at once.
- **Quality rating and messaging limits per number:**
  - blocks and reports lower quality;
  - low quality pauses templates and lowers limits.
- **Coexistence specifics:**
  - messages the owner sends from the phone app arrive as *echoes*;
  - echoes must show in the inbox and **pause the bot for that chat**;
  - echoes must never trigger the bot or opt-out logic;
  - coexistence numbers have lower sending throughput.
- **Login codes** go as **authentication** templates with a copy-code button.

---

## 2. Settings (per salon, all also editable through the API/MCP)

- **Mode:** A or B, plus connection status and health.
- **Feature switches** (inherit the core switch hierarchy, agency → plan → salon):
  - chatbot;
  - AI understanding (§6.8);
  - catalogue;
  - each automation journey;
  - campaigns;
  - referral programme;
  - waitlist;
  - after-hours auto-reply;
  - review requests;
  - abandoned-booking recovery.
- **Hours and timing:** business hours (from the profile), quiet hours, send windows for marketing, reminder timings.
- **Frequency limits:**
  - maximum marketing messages per customer per week and per month;
  - a daily cap per salon (exists in core);
  - pause marketing to people who haven't read the last N messages.
- **Human handover:**
  - how long the bot stays paused after staff or the owner reply (default 12h);
  - who gets handover alerts;
  - how long before an unanswered chat raises an alert.
- **Budget (Mode B):** a monthly spend cap for marketing messages and an alert at 80%.
- **Brand voice for messages and bot:** salon name, sign-off, tone preset (warm / premium / youthful).

---

## 3. Number onboarding and health (Mode B)

- **Control Centre checklist:**
  1. connect via ChatSync coexistence;
  2. verify the number;
  3. register our webhook;
  4. sync the profile (about, address, hours, website, logo, email) from the salon profile;
  5. submit the template pack and track approval;
  6. test send.
- **Health monitor**, shown per number:
  - quality rating (green/yellow/red);
  - messaging limit tier;
  - failed sends;
  - template pauses;
  - opt-out rate.
- **Automatic protection:**
  - quality turns yellow → halve marketing throughput and alert the agency;
  - red → stop marketing and alert;
  - a template paused → switch to a backup template or free-form where allowed.
- **Warm-up for new numbers:** ramp marketing volume gradually instead of blasting on day one.

---

## 4. Templates and the message catalogue

### 4.1 Template library
- One library per vertical, with **variables** (`{{customer}}`, `{{salon}}`, `{{service}}`, `{{when}}`, `{{link}}` …).
- Each template has:
  - a category;
  - buttons: quick reply, link (always our tracked short link), call, copy code (offers and login codes), marketing opt-out;
  - an optional header image;
  - a footer.
- Library variants:
  - **Mode A** templates always start with the salon name;
  - **Mode B** templates are the same text without that prefix.
- **Bulk submit** to all salon numbers, using core's existing bulk preview/apply/rollback pattern.
- **Status sync** (pending / approved / rejected with reason / paused).
- **Rejection helper:** suggest compliant wording (AI-assisted, human approved).
- **Versioning** and **A/B variants** (§9.4).
- **Per-salon wording overrides** without forking the library, like site overrides.
- **Fallback chain** per message type: free-form if a window is open → utility template → (marketing only if the type is promotional).

### 4.2 Message types
Core already has many of these; the engine needs a template or free-form for every one.

| Type | Category | Trigger | Growth goal |
|---|---|---|---|
| `login_otp` | authentication | customer app login | (enables booking) |
| `booking_confirmation` | utility | booking confirmed | G2 |
| `booking_request_received` | utility | request needs staff confirmation | G2 |
| `booking_reminder` 24h / 2h with **Confirm / Reschedule / Cancel** buttons | utility | before appointment | G2 (no-shows) |
| `booking_rescheduled` / `booking_cancelled` | utility | changes | G2 |
| `waitlist_slot_open` (new) | utility | earlier slot freed | G2 |
| `digital_bill` | utility | bill saved | trust |
| `post_visit_feedback_review` with 1–5 rating buttons | utility | after visit | G5 |
| `referral_invite` (new) | marketing | 4–5★ feedback | G5 |
| `referral_reward` (new) | utility | referred friend's first paid visit | G5 |
| `revisit_reminder` (+ second nudge) with Book button | marketing | service interval reached | G3 |
| `rebook_prompt` (new) | utility (in window) | right after the visit | G3 |
| `birthday_wish` / `anniversary_wish` (+ offer code) | marketing | date | G3/G4 |
| `win_back` 60/90 days (personalised: last service, favourite stylist) | marketing | inactivity | G3 |
| `low_balance`, `unused_sessions`, `entitlement_expiry` 15/3 days, `membership_renewal` | utility | stored value | G4 |
| `loyalty_milestone` (new): "50 points to a free haircut" | marketing | points threshold | G3 |
| `membership_upsell` (new): after the 3rd visit in 60 days, show savings | marketing | spend pattern | G4 |
| `lead_followup_*` (new) | utility in window / marketing after | lead sequence | G1 |
| `abandoned_booking` (new) | free-form in window | flow left mid-way | G1/G2 |
| `campaign`, `festival_wish` | marketing | agency campaign | G3/G4 |
| `card_link`, `price_list`, `review_link` | utility | staff "Send link" | — |
| Owner messages: `owner_daily_summary`, `owner_alert` (handover, hot lead, complaint, unanswered chat), `monthly_report` | utility, to the owner | — | G6 |

---

## 5. Shared inbox (Mode B fully; Mode A routed alerts)

- **Inbox tab in the staff app**, mobile-first:
  - conversation list with unread counts;
  - filters: unassigned, mine, bot-handled, needs reply, leads, complaints;
  - search.
- **Thread view:**
  - text, images, voice notes and documents;
  - interactive replies shown readably;
  - delivery/read ticks;
  - a **24-hour window timer**;
  - when the window is closed, the reply box becomes "send a template" with variables pre-filled.
- **Customer side panel** (from core), so staff can sell:
  - name, visits, spend, last service, favourite stylist;
  - points, prepaid balance, package sessions, membership and expiry;
  - upcoming booking;
  - badges (birthday this week, due for revisit, open complaint);
  - consent state.

  Actions from the panel: Book, Send card, Send price list, Create bill, Mark lead.
- **Saved replies, assignment, internal notes, labels.**
- **Bot ↔ human:**
  - "Take over" pauses the bot for that chat;
  - "Hand back to bot";
  - the pause ends automatically after the configured time.
- **Coexistence:** replies the owner sends from the WhatsApp Business app appear in the thread (marked "sent from phone") and also pause the bot. **The owner may never open our inbox, and everything must still work.**
- **Notifications:**
  - PWA push to on-duty staff for new chats and handovers;
  - a WhatsApp alert to the owner's personal number for hot leads, complaints and chats unanswered longer than the set time.
- **Response-time tracking:** first response, average response, unanswered count. These feed G1.

---

## 6. Chatbot (Mode B)

### 6.1 Engine
- **Flows are data, not code:** a versioned JSON definition per salon, starting from vertical templates. It covers:
  - nodes: message, buttons, list, ask (text/date/number), API action, condition, handover, end;
  - variables;
  - timeouts.
- **Publish / rollback / preview** like the site engine.
- **Simulator:** send a test message and see the path taken.
- Uses WhatsApp interactive messages: up to 3 reply buttons, list messages up to 10 rows, and WhatsApp Flows (forms) where useful, e.g. the bridal enquiry form.
- **The customer's WhatsApp number is their identity.** No login is needed in chat; the bot finds or creates the customer in core.
- **Session state** per conversation:
  - current flow and step;
  - answers so far;
  - expires after 30 minutes idle (abandoned-booking recovery picks it up, §6.4).
- **Global intents work at any step:** menu, talk to a human, STOP/START, book, my card, price list.
- **Never invent facts:** prices, hours, offers and availability always come live from core.

### 6.2 Main menu (first message / "hi")
Greeting with the salon name, then a list:
- Book appointment
- Services & prices
- Offers
- My card & points
- My appointments
- Location & hours
- Bridal / party enquiry
- Talk to us

### 6.3 Booking flow (the most important flow)
1. Service: category → service → variant/add-ons (from the menu).
2. Stylist: any, or a specific one.
3. Date: the next 7 days as a list; "later" asks for a date.
4. Slot: available times from the **same slot API the customer app uses**.
5. Summary with price (member price applied) and offer code.
6. Confirm.

Then:
- core creates the booking;
- confirmation is sent;
- reminders are scheduled.

Also:
- **Reschedule / cancel** from "My appointments" or the reminder buttons, within the salon's cancellation policy.
- **Waitlist:** when no slot suits, "notify me if an earlier slot opens". A cancellation triggers `waitlist_slot_open` to waitlisted customers in order; the first to confirm gets the slot.

### 6.4 Conversion helpers
- **Abandoned booking:** someone starts booking and stops.
  - Free-form nudge after 1 hour, while the window is still open: "Still want 4pm Saturday? Tap to confirm".
  - A last nudge before the window closes (~23h).
  - Then stop.
- **After hours:**
  - instant reply with self-service options (book, prices, hours);
  - "we'll reply at 10:00";
  - human requests are queued for opening time.
- **Ads and QR entry points:**
  - click-to-WhatsApp ads (Instagram/Facebook) send referral data → the lead's source is set to that ad or campaign;
  - QR/NFC and website "Chat on WhatsApp" links carry a pre-filled code (`wa.me/<number>?text=Hi%20(ref:glam-counter)`) → source attribution per placement, tied to core's smart links;
  - each entry point can open a specific flow (e.g. a bridal ad opens the bridal enquiry).

### 6.5 Information flows
- **Services & prices:** category list → service list with "from" prices → details → "Book this".
- **Offers:** active offers, each with a copy-code button and Book.
- **My card:** points and their value, prepaid balance, sessions left, membership expiry, last visits; buttons to Top up / Renew / Book.
- **Location & hours:** location message (map pin), today's hours, call button.
- **FAQ:** answered from the salon's FAQ content.

### 6.6 Lead capture inside chat
- An **unknown number** sending a message becomes a lead in core:
  - source from the ad referral, `ref:` code or "WhatsApp direct";
  - the bot asks for a name, then the service interest (list), then offers booking.
- **Bridal / party enquiry form:** event date, number of people, services wanted, budget band, trial needed.
  - Creates a **high-value lead**.
  - Alerts the owner immediately.
  - Books a call or trial.

### 6.7 Feedback and complaints
- After a visit, the customer rates the visit 1–5. The full routing is in §24:
  - **4–5** → Google review link (tracked), then a referral invite;
  - **1–3** → "What went wrong?" (free text). This opens a complaint in core and alerts **both the salon owner and the VectorScale team** (already built in core: the agency alert number).
- **Never** ask unhappy customers for a public review.

### 6.8 AI assistant (the "AI receptionist"): on by default, switchable per salon
- **LLM provider: Grok (xAI API)**, behind an `LLMProvider` adapter so the model or provider can change without code changes. A fake LLM is used in tests.
- **The AI replies to customers directly** for:
  - basic enquiries: services, prices, hours, location, offers, FAQ, my card/points, my appointments;
  - **bookings, reschedules and cancellations.**
- It understands free text and Hinglish ("kal shaam 5 baje haircut ho jayega?"), multi-turn context and corrections ("no, make it Sunday").
- **Tools, not knowledge.** The model never states a price, slot, balance or policy from memory. It calls tools that hit core:
  - `get_menu`, `get_offers`, `get_hours`;
  - `find_slots`, `create_booking`, `reschedule`, `cancel`;
  - `get_card`;
  - `create_lead`, `handover`.

  The reply is composed from tool results.
- **AI booking mode** (setting per salon):

  | Mode | Behaviour |
  |---|---|
  | `auto` | AI books directly within rules. |
  | `propose` | AI holds the slot for 15 minutes and posts it to the receptionist's inbox. The customer is told "We're confirming your slot". The receptionist confirms with **one tap** and the customer gets the confirmation. If nobody confirms within 15 minutes during opening hours: escalate to the owner, or auto-confirm (setting). |
  | `off` | AI collects the details and hands over to a human. |

- **Rules for `auto` mode** (editable). The AI only books:
  - standard services, never bridal or group;
  - customers without 2+ no-shows;
  - within the booking horizon.

  Anything else falls back to `propose`.
- **Always handed to a human (never answered by AI):**
  - complaints and angry tone;
  - refunds or money disputes;
  - discount bargaining;
  - skin, allergy or medical questions;
  - VIP-flagged customers (owner setting);
  - anything the AI is unsure about.
- **Guardrails:**
  - a per-salon monthly AI cost cap, falling back to buttons-only when reached;
  - phone numbers masked before text goes to the LLM, with only the needed context sent;
  - every AI reply logged with the tools it used;
  - an "AI" label on AI replies in the inbox;
  - the salon's privacy notice mentions AI processing.
- **Quality loop:** conversations handed over or rated badly are queued for review. Fixes become FAQ entries or flow changes, which Claude Code can apply through MCP.

### 6.9 Mode A "service replies"
Mode A has no full bot, but customers still reply to the shared number.

**Routing — which salon did they mean?**
1. If they replied to a specific message, that message's salon.
2. Otherwise the salon of their most recent outbound message in the last 30 days.
3. Otherwise ask with a list of salons they belong to.

**Supported replies:**
- reminder buttons (Confirm / Reschedule / Cancel; reschedule sends the booking link);
- rating buttons;
- My card (secure link);
- STOP/START;
- "Contact the salon", which shares the salon's phone and WhatsApp click-to-chat, and alerts the owner with the customer's message.

Anything else gets a polite auto-reply plus "Contact the salon".

---

## 7. WhatsApp catalogue (Mode B)

- **Sync** to the number's WhatsApp catalogue:
  - services (with "from" prices and photos);
  - retail products;
  - memberships, prepaid and packages.
- **Re-sync** automatically when the menu changes (core event).
- **In chat:** single- and multi-product messages ("Hair spa options", "Memberships").
- **Cart handling:** a customer "order" from the catalogue becomes a **booking request / purchase intent** (pay at salon for now), not a payment.
- If ChatSync has no catalogue API, fall back to list messages with prices and say so in the report.

---

## 8. Lead management

- A **lead** lives in core with:
  - name and phone;
  - source (with ad/placement detail);
  - interest and estimated value;
  - stage: new → contacted → qualified → booked → visited (won) / lost (reason);
  - assignee and next follow-up time;
  - score and notes;
  - conversation link.

  The engine creates and updates leads through core's API.
- **Speed to lead:** the auto-reply within seconds is the bot. A human-needed lead (bridal, big group) alerts the owner at once, with an SLA timer.
- **Follow-up sequences** (per salon, editable as data):

  | When | Message |
  |---|---|
  | +1h | free-form, if no reply and the window is open |
  | +22h | last free-form inside the window, with available slots |
  | +2 days | utility/marketing template with a Book button (needs consent) |
  | +7 days | final template with an offer |
  | +30 days | the lead is marked "lost (no response)" |

  Sequences **stop** on booking, reply (hand to bot/human), opt-out or a manual stop.
- **Lead scoring** (rules, editable):
  - service value;
  - source quality;
  - engagement (replied, clicked, started booking);
  - urgency (event date).

  High scores go to the owner's alerts.
- **Pipeline view** in the staff app and Control Centre: by stage, by source, ageing; bulk actions.
- **Source ROI:**
  - leads, bookings and revenue per source;
  - optional ad spend per source per month entered by the agency → cost per lead, cost per booking, return on ad spend.

  This tells the salon which ads and placements to keep paying for.
- **Lost-lead reactivation:** after N days, a seasonal or offer campaign to lost leads who consented.

---

## 9. Retention journeys and campaigns

### 9.1 Lifecycle journeys
Core decides **when** each journey is due. The engine decides **how**: free-form vs template, buttons, timing within the send window, frequency limits.

| Journey | Detail |
|---|---|
| Post-visit | Thank-you + rating → review or complaint → referral invite → rebook prompt |
| Rebook at checkout | "Book your next visit around {{date}}?" with a one-tap slot picker, sent right after the bill while the window may be open |
| Revisit | Reminder at the service interval → second nudge after +7 days (soft offer if the salon enabled one) → win-back at 60/90 days |
| No-show prevention | 24h and 2h reminders with buttons; unconfirmed bookings alert staff to call; cancellations free the slot and trigger the waitlist |
| Stored value | Purchase confirmation, low balance, unused sessions, expiry 15/3 days, renewal, each with action buttons |
| Loyalty milestones and membership upsell | §4.2 |
| Birthday / anniversary | Offer valid 7 days, with a unique code to track redemption |

### 9.2 Referral programme (core addition)
- A unique referral code and link per customer, shareable on WhatsApp in one tap.
- Rewards: **default ₹200 credit to both** referrer and friend. A platform default can be overridden per salon at any time (amount, credit or points, minimum bill).
- Paid when the friend completes their first paid visit.
- Anti-abuse: same phone or family members don't count; a monthly cap.
- Tracked in the growth report as "new customers from referrals".

### 9.3 Campaigns
- Builder:
  - segment (core segments: inactive, due for revisit, birthdays, top spenders, members expiring, unused sessions, tags, last service, favourite stylist);
  - template;
  - schedule;
  - estimated cost and reach before sending.
- **Owner approval** follows core's existing approval flow, and the AI agent can never bypass it.
- **Throttled sending** within limits and quiet hours, highest-value recipients first.

### 9.4 Proving uplift
- **Hold-out group (decided):**
  - **10%** of eligible customers for **marketing** journeys and campaigns (revisit, win-back, birthday, membership upsell, campaigns);
  - **never** for transactional or service messages (confirmations, reminders, bills, OTPs);
  - customers are re-drawn every quarter, so nobody is permanently left out;
  - small salons don't have enough customers for a reliable figure of their own, so the report shows that salon's uplift when the sample is large enough, otherwise the **network-wide uplift** for that journey applied to the salon's volume (labelled as an estimate);
  - salons can switch hold-outs off (then no uplift figure).
- **Incremental revenue** = visits/revenue of messaged customers − hold-out, in the attribution window. This is what the monthly report shows as revenue VectorScale caused, not just revenue that happened.
- **A/B tests** of template variants (wording, offer vs no offer, send time). Winners are chosen on bookings, not reads.

### 9.5 Frequency and fatigue rules
- Per-customer weekly and monthly marketing limits.
- At most 1 marketing message per day.
- Customers who ignored the last N marketing messages are rested for 30 days.
- Meta's per-user marketing refusals are recorded, not retried.
- **Opt-out rate alarm:** a campaign with opt-outs above the threshold is paused automatically and the agency alerted.

---

## 10. Measurement and reporting

- **Per-salon WhatsApp metrics** (API, owner dashboard, monthly report):
  - messages by category, delivered %, read %, replied %, link clicks;
  - bookings made in chat, revenue from them;
  - leads by source → booked → visited → revenue, time to first response;
  - bot: conversations, **containment rate** (resolved without a human), handovers, drop-off by step;
  - abandoned bookings recovered;
  - no-show rate trend;
  - referrals and reviews gained;
  - incremental revenue (hold-out), WhatsApp cost, ROI;
  - number health: quality rating, opt-outs.
- **Control Centre (agency):**
  - cross-salon table and alerts: quality drop, opt-out spike, unanswered chats, template rejected, failed sends, budget reached, bot errors;
  - network totals;
  - best-performing templates and journeys across salons, so a winner can be rolled out to everyone through bulk operations.
- Every send, click, booking and bill is linked so **attribution is exact**. Core's existing attribution window and smart-link tracking are reused.

---

## 11. Consent, privacy and compliance

- **Core's consent registry is the truth.**
  - Capture opt-in in chat with explicit wording ("Can we send you offers and reminders on WhatsApp? Yes / No"), at the counter, on the site and from ads (with the source).
  - Record the source and time.
  - Handle STOP / UNSUBSCRIBE / "band karo" and the template opt-out button → opt out in core within seconds.
  - START → opt back in.
  - Transactional and promotional consent are tracked separately if the salon wants.
- Nothing promotional to anyone without opt-in, **ever**, including from the AI agent.
- **DPDP:**
  - **retention (decided):**
    - message text kept **18 months**, long enough to cover yearly events (last Diwali, last birthday, wedding anniversaries) and two revisit cycles;
    - media (photos, voice notes) kept **6 months**;
    - consent records kept as long as the customer exists, plus 3 years (proof of opt-in);
    - aggregated metrics kept indefinitely;
  - export and delete a customer's chats on request;
  - data stored in India;
  - media stored privately with signed URLs;
  - staff see masked phones if core's masking switch is on.
- **Audit log:** every send, template change, flow publish, mode switch, takeover and AI reply, with who or what did it.

---

## 12. Cost control

- Every message records its **category and cost** (provider price table, kept current).
- Spend is shown per salon and per month.
- **Cheapest compliant route** chosen automatically (free-form in an open window > utility template > marketing).
- **Budget caps** with alerts.
- **"Worth sending" check for marketing:** skip customers whose expected value is below the message cost, e.g. people who never read.
- In **Mode A** VectorScale pays, so the plan price must cover the expected volume. The report shows VectorScale's cost per salon, which tells you whether a plan is profitable.

---

## 13. API and MCP (everything controllable by AI agents)

- **REST API** with OpenAPI, using the same conventions as core:
  - Bearer API keys and scoped permissions;
  - `?dry_run=true`;
  - `Idempotency-Key`;
  - approvals for risky actions (HTTP 202);
  - the error format.
- **MCP:** expose these tools from the **same MCP server** as core, so one agent sees both:
  - settings and mode: get/update settings, start a mode switch (approval);
  - number health and template status;
  - templates: list/create/update/submit/A-B variants, bulk submit (approval);
  - conversations: list/search/read thread, reply (free-form in window, or template), assign, label, note, take over / hand back;
  - **simulate an inbound message**, to test bots;
  - flows: get/update draft, validate, simulate, publish/rollback (approval for publish);
  - leads: list/pipeline, update stage/assignee/next follow-up, add note, start/stop a sequence;
  - journeys: enable/disable, edit timing and wording;
  - campaigns: preview audience and cost, create, A/B, hold-out, schedule, submit for approval, results;
  - metrics and reports;
  - waitlist and referral settings and results.
- **Agent guardrails:**
  - an agent can draft anything;
  - **mass/marketing sends, mode switches, flow publishes and template submissions need human approval**;
  - an agent replying to customers in the inbox is a per-salon switch (off by default), and those replies are labelled.
- **Outgoing webhooks** (signed, like core): `conversation.started`, `message.received`, `handover.requested`, `lead.created`, `lead.stage_changed`, `booking.created_via_whatsapp`, `campaign.finished`, `number.quality_changed`, `template.status_changed`.

---

## 14. Reliability and engineering

- **Send queue** with priorities (OTP > transactional > service replies > marketing).
- Per-number throughput limits (lower for coexistence numbers), retries with backoff on temporary errors, no retry on permanent ones, and a dead-letter list visible in the Control Centre.
- **Incoming webhooks** are:
  - verified (signature);
  - **de-duplicated** by provider message id;
  - processed in order per conversation;
  - acknowledged fast, with work done asynchronously.
- **Status callbacks** to core for every outbox message (sent / delivered / read / failed with reason). "Not on WhatsApp" marks the phone so it isn't retried.
- **Timezone:** IST and business-local dates. `ctx.now`-style injectable time so every journey and sequence is testable.
- **Fake provider / simulator** for tests and demos. Full end-to-end tests:
  - booking via chat;
  - lead sequence with time travel;
  - STOP;
  - echo pausing the bot;
  - Mode A routing;
  - template fallback;
  - hold-out maths;
  - budget cap;
  - quality-drop throttle.
- **Observability:**
  - health endpoint (provider reachable, queue depth, webhook lag) for the existing uptime monitoring;
  - error alerts through the existing alert webhook.
- **Load:** a festival campaign across all salons (e.g. 50,000 messages) is spread within limits and quiet hours, without delaying OTPs or reminders.

---

## 15. Build order (proposed)

1. **Foundation:**
   - provider adapter interface + fake provider + ChatSync adapter (from the docs);
   - webhooks in and out;
   - send queue;
   - outbox consumer with status callbacks;
   - per-message cost logging;
   - Mode A and B sending.
2. **Templates:** library, bulk submit, status sync, fallback chain.
3. **Inbox:** threads, window timer, takeover, coexistence echoes, customer side panel, notifications.
4. **Chatbot:** engine + simulator, main menu, booking/reschedule/cancel, card, offers, FAQ, after-hours, Mode A service replies.
5. **Leads:** capture from chat/ads/QR, sequences, scoring, pipeline, source ROI.
6. **Retention:** journeys with buttons, waitlist, referral programme (core), loyalty/membership nudges.
7. **Campaigns:** A/B, hold-outs, frequency/fatigue rules, budget caps.
8. **Catalogue sync**, then AI understanding.
9. **Metrics and reports** into the owner dashboard, monthly report and Control Centre.
10. **API and MCP** coverage audit, docs (`AGENTS.md`, README), full end-to-end test run.

**Dependency:** the bot's booking flow uses the **slot availability API and customer identity** being built in the customer-app UI session (`docs/UI_TEMPLATES_SPEC.md` §5). Merge that branch first or build on it, and don't duplicate it.

---

## 16. Owner decisions (revision 2)
| # | Topic | Decision |
|---|---|---|
| 1 | ChatSync access | Docs reviewed (§22). **API key pending:** the owner shares it once they have a laptop. The build starts with the fake provider and plugs ChatSync in when access arrives. |
| 2 | Mode A number | **Pending:** the number isn't taken yet. Everything is built and tested with the fake provider meanwhile. |
| 3 | Chatbot AI | **Grok (xAI API)** via the `LLMProvider` adapter (§6.8) |
| 4 | Referral reward | **₹200 to both**, changeable platform-wide and per salon |
| 5 | Hold-out | 10% on marketing only, quarterly re-draw, network-pooled estimate for small salons (§9.4) |
| 6 | Switch-offs | **Every layered feature can be switched off per salon** (journeys, campaigns, AI, referral, waitlist, catalogue, hold-out, after-hours replies…) |
| 7 | AI replying to customers | **Yes**, for basic enquiries and bookings, with booking mode `auto` / `propose` / `off` (§6.8) |
| 8 | Chat retention | 18 months text, 6 months media (§11) |
| 9 | Who operates the platform | **The owner's Claude Code** does the work an operations employee would do, through the API and MCP (§20) |
| 10 | Minimum order value | **Every discount needs a minimum bill.** The default is ₹500, and no offer takes more than 50% of a bill. Both can be changed per salon. Built in core (§23). |
| 11 | Review routing | 4–5★ → Google; 1–3★ → private complaint, alerting **the salon owner and the VectorScale team** (§24). The VectorScale alert is built in core. |
| 12 | Stylist links and leaderboard | **Switchable per salon**: `off`, `balanced` (no stylist promotion; "any stylist" spreads bookings evenly) or `promote` (§25) |
| 13 | Salon types | The bot adapts to the salon's type or types: menu, wording, questions, journeys and safety rules (§26) |


---

## 17. The customer lifecycle on WhatsApp, end to end

Each stage lists what the customer experiences, what the system does, what staff do and the cost profile. 💰 marks a paid template; **free** means a free-form reply inside an open service window or a customer-initiated chat.

### Stage 1: Stranger → first contact (acquisition)
- **Entry points** (each carries a source code, so every customer and lead has a known origin):
  - Instagram/Facebook click-to-WhatsApp ads (free window, ad id captured);
  - Instagram bio link;
  - the "Chat on WhatsApp" link on the Google Business Profile;
  - website and app;
  - shop-front QR ("Scan for today's prices & offers");
  - counter NFC/QR;
  - referral links;
  - stylist links (§19.2);
  - gift vouchers (§19.3);
  - bridal-party invites (§19.4).
- **The customer opens a pre-filled chat** ("Hi Glamour Studio (ref:ig-ad-diwali)") and sends it. Because they started the chat, **every reply for the next 24 hours is free**.
- **The bot or AI answers in seconds:**
  - greeting with the salon name;
  - recognises new vs returning customers (from the phone number);
  - new: asks for a name, then "What are you looking for?" (list), then answers prices and offers, then offers slots.
- **Lead created** in core with the source.
  - No booking within the window → the lead follow-up sequence (§8). Its first two steps are free (inside the window).
  - High-value interest (bridal, group, packages over ₹10k) → **instant alert to the owner** and a callback task for the receptionist.

### Stage 2: Booking and before the visit
- Booking via the AI or bot (§6.3, §6.8), the website/app, the counter or a phone call (receptionist).
- **Confirmation, sent as one message** (cost: one message, not three):
  - date, time and stylist;
  - address with a map link;
  - service prep notes;
  - "Add to calendar";
  - a **save-contact card** (vCard) on the first booking, so the salon is saved in the customer's phone. This builds trust, cuts block rates and brings the business name into their contacts.
- **Service prep messages** (per service, editable), e.g.:
  - hair colour: a **patch-test reminder 48h before** (safety and fewer complaints);
  - facial: no waxing 24h before;
  - bridal: the trial-to-wedding timeline.
- **Reminder:** one smart reminder (§21): 24h before, or 3h before for same-day or next-morning bookings, with **Confirm / Reschedule / Cancel / Running late** buttons. A button tap reopens a free window.
- **Unconfirmed 3h before** → the receptionist's call list (no extra paid message).
- **High-value or no-show-prone bookings** (bridal; 2+ past no-shows) → **advance payment by UPI link** (UPI deep link with the amount; the receptionist marks it received, no gateway needed) or a confirmation call.
- **Salon-side changes:**
  - stylist on leave → affected customers get "Sana is unavailable; keep the time with Ravi, or pick another slot?" with buttons;
  - unplanned closure → bulk reschedule message;
  - **salon running late** → "Running 20 minutes late, sorry!" to the next customers (cuts walk-outs).

### Stage 3: Visit and checkout
- **Arrival:** the receptionist marks the customer arrived (counter app). No message, to save cost.
- **Walk-in customers new to the system** are the biggest untapped asset. At billing the receptionist asks "Bill on WhatsApp?" → phone captured → **marketing opt-in asked with clear wording** (core consent). One question at the counter builds the salon's marketing list over months.
- **Digital bill** (utility), designed to **invite a tap**:
  - bill total and points earned;
  - balance left;
  - buttons: "Rate your visit" (1–5) and "Book next visit".

  Any tap opens a free window for everything that follows in Stage 4.

### Stage 4: After the visit (the 24 hours that decide repeat business)
Inside the window opened by the bill tap or rating, all **free**:
- **Rating 4–5:**
  1. Google review link;
  2. 2 hours later, a referral invite ("Gift a friend ₹200 off; you get ₹200 too");
  3. **"Your look" photo** if one was taken with consent (§19.6), ready to share on Instagram with the salon tag.
- **Rating 1–3:**
  - private "What went wrong?";
  - complaint opened, owner alerted;
  - recovery offer at the owner's discretion (free touch-up / credit);
  - 7 days later: "Did we make it right?"
- **Rebook prompt:** "Your next {{service}} is due around {{date}}: same time with {{stylist}}?" with one-tap booking.
- **Aftercare tips** for the service (colour care, post-facial care): useful, and it builds expertise.
- **Retail upsell:** if a product suits the service, it's offered; pick-up on the next visit.

### Stage 5: Between visits (retention)
- **Revisit reminder** at the service interval:
  - suggests the customer's **usual day, time and stylist** ("Saturday 11am with Sana, as usual?");
  - one tap books it.

  This is the single biggest driver of repeat orders.
- **Stored-value journeys:** low balance, unused sessions, expiry, renewal, each with an action button.
- **Loyalty milestones** and **membership upsell** for frequent visitors, showing their actual savings.
- **Retail replenishment:** a product bought 45 days ago → "Running low? We'll keep one ready for you".
- **Birthday and anniversary** with a code valid 7 days. Birthdays are collected gradually ("Tell us your birthday for a gift" after the 2nd visit).
- **Events:** wedding season, festivals (Karva Chauth, Diwali, Eid…), **targeted only at customers who match** (e.g. a festival look for women who did makeup or mehendi last year).

### Stage 6: Lapsing → win-back → dormant
- **Due + 7 days** with no booking → a gentle second nudge.
- **60 days** → personalised win-back (last service, favourite stylist, small offer if the salon allows).
- **90 days** → "We miss you: anything we could do better?" with reason buttons:
  - moved away;
  - price;
  - service;
  - found another salon;
  - just busy.

  The answers feed the owner's report.
- **Dormant** (no reads in the last 3 marketing messages, or 180 days inactive) → **stop paid marketing**. Only a yearly festival or birthday message, until the customer comes back or writes in. This saves cost and protects the number.

### Stage 7: Opt-out, return, deletion
- STOP → opt-out in seconds, with a confirmation that only transactional messages will continue.
- START → opt back in.
- A customer writing in again after months → recognised, history available, journeys resume.
- "Delete my data" → a request in the owner's queue, completed through core's export/delete.

### Special journeys
- **Bridal** (highest value):
  1. enquiry form;
  2. owner alert;
  3. trial booking with advance;
  4. countdown messages (trial, final fitting, D-day timeline);
  5. **bridal party capture**: "Booking for bridesmaids or family too?" → each becomes a lead (§19.4);
  6. post-wedding photo share;
  7. a 1st-anniversary offer.
- **Family on one phone** (common in India): one WhatsApp number can hold several profiles (mother, daughter). The bot asks "Booking for you or a family member?" and keeps separate histories, points and preferences under the shared phone. *Core change: allow several customer profiles per phone within a family.*
- **Group bookings** (kitty parties, office events): group size, preferred time, one lead → the owner proposes a package.

---

## 18. Every stakeholder's view (what each needs and gets)

| Stakeholder | Needs | Gets |
|---|---|---|
| **Customer** | Quick answers at any hour, booking in under a minute, no spam, privacy, feeling remembered | AI/bot replies in seconds, one-tap rebooking with their usual slot, reminders with buttons, the card and points in chat, a STOP that works, relevant offers only |
| **Receptionist** | One place for all chats; no double replies with the owner's phone; quick confirmations; clear to-do list | Inbox tab with assignment and a **"someone is replying" lock**; AI-proposed bookings confirmed in one tap; call list (unconfirmed, no-show risk, hot leads); saved replies; the customer panel for upselling at the counter |
| **Stylist** | Their day's schedule, their own regular clients | Morning schedule as an app notification (not WhatsApp, to save cost); a personal booking link; credit for bookings from their link (§19.2); rating feedback |
| **Salon owner** | Growth, control and peace of mind without learning software | A daily WhatsApp summary; instant alerts (hot leads, complaints, unanswered chats); **approvals by WhatsApp buttons** (§19.8); a weekly growth digest with one suggested action (§19.7); an AI owner-assistant on WhatsApp ("How much did we make this week?") (§19.9); switches to turn any feature off |
| **VectorScale admin (you) + Claude Code** | Run 100+ salons without hiring operations staff | An **operations queue** and MCP tools for everything (§20): onboarding, templates, settings, flows, campaigns, reports, health; network-wide insights; bulk roll-out of what works |
| **Meta / ChatSync** | Policy compliance, healthy numbers | Opt-in proof, opt-out honoured, frequency limits, quality monitoring, correct template categories |

---

## 19. Gaps found in the first draft, and new growth features

### 19.1 Gaps now covered
| Gap | Fix |
|---|---|
| Walk-in customers never captured | "Bill on WhatsApp?" with opt-in at the counter, plus a first-visit welcome with the save-contact card (§17 Stage 3) |
| Receptionist and owner replying to the same chat at once (coexistence) | "Someone is replying" lock and assignment; echoes from the phone shown live |
| One phone, several family members | Several profiles per phone; "for you or family?" in the bot (§17 Special journeys) |
| Salon-side disruptions | Stylist leave, closures and running-late messages (§17 Stage 2) |
| Customer running late / no-show-prone | "Running late" button; advance payment for risky bookings via UPI link |
| Service safety | Patch-test and prep reminders per service |
| Why customers leave | Win-back reason survey → owner report |
| Paid messages to people who never read | Dormant rule stops paid marketing (§17 Stage 6) |
| AI uncertainty | Hand-over rules and a review queue (§6.8) |
| Customer app login costs an OTP each time | **"Login with WhatsApp"** (§21) |
| Owner approvals slow down campaigns | Approve by WhatsApp button (§19.8) |
| Operations work needing staff | Operations queue + MCP + playbooks for Claude Code (§20) |
| Retail products forgotten | Replenishment reminders |

### 19.2 Stylist links and stylist-driven growth
- Each stylist gets a personal link and QR ("Book with Sana") to share on their own Instagram and WhatsApp status.
- Bookings and new customers from the link are credited to the stylist, with an optional bonus.
- **Stylist leaderboard** for the owner: new clients brought, rebook rate, ratings.

Stylists are the salon's best marketers; this pays them to market.

**The whole stylist feature can be switched off per salon, or run in "balanced" mode.** Some owners don't want demand to pile up on one stylist. See §25.

### 19.3 Gift vouchers on WhatsApp (acquisition)
- "Gift a facial to someone special": the customer picks an amount or service, pays by UPI link (or at the salon), and the friend receives a WhatsApp gift message from the salon with a redeem code.
- **Every gift brings a new customer.** Big at festivals (Raksha Bandhan, Diwali, Mother's Day, Valentine's).

*Core: gift cards (spec PM11) brought forward.*

### 19.4 Bridal party and group capture (acquisition)
- A bride brings 5–15 people (bridesmaids, mother, sisters). The bridal journey asks for their names and numbers with the bride's permission and sends **one** invite on the bride's behalf, with a group offer. Each person becomes a lead.

### 19.5 Fill empty slots (calendar yield)
- Each evening the system checks **tomorrow's empty slots**. If many are empty, it proposes a "last-minute openings" message to:
  - customers who are **due or overdue** for that service;
  - customers who **opted into last-minute deals**;
  - capped at a small number.

  An optional off-peak discount can be added.
- Proposed to the owner as one-tap approval, or automatic if the salon allows it.
- Only a few targeted messages, so cheap.

### 19.6 "Your look" photos (free marketing)
- With consent, the stylist snaps the finished look in the counter app. The customer receives it with a subtle salon frame and an "Share & tag us" button.
- The photo also goes to the salon's gallery (with consent).

User-generated content is the cheapest acquisition channel.

### 19.7 Growth suggestions ("next best action")
- Weekly, the system looks at the salon's data and proposes 1–3 concrete actions, with the expected impact and cost. Examples:
  - "18 customers due for colour this month, send revisit reminders (₹X cost, ~₹Y bookings expected)";
  - "Tuesday afternoons are 40% empty, try an off-peak offer";
  - "Bridal leads are waiting more than 2h for a reply, switch AI booking to propose".
- **Approve with one tap** on WhatsApp or in the app.
- Claude Code can also generate and queue these for all salons.

### 19.8 Approvals by WhatsApp
- Pending approvals (campaigns, refunds, large discounts, bulk changes) are sent to the right approver (salon owner or VectorScale admin) as a WhatsApp message with **Approve / Reject / View** buttons.
- The reply is verified: it comes from the approver's registered phone, has a one-time token, and expires.
- Approvals happen in minutes instead of days, so campaigns go out on time.

### 19.9 Owner AI assistant on WhatsApp
- The owner asks in plain language: "Aaj kitni sale hui?", "Who are my top 10 customers?", "Send Diwali offer to inactive customers".
- Answers come from core's dashboard APIs (read-only by default).
- Actions become approval requests.
- Uses the same Grok adapter.
- Conversations are owner-initiated, so they're free.

### 19.10 Memberships as subscriptions
- Monthly plans (e.g. "Unlimited blow-dry ₹1,499/month", "Glow club: 1 facial + 20% off"), sold and renewed via WhatsApp with UPI renewal links and auto-reminders.

Predictable revenue for the salon and the strongest repeat-visit driver.

### 19.11 Reviews beyond Google (later)
- Show recent 5★ WhatsApp ratings (with consent) on the salon website, as social proof that converts site visitors.

---

## 20. Claude Code as the operations employee

The owner runs the platform from Claude Code on a laptop, connected to production through the MCP server (`VS_API_URL` + an agency API key). Anything an operations employee would do must be possible this way.

### 20.1 Operations queue
- `GET /agencies/:aid/ops-queue` and the MCP tool `ops_queue`: **one prioritised to-do list** across all salons, each item with suggested fix tools. It includes:
  - templates rejected or paused;
  - number quality dropping;
  - opt-out spikes;
  - failed sends;
  - unanswered chats over the time limit;
  - leads untouched;
  - approvals waiting;
  - salons with no bills in 2 days;
  - closings not done;
  - budget caps near;
  - AI hand-overs to review;
  - onboarding steps pending;
  - growth suggestions ready.
- **Daily ops digest:** Claude Code runs `ops_queue` each morning (a scheduled job on the laptop, or the owner asks) and works through it.

### 20.2 Playbooks, exposed as MCP prompts and in AGENTS.md
| Playbook | Steps |
|---|---|
| `onboard_salon` | Create the business from a template, import customers, connect WhatsApp (Mode A or B), submit the template pack, clone bot flows and FAQ, set switches, publish the site, print QR/NFC, run the checklist |
| `change_client_settings` | Read current → dry run → apply → verify |
| `push_template_update` | Edit → preview across salons → bulk submit → track approval |
| `update_bot` | Edit flow or FAQ → simulate test conversations → publish → watch hand-overs |
| `monthly_review` | Generate reports for all salons → read → add notes → send |
| `plan_campaign_calendar` | Festivals for next month → draft campaigns per salon → submit for owner approval |
| `health_fix` | Diagnose each ops-queue item, then fix or escalate to the human |
| `offboard_salon` | Export data, disconnect the number, archive |

### 20.3 Approval policy (configurable)
- Default: **Claude Code acts directly with full audit and rollback** on:
  - settings;
  - switches;
  - FAQ and flow drafts;
  - template drafts and submissions;
  - lead updates;
  - reports;
  - site changes.
- **Human approval is still required** (approve in the app or by WhatsApp button, §19.8) for:
  - mass or marketing sends;
  - money (refunds, credit corrections);
  - mode switches;
  - publishing a bot flow to live customers;
  - deleting data;
  - anything affecting more than N salons at once.
- The admin can change this policy per action type in the Control Centre. Every agent action is in the audit log under the key's name.

### 20.4 Coverage rule
**Every screen action in the staff app and Control Centre has an API route and, where useful, an MCP tool.** The build ends with an automated coverage check (routes vs MCP tools vs UI actions) and a test conversation in which Claude-style tool calls run every playbook against the fake provider.

---

## 21. Keeping WhatsApp costs low (cost playbook)

Principles, in order:
1. **Let the customer start the conversation.** Every link we control (tap pages, QR, website, app, Instagram, Google profile, bills) opens WhatsApp with a pre-filled message, so the customer sends first and our replies are free.
2. **End paid messages with buttons that invite a tap.** A tap reopens the free window, and the follow-ups (review ask, referral invite, rebook prompt, aftercare) ride free inside it (§17 Stage 4).
3. **"Login with WhatsApp" instead of paid OTPs.**
   - The customer app's login button opens WhatsApp with "LOGIN 4821" pre-filled.
   - The customer sends it (free) and gets a one-tap login link back (free, inside the window).
   - Paid authentication-template OTPs are only the fallback.

   This also opens a window and confirms the number.
4. **Combine messages:** confirmation + address + prep + save-contact in one message; one daily summary to the owner, not many alerts.
5. **Send only what changes behaviour:**
   - one smart reminder instead of two;
   - no reminder for bookings made in the last 3 hours;
   - skip the reminder when the customer confirmed recently;
   - no marketing to dormant non-readers;
   - frequency caps.
6. **Category discipline:**
   - reminders, bills and balances stay **utility** with factual wording, and are free inside an open window;
   - marketing wording only in marketing templates, so Meta doesn't reclassify (and charge more for) utility templates.
7. **Free channels first:**
   - customers who installed the salon's app get **web push** first, with WhatsApp only if it isn't opened;
   - staff and stylists get app push, not WhatsApp.
8. **Target by value:** marketing goes to customers whose expected booking value is well above the message cost. Hold-outs prove which journeys pay; journeys that don't are switched off automatically and the owner told.
9. **Ads entry windows:** click-to-WhatsApp ad conversations get a longer free window. Lead sequences use it fully before any paid template.
10. **Budgets and visibility:**
    - per-message cost logged;
    - per-salon monthly cap with an 80% alert;
    - Mode A cost per salon in the agency report (plan profitability);
    - per-plan message allowances with overage pricing, if you want.

**Target:** most messages either free or utility; marketing spend tracked against the incremental revenue it brings (§9.4).

### Build-order additions (to §15)
- **Step 4:** AI receptionist (Grok adapter, tools, booking modes).
- **Step 4:** "Login with WhatsApp" (needs the customer-identity work from the UI session).
- **Step 5:** high-value lead alerts, bridal journey.
- **Step 6:**
  - family profiles per phone;
  - prep and aftercare messages;
  - salon-side disruption messages;
  - running late;
  - advance payment by UPI link;
  - replenishment reminders;
  - dormant rule.
- **Step 7:**
  - empty-slot filling;
  - growth suggestions;
  - approvals by WhatsApp;
  - stylist links;
  - gift vouchers;
  - bridal party capture;
  - "your look" photos;
  - subscription memberships.
- **Step 9:** owner AI assistant on WhatsApp.
- **Step 10:** operations queue, playbooks (MCP prompts), approval policy, coverage check.

---

## 22. ChatSync adapter (from ChatSync's API docs)

Source: https://developer.chatsyncs.com (Developer API and MCP docs), reviewed for revision 3. Before building, re-check anything marked "confirm" against a live account.

### 22.1 Basics the adapter must get right
- **Base URL:** `https://platform.chatsyncs.com/api/v1`.
- **Auth:** an API key, sent as `Authorization: Bearer <key>` (it can also go as an `apiToken` parameter, but that puts it in logs, so don't).
  - Always send `Accept: application/json`. Without it, a bad key returns an HTML login page instead of a JSON 401.
  - Keys can be limited to chosen endpoints and given an expiry. Use a key limited to what the engine needs. Store it encrypted and never log it.
- **Every number has a `phone_number_id`.** Almost every call needs it. Get it from *Get My Info* (`whatsapp_bots_details`).
  - One ChatSync account can hold many numbers: the Mode A shared number plus every Mode B salon number.
  - **Confirm** whether VectorScale runs one ChatSync account for all salons or one per salon. The adapter supports both: per number, store `{account, api_key_ref, phone_number_id}`.
- **Request format:** most calls take GET or POST form fields. *Create Template* takes JSON. *Upload Media* takes multipart.
- **Responses** have the shape `{status: "1"|"0", message}`, and failures usually still come back as **HTTP 200**. The adapter must read the body, not just the HTTP code. Known traps:
  - *Trigger Bot Flow* and *Catalog Sync* answer `status "1"` even for an unknown id ("Catalog not found"). Check the message text.
  - *Order status change* returns the boolean `false`, not the string `"0"`.
  - Outside the 24-hour window, a session send is refused with "Sending message outside 24 hour window is not allowed…". Map that to `window_closed`, so the engine falls back to a template.
- **Pagination:** `offset` is a **page number** starting at 1, not a skip count. `nextOffset` in the response says what to send next.
- **Phone format:** digits only, country code first, no `+` (`91XXXXXXXXXX`). *Create Subscriber* doesn't validate numbers, so validate before calling.
- **Confidential responses:** *Bot Template Get* returns `template_json`, which can contain the WhatsApp access token. The adapter must redact it before storing or logging anything.

### 22.2 What we need → what ChatSync offers

| Need (this spec) | ChatSync endpoint | Notes |
|---|---|---|
| Send a free-form reply inside the window | `POST /whatsapp/send` | Session message only |
| Send a template outside the window | `POST /whatsapp/send/template` | Use ChatSync's short template **`id`**, not Meta's long id. Variables go as `templateVariable-<name>-<n>`. A URL-button variable is numbered after the body variables. |
| Buttons (menus, confirmations, ratings) | `POST /whatsapp/send/interactive-buttons` | **1–3 buttons, titles ≤ 20 characters.** Optional image, video or document header. |
| List messages, WhatsApp Flows, product/carousel messages | **Not offered by the API** | See gap G3 |
| Images, PDFs (bills, reports, "your look" photos) | `POST /whatsapp/send/file`, `POST /whatsapp/upload/media` | A document needs `media_name`. Upload once and reuse the `media_id` for campaigns. |
| Create templates in bulk and track approval | `POST /whatsapp/template/create`, `GET /whatsapp/template/status`, `GET /whatsapp/get/template/list` | **No edit or delete**: a change means a new template name (`vs_booking_confirm_v2`). Status is fetched live from WhatsApp and includes the quality rating and the rejection reason. |
| Incoming messages | **No webhook documented.** Possible routes: `GET /whatsapp/subscriber/list?orderBy=1` (most recent first) plus `GET /whatsapp/get/conversation` | See gap G1 |
| Delivery and read receipts | `GET /whatsapp/get/message-status?wa_message_id=` (polling) | See gap G2 |
| Stop ChatSync's own bot and AI from replying | `POST /whatsapp/subscriber/chat/automation-status` (`bot_status`, `ai_agent_status` per contact) | See gap G5 |
| Contacts, labels, notes, custom fields | Subscriber create/get/update/delete, labels, custom fields, notes | Our database stays the source of truth. Mirror labels only if the owner also uses ChatSync's inbox. |
| Assign a chat, resolve, block | Assign to team member; mark conversation `resolved`/`reopen`/`archived`/`blocked` | `action` is case-sensitive |
| Catalogue | Catalog list, catalog sync, order list, order status change | Sync pulls from the catalogue's connected source, so we publish a product feed (G7) |
| Connect a number | `POST /whatsapp/account/connect` (WABA id + **permanent** system-user token) | **Confirm** whether coexistence numbers (the salon keeps the WhatsApp Business app) can be connected by API, or only through ChatSync's embedded sign-up in the dashboard |
| Usage and plan limits | `GET /user/get-my-info` | Subscriber and message-credit usage. Feeds the health check (G6). |
| ChatSync's own team logins | Team member list, roles, direct login URL | Not needed: salons use our inbox |

### 22.3 Gaps and how the engine handles them
- **G1. Inbound messages (the critical gap).** The API docs describe no webhook for incoming messages, statuses or coexistence echoes. *Get Conversation* returns, for each message the contact sent, "the whole WhatsApp webhook" as a JSON string, so ChatSync receives the webhooks but doesn't document forwarding them.
  - **Ask ChatSync first** (§22.4) for a webhook forward, or confirm that their "Outbound Actions" (bot flows that call an external URL) can forward **every** incoming message.
  - **Fallback, built into the adapter regardless:** a poller per number.
    - It calls *Subscriber List* with `orderBy=1` every **5 seconds** during business hours and every **60 seconds** otherwise.
    - For each contact whose latest activity changed, it reads page 1 of *Get Conversation*.
    - It de-duplicates by `wamid` and turns rows into our events. `sender=user` is an inbound message; `bot` covers API, team or flow sends; `system` is a note.
    - It runs as a locked job (one instance at a time) and stores a cursor per number.
  - **Cost:** API calls only, no WhatsApp charges. **Latency:** a few seconds. The bot shows "typing…"-style quick acknowledgements where it can.
  - **Confirm with a live number:**
    - how messages the owner sends from the phone app (coexistence echoes) appear: sender value, and whether they appear at all;
    - whether *Subscriber List* rows carry a last-message time.
- **G2. Delivery and read status.** No status webhook, so poll *Get Delivery Message Status* with backoff:
  - transactional messages at 1 min, 10 min, 1 h and 24 h;
  - campaign messages once at 24 h (needed for the "stop paying for people who never read" rule).

  Statuses go back to core through the existing `POST /whatsapp/messages/{id}/status`.
- **G3. Only up to 3 reply buttons.** No list messages, Flows or product messages through the API. So:
  - every menu has **at most 3 buttons**, and the third is often "More" or "Talk to us";
  - longer choices go as numbered text ("Reply 1–6"), and the AI also understands free text;
  - complex picks open the **customer app** with a link: service and slot picker, card, offers, gallery. This also keeps chats short.
- **G4. Templates.**
  - Templates with an **image/video/document header, and carousels, cannot be sent by API.** All our templates use a text header or none. An image follows as a session message once the customer replies.
  - A missing variable is delivered as "-". The adapter refuses to send unless every variable is filled.
  - A URL-button variable can't contain spaces.
  - Templates are named with a version suffix, because there is no edit.
- **G5. Two bots on one number.** ChatSync's own keyword flows or AI agent could answer alongside ours.
  - During onboarding, switch off ChatSync's default replies, keyword flows and AI agent for the number.
  - As a safety net, the adapter pauses `bot_status` and `ai_agent_status` for each new contact.
  - Health check (§3): if a non-API "bot" reply appears that we didn't send, raise an alert.
- **G6. Subscriber limits.** Every contact counts towards the ChatSync plan's subscriber limit.
  - The Mode A shared number collects contacts from **all** Mode A salons.
  - Create contacts lazily (on first send or first message), never by bulk import.
  - Monitor usage with *Get My Info* and alert at 80%.
  - Choose the ChatSync plan by expected contacts.
- **G7. Catalogue.** ChatSync syncs from the catalogue's connected source (Meta Commerce Manager).
  - The engine publishes a **product feed URL** per salon (services and retail, with prices and images) from core's menu.
  - It calls *Catalog Sync* after menu changes.
  - Catalogue orders are polled and become booking requests or orders.
- **G8. Rate limits aren't documented.** The adapter keeps a per-number send budget (default 10 messages/second, lower for coexistence numbers), backs off on errors, and spreads campaigns over time. **Ask ChatSync.**
- **G9. ChatSync MCP.** ChatSync has its own MCP server (`mcp.chatsyncs.com`).
  - Claude Code may use it **read-only** for diagnosis: template status, plan usage, conversation lookups.
  - **All writes go through our API**, so that consent, caps, audit and approvals always apply.

### 22.4 Questions to send to ChatSync
1. Can incoming messages, status updates (sent/delivered/read/failed), template status changes and number quality changes be forwarded to **our webhook URL**? In what format, and with what signature?
2. With coexistence, how do messages the owner sends from the WhatsApp Business app appear in the API (echoes)?
3. Can coexistence numbers be connected by API, or only by embedded sign-up in the dashboard? Can VectorScale onboard numbers as a partner (one account, many client numbers, per-client billing)?
4. API rate limits per key and per number.
5. Are **list messages**, CTA URL buttons in session messages, WhatsApp Flows and catalogue/product messages available by API, or planned?
6. Is there an account-level switch to turn off ChatSync's bot and AI replies for a number (instead of per contact)?
7. Subscriber-limit and message-credit pricing for ~50 salons on one shared number (Mode A) and for many Mode B numbers.
8. Can sending templates with media headers be added to the API?
9. Data location (is data stored in India?) and the data processing agreement, needed for DPDP.

### 22.5 Adapter build notes
- `ChatSyncProvider implements WhatsAppProvider` with: send text, buttons, template, file; upload media; template create, status and list; automation pause; contact upsert; conversation read; message status; catalogue sync and orders; account info.
- An **inbound source** interface with two implementations: `webhook` (if ChatSync provides one) and `poller` (G1). The rest of the engine sees the same normalised events either way.
- All calls are idempotent on our side. Sends carry our message id, and a retry first checks whether a `wa_message_id` was already stored.
- **Tests:**
  - recorded ChatSync responses (fixtures) for every endpoint, including the HTTP-200 failures listed in §22.1;
  - the fake provider runs everything else.

---

## 23. Discounts always need a minimum order value

Rule: **nobody walks out with a free service because of a code or credit.**

**Built in core now** (commit with this revision):

| Setting (per salon; platform default) | Default | What it does |
|---|---|---|
| `offers.min_order_paise` | ₹500 | No offer code applies to a bill below this. An offer's own `min_bill_paise` wins if it is higher. |
| `offers.max_percent_of_bill` | 50% | An offer never takes more than this share of the bill it applies to, even a "100%" or "₹1,000 off" code |

- The counter preview explains why: "Offer FIRST20 needs a bill of at least ₹500", "…is limited to 50% of this bill".
- Manual discounts by staff were already limited: above 20% or ₹1,000 needs the owner's approval.

**The WhatsApp engine applies the same rule to everything discount-like it creates:**
- campaign codes, welcome and first-visit codes, birthday and anniversary codes, win-back codes, empty-slot (off-peak) offers, abandoned-booking nudges;
- **referral credit** (§9.2): the ₹200 to the friend and to the referrer is usable only on a bill at or above the minimum. The default minimum for referral credit is ₹800, settable;
- **free add-ons** ("free head massage"): only attached to a paid qualifying service;
- **promotional gift vouchers** (given free) have a minimum. **Paid** gift vouchers don't, because the buyer already paid.

**The customer always sees the minimum.** Every template, bot reply and customer-app offer card states it, e.g. "₹300 off on bills of ₹1,500 or more". The AI is told the rule and never promises an offer below the minimum.

**Abuse rules:**
- One code per bill.
- Personal codes (birthday, referral, win-back) work only for the phone they were sent to.
- One welcome code per phone number.
- A referral friend must be a phone the salon has never seen.
- Codes have an expiry and maximum uses.
- Combining with member prices is only allowed if the salon allows it (exists in core).
- Refunding a bill that used a code gives back the paid amount only. The code or credit is reversed, never paid out in cash.

**Core additions for the build:**
- `loyalty.max_redeem_percent`: points can pay at most this share of a bill (default 50%, so loyalty is never a free service either).
- A per-code report: discount given vs revenue from those bills.

---

## 24. Review routing: happy → Google, unhappy → the salon and VectorScale

**Flow after each visit:**
1. Send a message after the visit. If the customer messaged within 24 hours it's a free session message; otherwise a utility template.
2. It asks "How was your visit today?" with **3 buttons**: `Loved it` · `It was OK` · `Not happy` (ChatSync allows 3). It also has a link to the 1–5 star page that already exists in core (`/f/:token`).
3. **`Loved it`** (or 4–5★):
   - "Thank you! It would mean a lot if you shared it on Google", with the salon's tracked Google review link;
   - the next day, if they haven't tapped it, **one** gentle reminder at most;
   - then the referral invite (§9.2).
4. **`It was OK`:** "What could we do better?" (free text). This is saved as feedback with rating 3.
5. **`Not happy`** (or 1–3★): "We're sorry. What went wrong?" (free text).
6. **Every 1–3 rating opens a complaint in core and alerts both** the salon owner **and the VectorScale team** on the agency alert number. **Built in core now:**
   - `PATCH /agencies/{aid}/settings {alert_phone}`, also MCP `update_agency_settings`;
   - the switch `reviews.alert_agency_on_low_rating` (on by default).
7. The bot tells the customer: "The owner will personally look into this today".
8. **Follow-up timeline:**
   - unresolved after **24 h** → an item in VectorScale's operations queue (§20.1) for a call to the salon;
   - after resolution, the customer gets the resolution message (exists in core), then one question: "Are you happy with how we handled it?"

**Settings:**
- the rating that counts as happy (default 4);
- the reminder on or off;
- the delay after the bill (exists: `reviews.post_visit_delay_minutes`);
- who gets alerts.

> **Policy warning for the owner (decision needed).** Google's review policy forbids "selectively soliciting positive reviews" (so-called *review gating*). Showing the Google link **only** to happy customers breaks that rule. The risk is that Google removes reviews or flags the listing.
>
> The engine therefore has a setting `reviews.routing`:
> - **`soft` (recommended default):** unhappy customers are routed to the private complaint first, as asked, and the owner and VectorScale are alerted. After that, a small "You can also review us on Google" line is still shown. Happy customers get the prominent Google request. This keeps almost all the benefit and stays within policy.
> - **`strict`:** the Google link is shown only to 4–5★. This is exactly what was asked, at the owner's own risk.
>
> Please choose. Until then, the build uses `soft`.

---

## 25. Stylist feature switch and even distribution

**`stylists.mode`, per salon:**

| Mode | Stylist links and QR (§19.2) | Leaderboard | Customer can pick a stylist | Bot behaviour |
|---|---|---|---|---|
| `off` | No | No | No | Never asks about a stylist. Reception assigns. |
| `balanced` (**default**) | No | Owner only, as a "load" view (not a ranking) | Only if they ask, or returning customers who had one before (setting `respect_customer_preference`, default on) | Offers "Any available stylist" first. Assignment spreads work evenly. |
| `promote` | Yes | Yes (owner; optionally shown to staff) | Yes, with names and photos | Offers stylist choice. Bookings from stylist links are credited, with an optional bonus. |

**Even distribution** (used by `balanced`, and by "any stylist" in every mode):
1. Among stylists who do the service and are free at that time, pick the one with the **fewest booked minutes that day**.
2. If tied, the one with the fewest booked minutes this week.
3. Then round-robin.

Walk-ins at the counter get the same suggestion.

**Separate sub-switches:**
- show stylist names and photos on the site and app;
- stylist bonus for link bookings;
- leaderboard visible to staff.

**Reporting:** the owner report shows each stylist's share of bookings, so the owner can see whether work is balanced.

**Dependency:** the customer app's stylist picker (UI session, `docs/UI_TEMPLATES_SPEC.md`) must obey the same setting. Add the setting to core so both read it.

---

## 26. Salon types: the bot adapts to the kind of salon

**Core addition:** `profile.salon_types` (multi-select) plus `profile.audience` (`women` / `men` / `all`) and `profile.home_service` (yes/no). The `vertical` stays `salon`. Each type brings a **type pack**:
- default menu with categories, services, durations and revisit intervals;
- the bot's intents and FAQs;
- the questions the bot asks;
- journeys and template wording;
- safety and prep rules;
- upsell pairs;
- a seasonal calendar.

Packs are data (JSON), so new types need no code. A salon with several types gets the union, and the bot first asks "What are you looking for today?".

| Type | What the bot does differently |
|---|---|
| **Unisex** | Asks "For whom: you, him, her or a child?" before showing services; menus and prices per gender; family bookings in one chat; neutral wording |
| **Women's salon** | FAQs: women-only staff and space, privacy, waxing/threading; pre-event packages (party, festival, haldi/mehendi); stronger privacy for photos |
| **Men's salon / barber** | Fast: `Book now` · `Wait time` · `Prices`; live queue and wait estimate for walk-ins; short menu; beard; 3–4 week revisit; few, short messages; casual tone |
| **Bridal and makeup studio** | **Enquiry-first, not booking-first:** event date(s), venue and city, number of people, looks (engagement, haldi, wedding, reception), trial wanted, budget band, portfolio (gallery link). Then a quote → advance (deposit %) → trial date → the day's schedule (on-location, travel fee). Countdown messages at T-60/30/7/1 days; bridal party capture (§19.4); high-value lead alert; **booking mode forced to `propose`**; early human hand-over. |
| **Nail studio** | Customer sends a reference photo, which is attached to the booking for the artist; duration by design complexity; gel/acrylic/extension; removal; refill reminder at 2–3 weeks; artist choice often matters (suggest `promote` mode) |
| **Skin / aesthetic clinic** | Consultation first; a short safety questionnaire (pregnancy, medication, allergies, recent procedures); **the AI gives no medical advice** and hands over; session plans with intervals (e.g. laser every 4–6 weeks); consent forms; before/after photos only with explicit consent; health details treated as sensitive data; no outcome claims in marketing |
| **Spa / massage** | Therapist gender preference; couples bookings; duration-based menu; aftercare; gift vouchers prominent; **strictly professional**: inappropriate requests get one firm reply, then the chat is flagged and blocked |
| **Hair and colour studio** | Colour consultation; **patch test 48 h before** colour (booking blocked until done for first-time colour); colour formula history per customer; toner/root-touch-up reminders at 6–8 weeks; keratin/smoothening aftercare ("no wash for 72 h") |
| **Lash and brow** | Patch test; infill reminders at 2–3 weeks; aftercare |
| **Kids** | Talks to the guardian; no marketing addressed to minors; guardian's consent |
| **Home service** | Address and landmark; service-area check and travel fee; arrival time windows; the stylist's arrival message; safety notes |

**Everywhere:**
- **Main menu buttons** (max 3) come from the type:
  - barber: `Book now` · `Wait time` · `Prices`;
  - bridal: `Bridal enquiry` · `See our work` · `Talk to us`;
  - clinic: `Book consultation` · `Treatments` · `Talk to us`;
  - default: `Book` · `Offers` · `More`.
- **Prices:** "starting from" services (by hair length or design) are quoted as a range, with "final price after a quick look". The AI never invents a price.
- **Language:** English, Hindi and Hinglish (later regional), detected from the customer's message.
  - In Hindi, use gender-neutral forms unless the customer's gender is known ("aap kab aana chahenge").
  - The tone preset (§2) applies on top.
- **AI prompt:** built from the type pack, the salon's real menu, staff, hours, offers (with minimums) and FAQs. Guardrails per type (e.g. no medical advice for clinics).
- **Seasonal calendar per type and city:** wedding season, Karva Chauth, Teej, Eid, Diwali, Onam, Durga Puja, Valentine's, exam-end and so on. It feeds growth suggestions (§19.7).
- **Testing:** for each type, golden conversations in the simulator (enquiry, booking, price question, complaint, off-topic) that must pass before release.

---

## 27. Further gaps found in revision 3

| Gap | Fix |
|---|---|
| Review gating breaks Google policy | `reviews.routing` soft/strict, owner decides (§24) |
| ChatSync allows only 3 buttons | Numbered menus, free-text AI, customer-app links (§22 G3) |
| Inbound latency if polling | Webhook asked from ChatSync; 5-second poller meanwhile (§22 G1) |
| **STOP on the Mode A shared number**: which salon does it apply to? | The bot asks "Stop messages from Glamour Studio only, or from all salons on this number?". Consent is stored per salon. A plain "STOP" with no reply in 24 h stops all. |
| The owner's **personal chats** on a coexistence number would show in the inbox and reach the AI | Onboarding warning. The owner marks contacts as **private**; private chats are hidden from staff, never answered by the AI and excluded from marketing. |
| Owner replies from the phone while the AI is mid-conversation | Echo pauses the bot (exists); if echoes aren't visible through ChatSync, a "pause bot" quick-action in the owner app |
| Voice notes from customers | Transcribe (speech-to-text adapter), then handle as text; if transcription is off: "Please type or call us" |
| Reference photos from customers | Attached to the booking and shown to the stylist |
| Spam or fake bookings | Max 2 pending bookings per phone; bookings confirmed by button; rate limit per phone; block (ChatSync `blocked`) |
| Harassment or inappropriate messages | One professional reply, then hand-over and block; logged |
| No-shows on high-value bookings | Advance via UPI link for bridal and large bookings; a customer with 2+ no-shows must pay an advance |
| AI cost runaway | Monthly Grok token cap per salon; FAQ answers cached; small model for intent, large only when needed |
| Multi-branch salons on one number | Bot asks the branch (or detects it from the tap link); menus, hours and staff per branch |
| A salon leaves VectorScale | Customer data export to the owner; Mode A messaging stops with a short notice; a Mode B number stays the salon's |
| Staff leave with customer data | Receptionists see masked numbers (exists: `privacy.mask_phone_for_reception`); inbox access ends with the account |
| Elderly or less tech-savvy customers | Plain text fallback; a `Call us` option always available |
| Health and minors' data | Clinic and kids types: sensitive-data handling, no marketing to minors (§26) |
| Free services through stacked rewards | Minimum order and maximum share for offers (built), cap on points (§23) |

---

## 28. Onboarding a salon: what to collect

Collect this once, through a **salon intake form** (a mobile-friendly link the owner fills in, which saves straight into core). Then a VectorScale person, or Claude Code, checks it with `onboarding` / `agency_health` and finishes the setup. ★ = needed for go-live; the rest can follow.

**A. Business**
- ★ Brand name (as customers know it) and legal name; ★ salon type(s) and audience (§26); home service yes/no
- ★ Address, Google Maps link, city; branches if more than one
- ★ Salon phone, ★ owner name and **owner WhatsApp number** (alerts, approvals, owner assistant), email
- ★ Opening hours per day, weekly off, last appointment time, holidays
- GSTIN (if registered) and whether menu prices include GST; PAN or business document for VectorScale's invoices

**B. Services and prices**
- ★ Full menu: categories, services, prices (with variants: hair length, gender, design), **durations**
- Add-ons; packages, memberships and prepaid cards they sell (price, validity, what's included)
- Revisit interval per service (or accept the type-pack defaults)
- Patch-test, prep and aftercare notes per service
- Retail products with prices and GST rates

**C. Team**
- ★ Each stylist: name, services they do, working days and shifts; gender (for preference requests)
- Photo (optional); commission % (if commission is used)
- ★ Logins: names and mobile numbers of the manager and receptionists
- ★ **Stylist mode:** off, balanced or promote (§25)

**D. Offers and policies**
- Current offers, **each with its minimum bill** (§23); the salon-wide minimum (default ₹500) and maximum offer share (default 50%)
- Loyalty: points (earn %) or stamps (every N visits → reward); referral reward (default ₹200; minimum bill for using it)
- Cancellation, late-arrival and no-show policy; advance/deposit rules (bridal, large bookings); refund policy
- Maximum discount reception may give without approval (default 20% / ₹1,000)
- ★ Payment modes; **UPI ID** and QR

**E. Customers**
- Existing customer list (Excel or CSV): name, phone, birthday/anniversary, last visit, notes
- Open prepaid balances, unused package sessions and memberships to carry over
- How past customers agreed to receive WhatsApp messages (consent), or agreement to send a consent request first

**F. WhatsApp**
- ★ **Mode A** (VectorScale's shared number) or **Mode B** (the salon's own number).
- For Mode B:
  - ★ the number is on the **WhatsApp Business app** (not personal WhatsApp), and the phone is available for the coexistence QR scan;
  - ★ Meta Business account access, or permission for VectorScale to create one;
  - business verification document: GST certificate, Udyam, or shop and establishment licence (plus a utility bill if asked);
  - WhatsApp profile: display name (must match the brand), logo, description, address, website, category, email;
  - does the owner use this number for personal chats? If yes, mark private contacts (§27).
- ★ Who replies to chats (staff for the inbox) and when; hand-over alert numbers.
- ★ **AI receptionist** on or off, and **booking mode** (`auto` / `propose` / `off`).
- ★ Languages (English, Hindi, Hinglish, regional) and tone (warm, premium, youthful).
- FAQs: parking, AC, women-only staff, card payment, kids, product brands used, home service area.
- Monthly WhatsApp marketing budget (Mode B), or plan allowance (Mode A).
- Which journeys and campaigns to switch off, if any (all layered features can be switched off, §2).

**G. Reviews, brand and website**
- ★ **Google Business Profile** link and review link; current rating
- ★ Review routing choice: soft (recommended) or strict (§24)
- Instagram and Facebook handles
- Logo (SVG or high-resolution PNG), brand colours, an optional Lottie animated logo for the app's loading screen
- Photos: salon interior, team, their work (with clients' consent)
- Custom website domain (optional) and someone who can add DNS records
- Festivals and seasons that matter to them; their typical customer

**H. Agreements**
- ★ VectorScale plan and contract
- ★ Data processing terms (DPDP); the consent wording shown to customers
- Who approves campaigns, refunds and price changes (approval policy, §20.3)

**I. Physical setup**
- NFC/QR placements (counter, mirror stations, reception, cards for customers)
- Counter device (phone or tablet) and internet

**Build addition:** the salon intake form and an onboarding progress view.
- Core already has an onboarding checklist per business; extend it with the WhatsApp items above.
- Add MCP prompts: `onboard_salon` (walk through A–I and fill core) and `onboarding_gaps` (list what's missing across all salons).

### Build-order additions (revision 3)
- **Step 1:** ChatSync adapter per §22, including the inbound poller and status poller; ChatSync response fixtures.
- **Step 2:** versioned template names; text-header-only templates; variable completeness check.
- **Step 4:**
  - type packs and the type-aware menu and AI prompt (§26);
  - 3-button menus;
  - voice-note transcription;
  - private contacts.
- **Step 6:**
  - review routing with soft/strict (§24);
  - minimum order on all engine-created codes and credits;
  - points cap (§23).
- **Step 7:** stylist modes and even distribution (§25), shared with the customer app.
- **Step 10:** salon intake form, onboarding progress, `onboard_salon` / `onboarding_gaps` prompts.
