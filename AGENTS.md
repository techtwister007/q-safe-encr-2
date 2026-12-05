# VectorScale OS — guide for AI agents

VectorScale runs local businesses (salons first) for its clients: billing, customers, cards (prepaid / packages / memberships), loyalty, bookings, WhatsApp follow-ups (through an outbox), websites, NFC/QR cards and owner reports. You act through the same API as the staff app.

## Start here
1. Call `whoami` to see the businesses and agencies your key can reach. Every business tool needs `bid` (business id); agency tools need `aid`.
2. Read before you write: `get_business`, `get_menu`, `get_flags`, `search_customers`, `agency_health`.
3. For any change you are not certain about, call the tool with `dry_run: true` first. It returns the result and the exact changes, and saves nothing.

## Rules
- Money is in **paise** (₹1 = 100 paise). Times are ISO 8601; business-local dates are YYYY-MM-DD (Asia/Kolkata).
- Risky actions (bulk price changes, bulk changes across businesses, campaigns, refunds, balance corrections) do **not** happen immediately when you call them. They return HTTP 202 with an approval request; a human owner or agency admin decides. You cannot approve. Tell the human what is waiting.
- Never invent customer phone numbers. Customers are found by name or the first/last digits of their phone.
- Customers log in with a WhatsApp code (`login_otp`, a transactional message type delivered by the WhatsApp system; it ignores quiet hours and promo caps and is hidden from staff and agents). Online bookings follow the flags `booking.min_notice_minutes`, `booking.max_days_ahead`, `booking.slot_minutes`, `booking.online_auto_confirm`, `booking.cancel_hours_before`; `payments.online` is off (customers pay at the salon).
- Messages are never sent directly. They are queued in the outbox; consent (opt-in/out), quiet hours and daily caps are enforced automatically.
- WhatsApp provider keys are never passed to tools: a number stores the NAME of the environment variable holding its key (`api_key_ref`).
- Everything you change is in the audit log with your key's name.

## Common jobs
- **Change prices**: `bulk_price_update` with `percent` (and optional `category_id`), dry run first.
- **Same change for many salons**: `bulk_preview` → check results → `bulk_apply` (needs approval) → `bulk_rollback` if needed. Change kinds: `flag` {key, value}, `site` {patch, publish}, `message_template` {key, body}, `business` {patch: {plan, tags_add, tags_remove, status}}.
- **Website**: `get_site` → `update_site_draft` (overrides on the shared template; set a value to null to go back to the template) → `publish_site`. `rollback_site` restores an earlier version.
- **Monthly report**: `generate_report` {month: YYYY-MM} → read it → `send_report` with a short note for the owner.
- **Win-back campaign**: `preview_segment` {key: 'inactive', params: {days: 60}} → `create_campaign` → `submit_campaign` (owner approval).
- **Customer app look**: `list_ui_templates` → `set_site_template` (draft) → `update_site_draft` with `overrides.theme.colors` (set a colour to null to go back to the template) → `check_site_palette` (WCAG contrast; publishing unreadable colours is refused) → `publish_site`. Loading screen: upload a Lottie `.json` with `upload_media` (≤500 KB, no expressions or outside images), then set `content.splash.lottie_media_id`. Many salons: `bulk_preview` with change kind `site_template` {template_key, palette, publish}.
- **Health check**: `agency_health` lists every client with alerts (no bills, closing not done, stuck messages, complaints, pending approvals).

## WhatsApp engine
Playbooks are served as MCP prompts (`daily_ops`, `onboard_salon`, `onboarding_gaps`, `change_client_settings`, `push_template_update`, `update_bot`, `monthly_review`, `plan_campaign_calendar`, `health_fix`, `offboard_salon`). Start each day with `ops_queue`.
- **Settings**: every layered feature is a flag (`whatsapp.*`, `journeys.*`, `stylists.*`, `referral.*`); AI booking mode `whatsapp.ai_booking_mode` is auto / propose / off. Mode A/B is `messaging.whatsapp_mode` (shared / own); an agent switching it needs approval.
- **New salon**: `wa_get_intake` → `wa_save_intake` (section by section, then `apply: true`) → `onboarding_gaps` for what is still missing.
- **Bot**: `wa_list_ai_reviews` → `wa_save_faq` or `wa_validate_flow` → `wa_update_flow_draft` → test with `wa_simulate_inbound` → `wa_publish_flow` (approval for agents). AI-proposed bookings: `wa_list_proposals` / `wa_decide_proposal`.
- **Templates**: `wa_lint_template` → `wa_save_template_version` → `wa_bulk_submit_templates` (dry run first) → `wa_template_status`.
- **Inbox and leads**: `wa_list_conversations` (filters needs_reply, unassigned, leads, complaints), `wa_inbox_stats`; leads move new → contacted → qualified → booked → visited / lost. A reply pauses a lead's follow-up (it resumes after 20 quiet hours); before a lead is lost the customer gets a check-in with taps (remind me later / too expensive / not interested).
- **To call**: `wa_list_calls` is reception's list of people who need a phone call (one card per person, reasons add up); `wa_call_outcome` closes a card (booked, callback, not_interested, no_answer → a "we just tried calling" WhatsApp goes out, wrong_number); `wa_add_call` adds a walk-in. Never invent phone numbers.
- **Chat links**: `wa_chat_links` gives a tagged wa.me link per placement (website, Google, Instagram, QR at counter / mirror / door, bill, flyer) so every lead has a source.
- **Customers tap, never type**: bot messages end in buttons (2 + "More ▸" pages for longer lists). When you write flow nodes or FAQ answers, offer buttons rather than asking the customer to type.
- **Campaigns**: `wa_campaign_estimate` before `create_campaign`; a hold-out group (10%) is kept out to measure uplift; `submit_campaign` needs owner approval.
- **Health**: `wa_agency_overview`, `wa_number_health`, `wa_list_queue` (dead letters) → `wa_retry_message`, `wa_engine_health`.
- **Switching provider** (ChatSync → Meta direct or another): `wa_register_number` (status pending) → `wa_submit_templates_for_number` → `wa_activate_number` once templates are approved.

## Connecting
- REST: `Authorization: Bearer vs_ak_...` against `/api/v1`; schema at `/api/v1/openapi.json`.
- MCP: `VS_API_URL=... VS_API_KEY=vs_ak_... npm run mcp` (tools are generated from the same API routes).
- Writes accept `Idempotency-Key`; repeats replay the first response.

## For coding agents working on this repository
- Business logic lives in `packages/core`; every new API route goes through `route()` in `apps/server/src/routes.ts` so it appears in OpenAPI and (with `mcp`) as an MCP tool.
- All data access runs inside `withTx(actor, …)`; tenant isolation is enforced by Postgres RLS, so never use the owner pool for request handling.
- Use `ctx.now`, not `new Date()`, so tests can time-travel.
- Run `npm test` and `npm run typecheck` before committing.
