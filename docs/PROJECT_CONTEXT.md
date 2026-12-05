# VectorScale OS: project context and handover

**Read this first.** It explains:
- what we are building and why;
- how the owner thinks and likes to work;
- what is done and what is left.

It is written for a fresh Claude Code session on the owner's laptop that has none of the earlier chat history. The project was built in three parallel cloud sessions, now merged into this branch:

| Workstream | Status document |
|---|---|
| Core platform: billing, customers, loyalty, bookings, sites, Control Centre, API/MCP, production kit | this file, §8 |
| Customer app UI templates (Blush, Orchid) | `docs/UI_BUILD_STATUS.md` |
| WhatsApp engine: chatbot, AI receptionist, inbox, leads, retention, campaigns | `docs/WHATSAPP_BUILD_STATUS.md` |

Treat this as a continuation of the same conversation with the owner, not a new project.

---

## 1. What VectorScale is

VectorScale is the owner's **agency**. It sells monthly subscriptions to local businesses. The services are part human work and part software; this app is the software, and it also supports the human services.

The owner's two subscription plans, in their words:

- **Basic:**
  - Google Business Manager, AI engine listing, SEO optimisation;
  - WhatsApp chatbot, WhatsApp lead management and customer retention;
  - customer relations and updates (birthday and festival wishes, offers);
  - organic Google review boosting;
  - loyalty card;
  - Instagram / social media handling;
  - app, website, owner's dashboard.
- **Premium:** everything in Basic, plus:
  - WhatsApp chatbot on the client's **own** business number, WhatsApp lead management;
  - **branded app**, WhatsApp shop;
  - **NFC tap card** (rating, Instagram follow, card, pay, book).

**Salons come first** (every kind: unisex, women's, men's/barber, bridal and makeup, nail, skin, spa…). The agency **also serves restaurants, cafés, bakeries, clinics and more**, and this same platform will serve them later (§5).

The longer-term vision is an **aggregator**: once VectorScale has many businesses in an area, it can launch a "Swiggy for local businesses" on top of the same data (§6).

---

## 2. The owner's mindset: the ethos to keep

These came from the owner directly across the conversation. Keep building in this spirit.

1. **Growth, not features.** Every feature must bring the client **more new customers** or **more repeat visits**, and prove it in the owner dashboard and monthly report. That is why the client keeps paying VectorScale every month.
2. **Practical on the ground.** Build for a busy receptionist on a cheap Android phone and an owner who checks the phone between clients. The receptionist only does: find or add customer → bill → take payment. Everything else is automatic.
3. **A thin, useful MVP that grows easily.** Ship what shows value fast, but structure it so the features already discussed slot in later without rewrites.
4. **One platform, one database, one set of subscriptions** for every client of every business type. No separate apps or databases per client or per vertical. One complete picture of the whole agency.
5. **Control everything from one screen.** As the agency scales, the owner can't edit 50 websites by hand. The **Control Centre** switches features on or off, changes layouts and pushes changes across many clients at once, with preview and rollback.
6. **Every client can still look unique.** Same engine, but logo, colours, template, homepage and content can make two salons look completely different.
7. **AI agents are first-class operators.** The owner's Claude Code (and Codex or other agents) must be able to see and change everything through a **robust API and MCP**. In practice, Claude Code is VectorScale's operations employee: per-client settings, pushes, campaigns, onboarding. Risky actions go to a human for approval.
8. **Everything is a switch.** GST, loyalty, every WhatsApp journey, the AI receptionist, the stylist features and so on can be turned on or off centrally (agency, plan) or per business. Every layered feature can be switched off by a salon that doesn't want it.
9. **Keep costs low.** Few paid services. Prefer free WhatsApp service-window replies and utility messages over paid marketing. Avoid per-client subscriptions.
10. **No free rides, no abuse.** Discounts always have a minimum bill. Approvals guard refunds, big discounts and bulk changes. Everything is in the audit log.
11. **Trust and law.** Customer consent for WhatsApp; India's data law (DPDP); data stays in India; the salon owns its customers' data and VectorScale is the processor.
12. **Branding:** client apps and sites are branded as the salon's own, with a small "Crafted by VectorScale" credit. Default address `vectorscale.in/<salon>`, with the salon's own domain optional.
13. **Language:** the app UI is English only, with all UI text kept in one place. The WhatsApp bot understands the Hindi and Hinglish that customers actually type.

