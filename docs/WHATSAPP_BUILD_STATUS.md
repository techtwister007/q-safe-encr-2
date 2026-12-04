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

## No vendor lock-in (owner requirement)
- Everything that matters lives in our database: template library and wording, conversations, consent, costs, bot flows, journeys, metrics. Providers only send, receive and approve templates.
- Each number names its adapter (`wa.numbers.provider`). Registered today: `chatsync`, `meta` (direct Meta Cloud API), `fake`. `GET /api/v1/wa/providers` lists them.
- **Switching provider without downtime** (e.g. ChatSync → Meta direct, or → WATI):
  1. `wa_register_number` with the new provider and `status: 'pending'`;
  2. `wa_submit_templates_for_number` (the same library is submitted under the same versioned names);
  3. when templates are approved, `wa_activate_number`: the new number connects and the old one disconnects in one step.
- **Adding a provider** (WATI, Gupshup, 360dialog, Interakt…): one file implementing `WhatsAppProvider` (send, templates, status, webhook verify/parse, optional poller), then `registerProvider('wati', new WatiProvider())` in `providers/index.ts`, plus recorded-response tests like ChatSync's. No other code changes.

## Waiting on the owner
- ChatSync API key and webhook details (format, signature, events).
- Mode A shared number.
- Grok (xAI) API key.
- Meta templates: submit once a real number is connected.

## Decisions made during the build
1. **Engine in `packages/core/src/wa`, not a separate `apps/whatsapp` service.** AGENTS.md puts business logic in core and every route through `route()`. The engine calls core services in-process inside the same RLS transaction instead of over HTTP with a `whatsapp` key; its tables are still in the separate `wa` schema, and the provider boundary is unchanged.
2. **Engine routes use `/businesses/:bid/wa/…`**: `/whatsapp/…` stays reserved for the external WhatsApp-system key.
3. **STOP keeps core's meaning** (opted-out customers get no outbox messages at all). This is stricter than spec §17 Stage 7, which keeps transactional messages; the confirmation text says so truthfully.
4. **Mode A STOP**: the salon the customer was talking to is stopped at once; they are asked whether to stop the other salons on the shared number; no answer in 24 h stops all (spec §27).
5. **Unroutable messages on the shared number** (a phone no Mode A salon knows): logged as an event, no reply.
6. **Booking reminder buttons**: Confirm / Reschedule / Cancel (3-button limit); "Running late" is understood as text.
7. **Default AI booking mode `propose`** (the spec leaves the default open; the safer choice until a salon picks).
8. **ChatSync webhook placeholder**: accepts an HMAC-SHA256 of the raw body (`x-chatsync-signature` or `x-hub-signature-256`) and Meta's payload shape; rejects everything when no secret is configured.
9. **Fixed a core bug**: agency settings and the agency alert number lookup failed under forced RLS when the database owner is not a superuser (migration 005).
