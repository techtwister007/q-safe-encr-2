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
- Messages are never sent directly. They are queued in the outbox; consent (opt-in/out), quiet hours and daily caps are enforced automatically.
- Everything you change is in the audit log with your key's name.

## Common jobs
- **Change prices**: `bulk_price_update` with `percent` (and optional `category_id`), dry run first.
- **Same change for many salons**: `bulk_preview` → check results → `bulk_apply` (needs approval) → `bulk_rollback` if needed. Change kinds: `flag` {key, value}, `site` {patch, publish}, `message_template` {key, body}, `business` {patch: {plan, tags_add, tags_remove, status}}.
- **Website**: `get_site` → `update_site_draft` (overrides on the shared template; set a value to null to go back to the template) → `publish_site`. `rollback_site` restores an earlier version.
- **Monthly report**: `generate_report` {month: YYYY-MM} → read it → `send_report` with a short note for the owner.
- **Win-back campaign**: `preview_segment` {key: 'inactive', params: {days: 60}} → `create_campaign` → `submit_campaign` (owner approval).
- **Health check**: `agency_health` lists every client with alerts (no bills, closing not done, stuck messages, complaints, pending approvals).

## Connecting
- REST: `Authorization: Bearer vs_ak_...` against `/api/v1`; schema at `/api/v1/openapi.json`.
- MCP: `VS_API_URL=... VS_API_KEY=vs_ak_... npm run mcp` (tools are generated from the same API routes).
- Writes accept `Idempotency-Key`; repeats replay the first response.

## For coding agents working on this repository
- Business logic lives in `packages/core`; every new API route goes through `route()` in `apps/server/src/routes.ts` so it appears in OpenAPI and (with `mcp`) as an MCP tool.
- All data access runs inside `withTx(actor, …)`; tenant isolation is enforced by Postgres RLS, so never use the owner pool for request handling.
- Use `ctx.now`, not `new Date()`, so tests can time-travel.
- Run `npm test` and `npm run typecheck` before committing.