## 3. How the owner likes to work with Claude

- **Understand first, then build.** For a new area the owner usually says "understand completely, don't code yet". Think it through, find gaps, add ideas the owner hasn't mentioned, and agree the plan. Use questions only for real decisions.
- **Once agreed, build end to end on your own.** Work phase by phase; after each phase, scrutinise the build, find gaps and fix them, test thoroughly, and make sure nothing is broken. Don't stop for small decisions: pick the option that fits the ethos and note it.
- **Never overwrite existing work.** Make new work on a fresh branch. The old encryption-demo files in the repo root (`app.py`, `index.html`, `list.txt`, `req.txt`) belong to an older project; leave them alone.
- **The UI comes after the workflow is right.** The functional staff UI is deliberately plain. The real visual work is the customer-app templates: rounded corners, professional line icons, **no emojis**, subtle animation, and a per-salon animated loading screen.
- **Report in plain language:** what is done, what is left, what needs the owner, with screenshots where useful.
- **The repository is public.** Never commit secrets, `.env` files, API keys, real customer phone numbers, or the owner's private reference images.
- **Don't add process or rules the owner didn't ask for.** Keep the guidance light. These documents describe intent; they aren't a cage.

---

## 4. Architecture as built

The original recommendation (`docs/FINAL_SPEC.md` §8) suggested Next.js and Supabase. What was actually built is simpler and fully under VectorScale's control:

