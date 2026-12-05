# VectorScale OS

VectorScale OS is the operating system behind VectorScale's subscription services for local businesses. Salons come first. One multi-tenant app covers:

- counter billing, appointments and daily closing;
- customers, prepaid cards, packages, memberships and loyalty;
- reviews, complaints, leads, reminders and campaigns;
- each client's website, branded app and NFC/QR tap pages;
- the owner dashboard and monthly impact report;
- the VectorScale Control Centre;
- an API and MCP server for AI agents.

The full feature list is in `docs/FINAL_SPEC.md` and the screen-by-screen UX is in `docs/UX_SPEC.md`.

> The encryption demo files in the repository root (`app.py`, `index.html`, `list.txt`, `req.txt`) belong to the older project and are not part of this app.

## Layout

| Path | What |
|---|---|
| `packages/core` | Domain logic, Postgres schema (`src/db/migrations`), row-level tenant isolation, automations, demo seed |
| `apps/server` | Hono HTTP server: REST API `/api/v1` (+ OpenAPI), public sites, tap pages, card/bill/feedback/report pages, a minimal staff app at `/app` |
| `apps/mcp` | MCP server (stdio) that exposes the API as tools for AI agents |
| `scripts/smoke.cjs` | Playwright walk-through of the main screens |
| `apps/server/static/staff` | Staff app: design system (`staff.css`), shell (`core.js`) and screens by role. See `docs/DESIGN_GUIDE.md` |

## Setup

Requirements: Node 22+ and PostgreSQL 16.

```bash
npm install
# database + roles (once)
sudo -u postgres psql -c "CREATE ROLE vs_owner LOGIN PASSWORD 'vs' CREATEROLE;"
sudo -u postgres psql -c "CREATE DATABASE vectorscale OWNER vs_owner;"
sudo -u postgres psql -c "CREATE DATABASE vectorscale_test OWNER vs_owner;"
npm run migrate          # creates schema and the restricted vs_app role
npm run seed -- --reset  # demo agency, two salons, 60 days of history; prints logins and API keys
npm run dev              # http://localhost:3000
```

Open:

- Staff app (installable PWA for receptionist, owner and agency): `http://localhost:3000/app`
- Demo site: `/glamour-studio`
- Tap page: `/t/glam`
- API docs: `/api/v1/openapi.json`

Demo logins:

| Who | Email / password | PIN |
|---|---|---|
| VectorScale admin | admin@vectorscale.in / admin1234 | |
| Salon owner | owner@glamour.in / owner1234 | 1111 |
| Reception | desk@glamour.in / desk1234 | 2222 |
| Manager | manager@glamour.in / manager1234 | 3333 |

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | `postgres://vs_owner:vs@localhost:5432/vectorscale` | Owner connection (migrations, system jobs) |
| `APP_DATABASE_URL` | `postgres://vs_app:vs_app@localhost:5432/vectorscale` | Restricted connection used for requests (RLS applies) |
| `APP_DB_PASSWORD` | `vs_app` | Password given to `vs_app` by `migrate` |
| `VS_SECRET` | dev value | Signing secret for card/bill/report links. **Set in production.** |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | e.g. `https://vectorscale.in` |
| `SHORT_BASE_URL` | = public base | Short domain for tap links |
| `CNAME_TARGET` | `sites.vectorscale.in` | Shown in custom-domain instructions |
| `MEDIA_DIR` | `./data/media` | Uploaded images |
| `PORT` | 3000 | |
| `JOBS` | on | `off` disables background automations and webhook delivery |
| `AUTOMATION_INTERVAL_MS` | 300000 | How often automations run |
| `MEDIA_CDN_URL` | (none) | Serve uploaded images from a CDN |
| `TRUSTED_IP_HEADER` | (none) | e.g. `cf-connecting-ip` behind Cloudflare (for rate limits) |
| `ALERT_WEBHOOK_URL` | (none) | Slack/Discord/Google Chat webhook for errors, failed jobs and failed backups |
| `HEALTH_TOKEN` | (none) | Protects `/api/v1/health/deep` |
| `NODE_ENV` | | `production` turns on the startup safety checks |

## Tests

```bash
npm test            # all automated tests (uses the vectorscale_test database)
npm run typecheck
npm run smoke       # Playwright walk-through against a running, seeded server (BASE_URL to override)
npm run visual:staff            # staff app screens x roles x viewports x palettes, layout + accessibility checks
node scripts/flow-staff.cjs     # end-to-end staff jobs: bill, book, close the day, settings, bulk change
```

The tests cover:

- tenant isolation;
- pricing order;
- ledger, billing, bookings and closing;
- automations (with time travel);
- campaigns and attribution;
- sites and templates;
- bulk operations with rollback;
- the HTTP API (auth, CSRF, idempotency, dry-run and approvals);
- the MCP server.

## Customer app (templates)

Each salon's customers get an installable app and a website in one of the registered templates (today: **Blush** and **Orchid**). The
agency chooses the template and changes its colours per salon in the Control Centre ("Customer app" tab), uploads a
Lottie loading animation, and publishes. Customers log in with a code sent on WhatsApp, pick a stylist and a live
time slot, and pay at the salon. See `docs/UI_BUILD_STATUS.md` (what is built, what is left), `docs/DESIGN_GUIDE.md`, `docs/UI_TEMPLATES_SPEC.md` and `docs/ADDING_A_TEMPLATE.md`.

Message types sent through the outbox include `login_otp` (customer login code, transactional). Assets (Poppins
fonts, Lucide icons, the Lottie player) are self-hosted under `apps/server/static`; regenerate with `npm run assets`.
Visual and layout checks: `npm run visual` (needs the running, seeded server).

## WhatsApp system integration

The app never sends WhatsApp messages itself. It writes **message requests** to an outbox. VectorScale's WhatsApp system then:

- pulls them with `GET /api/v1/whatsapp/outbox` (which marks them dispatched) and reports back with `POST /api/v1/whatsapp/messages/{id}/status`;
- or subscribes to the `message.due` webhook (HMAC-signed `x-vs-signature: t=…,v1=…`).

It uses a key of kind `whatsapp` (`vs_wa_…`). The same key gives:

- inbound endpoints: find/create customer, booking request, lead, consent;
- the read endpoint `/whatsapp/context`: profile, hours, menu, offers, staff.

## AI agents (MCP)

```bash
VS_API_URL=http://localhost:3000 VS_API_KEY=vs_ak_... npm run mcp
```

Claude Code / Claude Desktop config:

```json
{ "mcpServers": { "vectorscale": { "command": "npx", "args": ["tsx", "apps/mcp/src/index.ts"],
  "cwd": "/path/to/repo", "env": { "VS_API_URL": "http://localhost:3000", "VS_API_KEY": "vs_ak_..." } } } }
```

See `AGENTS.md` for the rules agents follow.

## Production

See **[DEPLOY.md](DEPLOY.md)**. It covers:

- a Docker Compose stack (Postgres 16, the app, Caddy with automatic HTTPS including client custom domains, nightly backups and weekly restore drills);
- India-region hosting;
- uptime monitoring through `/api/v1/health` and `/api/v1/health/deep`;
- error alerts to Slack, Discord or Google Chat;
- an optional media CDN.

Create the first admin with `npm run create-admin`. In production the demo seed refuses to run.

## Not built yet

- P2/P3 items in the spec (online payments, real-time slot booking, offline billing, client invoicing, gift cards, referrals and so on) are not built.
