# VectorScale WhatsApp Engine: requirements

Status: **draft for review by the VectorScale owner**. When it's agreed, a dedicated session builds it.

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
- **Open item:** ChatSync's API docs could not be read here (this session's network blocks their sites). The build session must start from the docs the owner provides. It must confirm:
  - authentication;
  - one API key per client number, or a partner/multi-account API;
  - template API;
  - catalogue API;
  - webhook format and signatures, including **coexistence echoes** (messages the owner sends from the phone app);
  - rate limits.

  Any gap (e.g. no catalogue API) is reported to the owner with a workaround.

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
- After a visit, a rating with 1–5 buttons:
  - **4–5** → Google review link (tracked), then a referral invite;
  - **1–3** → "What went wrong?" (free text), which opens a complaint in core and alerts the owner. **Never** ask unhappy customers for a public review.

### 6.8 AI understanding (switchable per salon; recommended on)
- Uses Claude to understand free text and Hinglish ("kal shaam 5 baje haircut ho jayega?") and map it to intents and fields (service, date, time).
- Also answers general questions **grounded only in that salon's data**: menu, hours, FAQ, offers.
- **Guardrails:**
  - never invent prices or availability: always call core;
  - low confidence → buttons or human handover;
  - no medical or beauty claims beyond salon content;
  - a per-salon monthly AI cost cap;
  - every AI reply logged.
- When the switch is off, the bot uses keywords and buttons only.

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
- Rewards are configured per salon (e.g. ₹200 credit to both, or points).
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
- **Hold-out group:** each campaign and journey keeps a small random hold-out (default 10%) that isn't messaged.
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
  - chat retention period per salon (default 12 months);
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

## 16. Decisions needed from the owner
1. **ChatSync API docs/access** (URL or exported docs; sandbox number). Is there one API key per client number, or a partner API across clients?
2. **Mode A number:** which number and display name; is it also connected through ChatSync?
3. **AI understanding (Claude) in the bot:** on by default, with a per-salon monthly cost cap?
4. **Referral reward default** (e.g. ₹200 to both), set per salon.
5. **Hold-out size** (default 10%) and whether salons may switch it off.
6. **Should the AI agent ever reply to customers directly** (default off; drafts only)?
7. **Chat retention period** (default 12 months).
