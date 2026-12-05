# WhatsApp engine: build status

Branch `whatsapp-engine` (built on `ccr-8e08834e-qyo7ux` with `rose-template` merged in). Requirements: `docs/WHATSAPP_SPEC.md` rev 3.

## Built and tested, step by step

### Step 1: foundation
- **Schema `wa`** (row-level secured like core): numbers, conversations, messages (the send queue), inbound log, shared-number routing, Meta price table, template library and per-number submissions.
- **Provider adapters** behind one interface (`packages/core/src/wa/providers/`): fake (simulator), ChatSync (spec §22), Meta Cloud API (direct). See "No vendor lock-in" below.
- **ChatSync adapter**: Bearer + `Accept: application/json`, form posts (JSON for template create, multipart for media), HTTP-200 `status:"0"` failures, status-`"1"` "not found", boolean `false` on order status, HTML login redirect, page-number pagination, 3-button / 20-character limits, `#!var!#` placeholders, `template_json` dropped (can hold the WhatsApp token), recovery poller over Subscriber List + Get Conversation. Recorded-response tests in `packages/core/test/wa1_foundation.test.ts` (fixtures in `test/fixtures/chatsync.ts`).
- **Send queue**: priorities OTP > transactional > service replies > marketing; per-number throughput (lower for coexistence); retries with backoff 1/5/30/120/360 min, then dead letter; permanent errors never retried (not-on-WhatsApp marks the phone; Meta's marketing refusal recorded).
- **Cheapest route**: free-form inside the 24-hour window (72 h for click-to-WhatsApp ads), else the approved template; a template is never sent with an empty variable.
- **Outbox consumer**: pulls core's message requests, picks the route, reports sent/delivered/read/failed back to core.
- **Cost logging** per message from `wa.price_table` (editable).
- **Mode A / B**: from core's `messaging.whatsapp_mode`; Mode A text names the salon and uses the `_a` template variants on the shared number.
- **Inbound**: signed webhook (raw body), de-duplicated by provider id, processed in order; statuses to core; coexistence echoes shown and pause the bot (never trigger it); STOP / START / "band karo"; Mode A routing (reply context → recent outbound → ask with a numbered list); ChatSync's own bot paused for new contacts.
- **Quality protection**: yellow halves marketing throughput, red stops marketing, both alert the agency; warm-up ramp for new numbers.
- **Per-salon switches** for every layered feature (flags `whatsapp.*`, `journeys.*`, `stylists.*`, `referral.*`).

### Step 2: templates
- Template library derived from core message types plus engine extras; variant A (names the salon, Mode A) and B; versioned names `vs_<key>_v<n>` (the old version keeps sending until the new one is approved).
- Salon overrides (Mode B only), A/B labels, per-number submissions, status sync job, bulk submit across salons (dry run; approval policy for agents).
- Lint (variables at start/end, promotional words in utility, length, button limits) and `suggestCompliantWording` for rejected templates.
- Approval policy per agency (`wa.approval_policies`): which agent actions need a human, and above how many salons.
- Tests: `wa2_templates.test.ts`.

### Step 3: shared inbox
- Threads with the 24-hour window timer, free-form replies inside it, template picker outside it, takeover from the bot, "someone is replying" lock, assign, labels, notes, private contacts (masked for staff), saved replies, unanswered-chat alerts, response-time stats. Permissions `inbox.read` / `inbox.write`.
- Tests: `wa3_inbox.test.ts`.

### Step 4: chatbot and AI receptionist
- Flows as data (draft → validate → publish → rollback), salon type packs, salon FAQs (before intents), Hinglish NLU, after-hours notice, button booking on the app's slot API (variants, family members), abandoned-booking nudges, Login with WhatsApp.
- AI receptionist behind `LLMProvider`: Grok adapter (env-configured) and a deterministic fake. Tools (services, slots, book, hand over), guardrails, booking mode **auto / propose / off**, monthly cost cap, review queue of hand-overs and low ratings.
- Mode A service replies on the shared number.
- Tests: `wa4_bot.test.ts`.

### Step 5: leads
- Pipeline new → contacted → qualified → booked → visited (with revenue) / lost; capture from ads, QR, chat and catalogue orders; follow-up sequences as data; scoring, high-value alerts and first-reply SLA; bulk actions; source ROI with ad spend; reactivation audience.
- Tests: `wa5_leads.test.ts`.

### Step 6: retention journeys
- Review routing by buttons (soft), referral programme (minimum bill, abuse rules, personal codes), points cap, waitlist, rebook / aftercare / prep, replenishment, loyalty and membership nudges, win-back survey, dormant rule, family profiles, "running late" and disruption notices, UPI advances. Each journey has its own switch (`journeys.*`).
- Tests: `wa6_retention.test.ts`.

### Step 7: growth
- Hold-outs (10% by default, redrawn each quarter, logged; network estimate when a group is under 30), campaign A/B judged by bookings, cost estimates, budget alert at 80% and hard cap, opt-out alarm, stylist modes (balanced / customer picks / off) with even distribution, empty-slot filling, weekly growth suggestions, approvals by WhatsApp buttons, gift vouchers, bridal party link, "your look" photos, UPI membership renewals.
- Tests: `wa7_growth.test.ts`.

### Steps 8–9: catalogue, metrics, Control Centre
- Product feed CSV from the live menu, catalogue sync only when the feed changes, catalogue orders become leads.
- WhatsApp metrics and dashboard, WhatsApp section in the monthly report (bookings in chat, first-reply time, uplift vs hold-out, cost, ROI), agency Control Centre overview, owner assistant on WhatsApp (sales, top customers, "send …" becomes a campaign awaiting approval).
- Tests: `wa8_catalogue_metrics.test.ts`.

### Step 10: operations, MCP, intake, UI
- Operations queue across salons (`ops_queue`), onboarding gaps, salon intake form (sections A–I, ★ required items) that applies itself to the salon's profile, switches and FAQ.
- MCP: every engine route is a tool (77) except deliberate exclusions; ten playbooks served as MCP prompts (`daily_ops`, `onboard_salon`, `onboarding_gaps`, `change_client_settings`, `push_template_update`, `update_bot`, `monthly_review`, `plan_campaign_calendar`, `health_fix`, `offboard_salon`).
- Staff app screens: Inbox (WhatsApp), WA settings (numbers, switches, AI spend), Simulator, Intake, Ops.
- Tests: `apps/mcp/test/wa_coverage.test.ts` (coverage audit: every route has a tool, every UI call has a route, every playbook tool exists; then a playbook test conversation over MCP against the fake provider).

All tests pass; typecheck is clean. The screens were checked in a real browser against the seeded demo.

### After the end-to-end audit (2026-12-05)
- **Customers tap, never type.** Every bot message ends in buttons. ChatSync allows 3 reply buttons and no lists, so longer choices come in pages of 2 + "More ▸". Booking opens with "Same as last time" (returning customers), the 2 most booked services, and "Other services ▸" (plus the full-menu link). Days: Today / Tomorrow / More ▸. More than 3 free times: Morning / Afternoon / Evening first. Dead ends are buttons: slot just taken (next free times), nothing free (next week / notify me / call me back), voice notes, thanks, review reasons (Waiting time / The service / Something else), shared-number salon choice. A test walks a full booking and fails if any message asks the customer to type.
- **To call** (staff app tab "To call", tools `wa_list_calls`, `wa_call_outcome`, `wa_add_call`, `wa_call_stats`): one card per person with the reasons that put them there: asked for a call (with a time they tapped: now / this evening / tomorrow), ad enquiry not booked in 5 minutes, high-value lead, chat waited for a reply, unhappy rating, AI proposal expired, booking started twice without finishing, read our follow-ups but never replied, not on WhatsApp, no-show, running 30+ minutes late, said "too expensive", new enquiry on the shared number. One-tap outcomes: booked, call back (1 hour / this evening / tomorrow), not interested (reason), no answer (sends "we just tried calling you" with Call me later / Book now / Not now; back tomorrow, 3 tries), wrong number. A customer who books by themselves leaves the list. Overdue cards reach the ops queue; call counts are in the metrics. Switch: `whatsapp.call_list`.
- **Lead follow-up** no longer ends on any reply: it pauses while the customer is talking and carries on after 20 quiet hours without a booking. Follow-up times are buttons that go straight to "Please confirm". Before a lead is lost (day 14) a check-in with taps: Remind me later (1 week / 1 month / 3 months, then a reminder), Too expensive (the current offer, or a call), Not interested (lost with that reason).
- **Tagged chat links** (`wa_chat_links`, WA settings screen): a wa.me link per placement so every lead has a source; tap pages and the website button are tagged. **Fixed:** on the shared number a brand-new customer used to be dropped as "unroutable"; a link now names the salon, and such a customer becomes a lead and a call card.
- **Around the visit:** the confirmation reads like a receipt (stylist, address and map, add-to-calendar link, booking code) and dates read "Sat 5 Dec at 10 am" (core used to write "2026-12-05 10:00"). Confirm on the reminder → On my way / Running late (~10 / ~20 / 30+ min; 30+ makes a call card and offers Reschedule). After a no-show: one "we missed you" with Rebook / Call me back, and a call card a day later (switch `journeys.no_show`). Nobody is greeted as "WhatsApp contact" any more.

## No vendor lock-in (owner requirement)
- Everything that matters lives in our database: template library and wording, conversations, consent, costs, bot flows, journeys, metrics. Providers only send, receive and approve templates.
- Each number names its adapter (`wa.numbers.provider`). Registered today: `chatsync`, `meta` (direct Meta Cloud API), `fake`. `GET /api/v1/wa/providers` lists them.
- **Switching provider without downtime** (e.g. ChatSync → Meta direct, or → WATI):
  1. `wa_register_number` with the new provider and `status: 'pending'`;
  2. `wa_submit_templates_for_number` (the same library is submitted under the same versioned names);
  3. when templates are approved, `wa_activate_number`: the new number connects and the old one disconnects in one step.
- **Adding a provider** (WATI, Gupshup, 360dialog, Interakt…): one file implementing `WhatsAppProvider` (send, templates, status, webhook verify/parse, optional poller), then `registerProvider('wati', new WatiProvider())` in `providers/index.ts`, plus recorded-response tests like ChatSync's. No other code changes.

## Waiting on the owner, and how to plug each in
Keys are never stored in the database or the repository: a number stores only the **name** of the environment variable that holds its key (`api_key_ref`, `webhook_secret_ref`).

| Waiting for | How to plug it in |
|---|---|
| **ChatSync API key** | Put the key in an env var on the server (e.g. `CHATSYNC_KEY_GLAMOUR`). `wa_register_number` {mode: 'B', provider: 'chatsync', business_id, display_phone, phone_number_id, api_key_ref: 'CHATSYNC_KEY_GLAMOUR', status: 'pending'}. `CHATSYNC_BASE_URL` overrides the API base. |
| **ChatSync webhook** | Built from ChatSync's help docs (see "ChatSync webhook setup" below). Needs only a random secret in an env var (`webhook_secret_ref`) and the URLs pasted into ChatSync. |
| **Mode A shared number** | A platform admin registers it with `wa_register_number` {mode: 'A', provider, display_phone, phone_number_id, api_key_ref} and no `business_id`. Salons on `messaging.whatsapp_mode = shared` use it at once. |
| **Grok key** | Set `XAI_API_KEY` and `XAI_MODEL` (optional `XAI_BASE_URL`, `XAI_PRICE_IN_PAISE_PER_MTOK`, `XAI_PRICE_OUT_PAISE_PER_MTOK`). Without them the deterministic fake answers. `WA_LLM=fake` forces the fake. |
| **Meta Cloud API (direct)** | Register with provider `meta`, key in an env var; `META_WEBHOOK_VERIFY_TOKEN` for the GET verification, optional `META_GRAPH_VERSION`, `META_GRAPH_BASE_URL`, `META_TEMPLATE_LANGUAGE`. |
| **Meta templates** | Once a real number is connected: `wa_submit_templates` (one salon) or `wa_bulk_submit_templates` (dry run first), then watch `wa_template_status`. The `template_status` job syncs statuses. |

## ChatSync webhook setup
From help.chatsyncs.com/docs/webhooks and /docs/webhook-message-status-events (read 2026-12-05). ChatSync sends its own flat JSON (not Meta's format), per bot, with no signature.

1. Make a long random secret and put it in an env var on the server, e.g. `CHATSYNC_HOOK_GLAMOUR=<random 32+ chars>`. Set the number's `webhook_secret_ref` to `CHATSYNC_HOOK_GLAMOUR` (`wa_update_number`).
2. In ChatSync: Chatbot Manager → the salon's bot → Bot Settings → **Webhook**. Turn on and paste the same URL into each of these:
   - **Incoming Message** (customer messages);
   - **Message Status Change** (sent / delivered / read / failed with `failed_reason`);
   - **Outgoing Message**, only if staff also reply from the ChatSync inbox or the phone (coexistence). Our own sends are recognised by `wa_message_id` and ignored; anything else pauses the bot like a phone reply. ChatSync does not include the text, so the thread shows a placeholder line;
   - leave **Conversation Status Change** off (not used).

   URL: `https://<your domain>/api/v1/wa/webhooks/<number id>/<secret>`. Then click **Publish Changes**.
3. Send "hi" from a test phone: the reply comes from the engine, and the thread appears in Inbox.

Mapping: incoming `user_message` → a text message (a button tap arrives as its title and is matched back to the button we sent in the last 24 h); `webhook_type: message_status_change` → status (`failed_reason` codes 131049 / 131026 / 131047 map to marketing refused / not on WhatsApp / window closed); de-duplicated by `wa_message_id` (+ status). Contacts without a phone (`chat_id` "BD.…") are skipped. The parser is `parseChatSyncEvent` in `packages/core/src/wa/providers/chatsync.ts`.

**Unknown payloads are never lost.** Every webhook body with a field outside ChatSync's documented set, with nothing we recognise, or that is not JSON is kept raw in `wa.webhook_captures` (acknowledged with 200 so ChatSync does not retry it) and flagged in the operations queue (`webhook_unrecognised`). The text part of such a message still reaches the bot. To see every payload for a while, turn on capture mode: `wa_capture_webhooks` {minutes}. Read them with `wa_list_webhook_captures` (agency admins / platform only: bodies hold customer data). Kept 14 days.

**Adding a new payload shape** (image, button, location…):
1. Capture real requests: capture mode on our server, or point the ChatSync webhook at a webhook.site URL for a few minutes.
2. `npx tsx scripts/chatsync-capture.ts --webhook-site <uuid> --write` (or `--file captures.json` from `wa_list_webhook_captures`): prints each payload's shape and what the adapter makes of it today, and writes redacted fixtures to `packages/core/test/fixtures/chatsync-captured.json` (phones, names, emails, custom fields, media URL paths and `wamid` ids replaced: the repository is public; read the file before committing).
3. The test "captured ChatSync webhooks" then fails until every field is known and every body is understood: extend `parseChatSyncEvent` and `CHATSYNC_FIELDS`.

**Checked live (2026-12-05, a ChatSync trial account with no number connected yet)**: authentication with a Bearer key works; `/user/myInfo` has `bot_subscriber_data {limit, count}`, `message_credit_data {limit | "unlimited", used}`, `package_name`, `expired_date` (the adapter now reads these: plan and expiry show in number health); errors come as HTTP 200 `{"status":"0","message":…}` ("WhatsApp account not found.", "No business account exists with this business ID.", "Message not found or you do not have access to this message."). A broken account or key (`auth`, including "account not found") no longer fails messages for good: they wait and retry with backoff, and the operations queue raises a priority-1 `provider_account` item.

**Live API check**: `CHATSYNC_API_KEY=… npx tsx scripts/chatsync-live-check.ts [--phone-number-id …] [--send-to +91…]`: account info, templates, the recovery poller over the last 24 hours, and (only with `--send-to`, your own test phone, which must have messaged the number in the last 24 h) a test text and its status.

## Running the simulator
```bash
npm run seed -- --reset    # demo salons with fake WhatsApp numbers, approved templates and FAQs
npm run dev                # http://localhost:3000
```
Log in to the staff app as `owner@glamour.in`, open **Simulator**, type as a customer ("hi", "kal shaam 5 baje haircut ho jayega?"). Replies come from the real engine over the fake provider; the conversation shows in **Inbox**, AI proposals wait at the top for Confirm / Decline. `WA_FAKE_LOG=1` prints every fake send. Agents can do the same with `wa_simulate_inbound`. The engine loop runs every `WA_ENGINE_INTERVAL_MS` (5 s).

## Decisions made during the build
1. **Engine in `packages/core/src/wa`, not a separate `apps/whatsapp` service.** AGENTS.md puts business logic in core and every route through `route()`. The engine calls core services in-process inside the same RLS transaction instead of over HTTP with a `whatsapp` key; its tables are still in the separate `wa` schema, and the provider boundary is unchanged.
2. **Engine routes use `/businesses/:bid/wa/…`**: `/whatsapp/…` stays reserved for the external WhatsApp-system key.
3. **STOP keeps core's meaning** (opted-out customers get no outbox messages at all). This is stricter than spec §17 Stage 7, which keeps transactional messages; the confirmation text says so truthfully.
4. **Mode A STOP**: the salon the customer was talking to is stopped at once; they are asked whether to stop the other salons on the shared number; no answer in 24 h stops all (spec §27).
5. **Unroutable messages on the shared number** (a phone no Mode A salon knows): logged as an event, no reply.
6. **Booking reminder buttons**: Confirm / Reschedule / Cancel (3-button limit); "Running late" is understood as text.
7. **Default AI booking mode `propose`** (the spec leaves the default open; the safer choice until a salon picks).
8. **ChatSync webhook authentication by URL token**: ChatSync's webhooks are unsigned and have no secret or header setting, so the secret is part of the URL (`/wa/webhooks/{number_id}/{token}`), compared in constant time. An HMAC signature is also accepted in case ChatSync adds one. Status and incoming events carry nothing more we could verify; the worst a leaked URL allows is fake inbound chats or statuses for that one salon. Rotate by changing the env var and the URL in ChatSync.
9. **Fixed a core bug**: agency settings and the agency alert number lookup failed under forced RLS when the database owner is not a superuser (migration 005).
10. **Bridal party**: the bride gets a share link for her party to book; we never message people who have not contacted the salon.
11. **Stylist modes for the app**: `stylists.mode` balanced / customer picks / off is enforced in booking (`claimSlot`); the customer app's stylist picker should hide or show itself from the same flag (left to the UI session).
12. **Mode A inbox is read-only**: the shared number belongs to VectorScale, so staff see the thread and reply from the salon's own phone; the bot and service replies still answer on the shared number.
13. **Owner assistant is deterministic** (dashboard queries and pattern rules), not the AI receptionist: owner data never goes to the LLM.
14. **Reminder buttons capped at 3** (Meta limit); everything else is understood as text.
15. **ChatSync's own MCP server is not used by the engine or our agents.** ChatSync offers one (`https://mcp.chatsyncs.com/mcp`, the same API key). Sending, labelling or editing contacts through it would skip our consent checks, caps, cost log, audit and hold-outs, and would tie agent workflows to one vendor. Agents use the VectorScale tools; a human may use ChatSync's MCP read-only (a key limited to read endpoints) for checking things on ChatSync's side.

## Known gaps
- PWA push notifications are not built (WhatsApp only).
- From the audit, not built yet: missed-call → WhatsApp (needs a telephony provider such as Exotel or MyOperator), a WhatsApp queue for walk-ins, "I'm here" arrival button, staff composer that sends 3 tappable times, event-date timelines for bridal leads, list messages when a salon is on Meta direct.
- ChatSync documents only a text example for incoming messages. Button taps are assumed to arrive as their title (matched back to the button); images, documents and locations are not described and are not handled until a real capture shows their shape (the recovery poller, which reads Meta's format, still sees them). Whether ChatSync posts one object or an array is not documented: both are accepted. `status_time` is read as IST. Confirm all of this on a live capture. Subscriber field names are confirmed from the Developer API docs and the recovery poller follows them.
- Voice notes are stored and shown but not transcribed.
- Link clicks in messages are not tracked (bookings are the measure).
- The customer app's stylist picker does not read `stylists.mode` yet (UI session).
- The UI is functional and plain, like the rest of the staff app.