| Layer | Built with |
|---|---|
| Language | TypeScript everywhere (Node 22+), run with `tsx` (no build step) |
| Repo | npm workspaces monorepo: `packages/core` (all business logic), `apps/server` (HTTP), `apps/mcp` (MCP server) |
| HTTP | Hono. REST API at `/api/v1` with generated OpenAPI. Public sites, tap pages, card, bill, feedback and report pages. Staff app at `/app`. Customer app. |
| Database | **One PostgreSQL 16** for everything: all clients, all business types, the WhatsApp engine (its own `wa` schema in the same database), rate limits, job heartbeats |
| Isolation | Postgres **row-level security**. Requests run as the restricted role `vs_app` inside `withTx(actor, …)`; the owner role `vs_owner` is only for migrations and system jobs. Every tenant row has `business_id`. |
| Jobs | Postgres advisory-lock jobs (automations, webhooks, cleanup), safe with several app instances |
| Messaging | The core writes **message requests to an outbox**. The WhatsApp engine sends them through a provider adapter: ChatSync, Meta Cloud API, or fake. |
| AI agents | Every route is declared once with `route()` and becomes both an OpenAPI operation and (with `mcp: 'name'`) an MCP tool. Dry-run on writes, idempotency keys, approvals (HTTP 202) for risky actions. |
| Media | sharp → WebP in 3 sizes; optional CDN (`MEDIA_CDN_URL`) |
| Files | exceljs (customer import), pdfkit (report and QR PDFs) |
| Deployment | Docker Compose: Postgres + app + Caddy (automatic HTTPS, including clients' own domains) + nightly backups with weekly restore drills. India region. See `DEPLOY.md`. |

**The data model's key choices:**
- **Hierarchy:** platform → agency → business → location. The agency level allows white-labelling later.
- **People and customers:** a person is a phone number across the network; each business has its own customer relationship with that person. A business never sees another business's data.
- **Generic core names:** catalogue item, staff, booking, order, ledger. **Never salon-specific names in the core.** Salon wording and defaults live in a **vertical pack** (`packages/core/src/verticals/salon.ts`).
- **Money:** every balance change (loyalty, prepaid, packages, memberships) is a ledger entry, in paise.
- **Flags** resolve through scopes: platform → vertical → plan → group → business → location.
- **Events** for everything important, plus signed outgoing webhooks.

## 5. Scaling plan

- **Hosting decision (Dec 2026):** start on **Railway (Singapore) + Supabase Postgres (Singapore) + Cloudflare R2 for media + Cloudflare DNS**. This costs about $5–10/mo, rising to about $35/mo with Supabase Pro, and there is no server to manage. See `DEPLOY.md`, "Starter setup".
  - It is still **one Postgres database**, the same as before; Supabase is only the host. The app doesn't use Supabase Auth or its Data API.
  - Railway has no India region, so the app and the database sit together in Singapore.
  - The self-hosted Docker Compose setup in India remains the alternative, and moving between the two needs no code changes.
- **Alternative now:** one server in India (2 vCPU, 4 GB) with Docker Compose. Enough for the first few hundred salons.
- **Next:**
  - more app containers behind Caddy or a load balancer. Rate limits and job locks already live in Postgres, so instances share them.
  - Media moves to shared storage plus a CDN.
- **Then:**
  - managed Postgres in Mumbai (e.g. AWS RDS) by changing two connection strings;
  - read replicas for reports if needed.
- **Escape hatch:** because everything is keyed by `business_id`, a very large client (a chain) can be moved to its own database later without code changes.
- **WhatsApp:** providers are adapters behind a registry, so ChatSync can be replaced (Meta direct, WATI…) without downtime.

## 6. More business types later: reuse first

When the owner expands beyond salons, **reuse everything that can be reused**; add only a thin vertical pack. From `docs/platform/PLATFORM_PLAN.md`:

| Core concept | Salon | Restaurant / café | Bakery | Clinic |
|---|---|---|---|---|
| Catalogue item | Service / product | Menu item | Product / custom cake | Consultation / procedure |
| Staff | Stylist | Chef / waiter | Baker | Doctor / nurse |
| Booking | Appointment | Table reservation | Pre-order pickup slot | Appointment |
| Order | Bill | KOT + bill | Order | Invoice |

**Reusable as-is:**
- businesses, users, roles, flags;
- customers and consent;
- catalogue, pricing, offers (with minimums), billing, payments, GST;
- the loyalty, prepaid, package and membership ledger;
- bookings and requests, leads, feedback and complaints, reviews;
- outbox, automations, campaigns, segments;
- sites, templates, smart links (NFC/QR), media;
- reports and dashboards, Control Centre, bulk operations, approvals, audit;
- API/MCP;
- the whole WhatsApp engine (providers, inbox, bot engine, journeys, campaigns, hold-outs);
- the customer-app template system.

**Per vertical (the "pack"):**
- default menu and categories, wording, message templates, revisit intervals;
- bot intents and FAQs (the salon-type packs in the WhatsApp engine are the model for this);
- the few extra fields a vertical needs (e.g. a bakery's pickup date and cake notes, a restaurant's table).

**Suggested order** (owner may override by client count):
1. **Bakery** second (~85% reuse; birthdays and festive pre-orders fit retention perfectly).
2. **Clinic** (sensitive health data: keep clinical notes out at first).
3. **Café**.
4. **Restaurant** last: offer the growth layer next to their existing POS rather than replacing it.

**Future spin-offs to stay ready for:**
- local aggregator / discovery app;
- coalition loyalty across nearby businesses;
- cross-promotion between non-competing businesses (bridal salon ↔ bakery);
- gift cards;
- payments with a platform fee (through a licensed gateway only);
- benchmarks;
- white-label for other agencies;
- a self-serve SaaS tier.

The groundwork is already in the model: the agency level, person identity, ledger-based loyalty, a shared taxonomy, and structured hours, prices and ratings. Using network data beyond reporting needs customer consent and contract terms.

---

## 7. Document map

| Document | What it is |
|---|---|
| `docs/PROJECT_CONTEXT.md` | This file: intent, ethos, architecture, status, how to continue |
| `CLAUDE.md` | Short pointer file Claude Code reads automatically |
| `AGENTS.md` | Rules for AI agents using the API/MCP, plus coding rules (generated by `scripts/write-agents-md.ts`; edit the script, not the file) |
| `README.md` | Setup, environment variables, tests |
| `DEPLOY.md` | Production deployment, HTTPS, monitoring, backups |
| `docs/FINAL_SPEC.md` | The full feature list and decisions log for the core platform (MVP / P2 / P3 / Future) |
| `docs/UX_SPEC.md` | Screen-by-screen UX for every role |
| `docs/platform/PLATFORM_PLAN.md` | Platform reasoning: one database, verticals, spin-offs |
| `docs/salon-os/MVP_PLAN.md` | The salon workflow study |
| `docs/UI_TEMPLATES_SPEC.md` + `docs/UI_BUILD_STATUS.md` + `docs/ADDING_A_TEMPLATE.md` | Customer-app templates: brief, status, how to add one |
| `docs/WHATSAPP_SPEC.md` (rev 3) + `docs/WHATSAPP_BUILD_STATUS.md` | WhatsApp engine: agreed requirements, build status |
| `docs/SALON_ONBOARDING.md` | What to collect from each new salon; the go-live checklist |

## 8. Where things stand

### Core platform: built and tested
- **Tenancy and security:**
  - RLS isolation; roles and permissions; PIN switch at the counter;
  - API keys for agents and the WhatsApp system;
  - audit log, approvals, idempotency, dry-run;
  - shared rate limits.
- **Business setup:**
  - menu with variants, add-ons and "from" prices;
  - staff and commission; offers (salon-wide **minimum bill ₹500**, offers capped at **50%** of a bill, both changeable);
  - customer import (CSV and Excel).
- **Counter:**
  - customer lookup with badges; billing with GST switch; payments; edit, cancel and refund with reasons;
  - daily closing.
- **Loyalty and stored value:** points (with expiry) or stamps; prepaid cards; packages; memberships; family sharing. All on a ledger.
- **Bookings:** appointments, booking requests, advance payments, bridal/multi-person.
- **Growth:**
  - outbox with consent, quiet hours and daily caps;
  - automations (thank-you and review, revisit reminders, birthdays, festivals, low balance, expiry, win-back);
  - campaigns with segments, approval and attribution;
  - leads; feedback and complaints.
  - **Soft review routing:** happy customers are asked for a Google review. Unhappy ones reach the owner **and the VectorScale alert number** first, but still see a small Google link, because Google forbids hiding it.
- **Owner:** dashboard, daily summary, monthly impact report (web and PDF).
- **Sites and links:**
  - site engine with templates, themes and custom domains;
  - NFC/QR smart links and tap pages, printable QR PDF with an NFC guide.
- **Control Centre:** client health, bulk changes with preview and rollback, outbox monitor, keys, onboarding checklist.
- **Production kit:** Docker Compose, Caddy HTTPS, health checks, error alerts, backups and restore drills (`DEPLOY.md`).

### Customer app and staff app UI
See `docs/UI_BUILD_STATUS.md`, `docs/DESIGN_GUIDE.md` and `docs/ADDING_A_TEMPLATE.md`. In short:
- **Templates:** Blush (soft pink) and Orchid (violet), each with a fully changeable colour scheme. Colour contrast is checked automatically, so unreadable palettes are refused.
- **Customer features:** WhatsApp-code login, live slots, multi-service booking, stylist choice with ratings, and an animated loading screen per salon (Lottie).
- **Staff app:** rebuilt as an installable app (PWA) with the same design system and palette as the salon. The files are in `apps/server/static/staff/`.
- **Coming next:** more templates from the owner's designs. Final Indian photos come from the owner.

### WhatsApp engine
See `docs/WHATSAPP_BUILD_STATUS.md`. All 10 build steps of the spec are built and tested against a fake WhatsApp provider and a fake AI.
- The code is in `packages/core/src/wa`; the tables are in the `wa` schema of the same database.
- The provider adapters are fake, ChatSync and Meta direct, so there's no lock-in to one provider.
- The staff app has WhatsApp screens: **WhatsApp inbox, To call, WhatsApp settings, Simulator, Intake, Ops queue** (`apps/server/static/staff/whatsapp.js`).
- Section 3.4 of that document lists the spec parts that are only partly built, among them:
  - an in-chat marketing opt-in question;
  - DPDP delete-my-data and chat export;
  - connecting a number and syncing its WhatsApp profile by API;
  - a backup template when one is paused.

### Waiting on the owner
- **ChatSync** API key, plus the webhook format and signature. ChatSync confirmed it has a webhook, and it also has an MCP.
- The **Mode A** shared WhatsApp number.
- The **Grok** API key (`XAI_API_KEY`, `XAI_MODEL`).
- Submitting the message templates to Meta once a real number is connected.
- Hosting accounts: a Supabase project (Singapore), an R2 token and a public media domain, a Railway project (Singapore), Cloudflare DNS, the backup workflow secrets and the alert webhook (`DEPLOY.md` starter checklist). Also a short domain for printed links.
- 2–3 pilot salons (collect per `docs/SALON_ONBOARDING.md`).

### Known gaps / next steps
- The customer app's stylist picker should follow `stylists.mode` (off / balanced / promote). The booking backend already enforces it.
- The WhatsApp screens in the staff app work, but they are plainer than the redesigned screens and still use browser pop-ups for a few reasons. They should get the same design pass, using `ask()` sheets and the components in `DESIGN_GUIDE.md`.
- No app push notifications yet; WhatsApp voice notes are not transcribed.
- The staff app is functional but plain. A proper staff UI pass is still to come.
- From the spec, P2/P3 items not yet built:
  - online payments through a gateway;
  - offline billing;
  - inventory;
  - VectorScale's own client invoicing;
  - stylist logins.
- The real Dockerfile build was only tested with pre-installed packages (the cloud sandbox couldn't download). The first Railway deploy is that test, so watch its build log.

## 9. Running it on the laptop

**Requirements:** Node 22+, PostgreSQL 16, git. On Windows, use WSL2 (Ubuntu) or Docker Desktop. On macOS, use Homebrew (`brew install postgresql@16 node`) or Docker.

**Windows: recommended route, WSL2.** Every command in these docs is bash, and Claude Code, Postgres and Node behave as they do on the server.
1. In PowerShell as administrator, run `wsl --install -d Ubuntu`, then restart.
2. In the Ubuntu terminal:
   - `sudo apt update && sudo apt install -y git postgresql postgresql-contrib`
   - Install Node 22 via nvm: `curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash`, then `nvm install 22`.
   - Install Claude Code: `npm install -g @anthropic-ai/claude-code`.
3. Start Postgres with `sudo service postgresql start`. Run this after each Windows restart.
4. Run the `psql` lines below as `sudo -u postgres psql -c "..."`.
5. Clone into the Linux home folder (`~/vectorscale`), **not** `/mnt/c/...`. It's much faster there.
6. Open the folder in VS Code with `code .` (WSL extension), or run `claude` in that terminal.

Native Windows also works (Node, PostgreSQL and Git for Windows installers; `sharp` and `tsx` have Windows builds). Line endings are pinned to LF by `.gitattributes`. In that case, run `psql` from the PostgreSQL `bin` folder.

```bash
git clone https://github.com/techtwister007/q-safe-encr-2.git vectorscale
cd vectorscale
git checkout ccr-8e08834e-qyo7ux          # the merged branch with everything
npm install

# Postgres: create the roles and databases once
#   (with Docker instead: docker compose up -d db, then use the URLs from deploy/env.production.example)
psql -U postgres -c "CREATE ROLE vs_owner LOGIN PASSWORD 'vs' CREATEROLE;"
psql -U postgres -c "CREATE DATABASE vectorscale OWNER vs_owner;"
psql -U postgres -c "CREATE DATABASE vectorscale_test OWNER vs_owner;"

npm run migrate            # schema + restricted vs_app role (migrations run in file-name order)
npm run seed -- --reset    # demo agency, salons, 60 days of history; prints logins and API keys
npm run dev                # http://localhost:3000  (staff app at /app, demo site at /glamour-studio)

npm test                   # all tests (uses vectorscale_test; Postgres must be running)
npm run typecheck
```

- Demo logins are in `README.md`: owner `owner@glamour.in` / `owner1234`, admin `admin@vectorscale.in` / `admin1234`.
- The WhatsApp simulator is in the staff app's **Simulator** tab.
- To let Claude Code operate the app through MCP, see `README.md` → "AI agents (MCP)".
- ChatSync also offers its own MCP for read-only lookups. All changes still go through VectorScale's API, so consent, caps, approvals and the audit log always apply.

**If tests fail with `ECONNREFUSED 127.0.0.1:5432`**, Postgres isn't running. It's not a code problem.

**Migrations** run in file-name order and are recorded by name:
- `001`–`002`: core;
- `003_agency_alerts`, `003_customer_app`, `004_rename_blush`: one from each branch; different names, so both run;
- `005`–`017`: WhatsApp engine.

Number new migrations from `018`. Never edit a migration that has already run; add a new one.

## 10. Branch history

- `main`: the older encryption-demo project. Untouched.
- `ccr-8e08834e-qyo7ux`: the core platform. **Now the single merged branch with all three workstreams** (merged 5 Dec 2026; 277 tests pass).
- `rose-template`: the UI session's branch (Blush/Orchid). Merged in.
- `whatsapp-engine`: the WhatsApp session's branch. Merged in.

From here on, work from `ccr-8e08834e-qyo7ux`. Make a new branch for each new piece of work, as the owner prefers. Merging into `main` is the owner's call.
