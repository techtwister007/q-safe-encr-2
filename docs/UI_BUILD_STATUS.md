# UI build status and handover

Written for a fresh Claude Code session with no other context. Branch: `rose-template` (to be merged into `ccr-8e08834e-qyo7ux`).
Read `AGENTS.md` first (repo rules), then this file, then `docs/DESIGN_GUIDE.md` and `docs/ADDING_A_TEMPLATE.md`.

## 1. What the owner asked for, and why

The owner runs VectorScale, which sells subscription services to local businesses (salons first). Each client gets a customer app and website. In the owner's words and intent:

- **Templates chosen per client, each with a changeable colour scheme.** The agency picks a template per salon in the Control Centre and edits every colour. "I should have the feature to change the colour palette and loading screen etc."
- **Rounded corners everywhere, professional line icons, no emojis.** Lucide icons, self-hosted.
- **Subtle animation, respecting reduced motion, and a per-salon animated loading screen** (Lottie upload, with a logo or salon-name fallback).
- **Mobile app plus desktop site** from the same pages (installable PWA on the customer side).
- **Build one template, test it thoroughly, then the next.** Test protocol: `docs/UI_TEMPLATES_SPEC.md` section 8 (many viewports, palettes, layout and accessibility checks, look at every screenshot).
- **Match the reference images, not a "school project".** After the first Blush build the owner said it looked amateur next to their reference; it was restyled to match (soft rose, airy panels, reference layouts). "Do not repeat" this for later templates: build to the reference from the first build.
- **The service flow stays the same in every look.** Customers can pick several services in one booking. A template only changes how the app looks, not how it works.
- **Real photos, Indian context.** Demo photos are real licensed photos (not drawn art), and people in them should look Indian ("Keep indian"). English only. Prices in rupees (never $).
- **Staff apps (receptionist, owner, agency): simple, self-explanatory, mobile and desktop responsive PWA.** Each screen should tell the user what to do. They use the same look and palette engine as the customer templates.

## 2. What is built

### Customer app templates
- **Blush** (`ui_template: 'blush'`, site template `salon-blush`): soft rose, Poppins, 16px radius. Code: `apps/server/src/templates/blush/`.
- **Orchid** (`'orchid'`, `salon-orchid`): lavender and violet, gradient buttons, Plus Jakarta Sans, 22px radius, five-tab bar, experts, calendar and slots on one screen, ticket with barcode, client-side cart bar. Code: `apps/server/src/templates/orchid/`.
- Shared parts in `apps/server/src/templates/shared/` (`icons`, `format`, `tokens`, `parts`, `seo`). Registry and types: `templates/registry.ts`, `templates/types.ts`.
- Screens (both): tap page, loading screen, welcome, home, services (search, groups), service detail (options, add-ons), offers, gallery, reviews, about and hours, FAQ, login with WhatsApp code, stylist and time picking, booking summary, confirmed ticket, appointments (reschedule, cancel), profile (edit, history, card, points), bill page, card page, feedback, booking request. Mobile and desktop layouts.
- Served by `apps/server/src/customer-app.ts` and `customer-routes.ts`. Static assets: `apps/server/static/` (`app.js`, fonts, `vendor/lottie_light.min.js`, `demo/` photos, `templates/` thumbnails).

### Token and colour system
- Palette keys: `primary`, `primary_2` (Orchid gradient), `accent`, `background`, `surface`, `text`, `muted`. `packages/core/src/palette.js` derives the rest (`primary-soft`, `-deep`, `-strong`, `on-primary`, `on-primary-deep`, `primary-ink`, `accent-ink`, `border`, `surface-alt`, `focus`, `shadow`). It is also served to browsers at `/static/palette.js`.
- WCAG AA is enforced: `checkPalette`, `autoFixPalette`; publishing unreadable colours is refused.
- Site documents: `overrides.theme.colors` (null resets a colour), `content.splash {lottie_media_id, logo_media_id, background}`, `content.welcome`, `content.hero_image`, `content.gallery`, etc. Per-template stylesheet at `/static/t/<key>.css?v=hash`.
- Details: `docs/DESIGN_GUIDE.md`.

### Backend added (all in `packages/core`, routes via `route()` in `apps/server/src/routes.ts`)
- **Customer login with a WhatsApp code** (`customerAuth.ts`): transactional `login_otp` message through the outbox (hidden from staff), 90-day sessions, cookie `vsc_<bid12>`, rate limits.
- **Live slots and booking** (`availability.ts`): business hours, holidays, service durations, stylist or any-free-stylist, clash checks, flags `booking.min_notice_minutes`, `max_days_ahead`, `slot_minutes`, `online_auto_confirm`, `cancel_hours_before`, advisory locks per stylist and day.
- **Multi-service cart booking**: `cart=item:variant:addon+addon,item2` (max 6, no duplicates); one stylist does all services in sequence; staff must offer all of them. Customer reschedule and cancel.
- **Stylist choice with ratings** (`staffPublic.ts`): staff photos, specialities, ratings from feedback.
- **Payments switch**: `payments.online` flag, off by default (pay at the salon). A payment-method list is shown only when the flag is on and is currently inline in the summary screen.
- **Lottie upload and validation** (`lottie.ts`): up to 500 KB, no expressions, no outside images.
- Control Centre: template picker, bulk change kind `site_template`, palette check route `/site/palette/check`.
- Migrations `003_customer_app.sql`, `004_rename_blush.sql`.

### Staff app (new in this branch)
- `apps/server/static/staff/`: `staff.css` (design system), `core.js` (shell, navigation, theme, sheets, toasts, PWA), `reception.js`, `owner.js`, `agency.js`, `setup.js`, `look.js` (customer-app editor), `icons.svg`. `apps/server/src/ui.ts` serves the shell, manifest and service worker at `/app`.
- Roles: receptionist (Counter, Calendar, Inbox, Close day, Customers), owner (Today, Insights, Growth, Settings, Website, Customer app, plus counter screens), agency (All clients, bulk change with preview and rollback, approvals).
- The staff app takes its look and colours from the salon's customer app; each person can override on their device (Settings, My screen).
- Phone: bottom bar and "More" sheet. Tablet and desktop: left rail. Sheets for customer, bill, booking.

### Customer-app editor (Control Centre "Customer app" and staff `look` view)
Choose a look, edit every colour with live readability check, loading screen upload (Lottie or logo and background), welcome screen text and cover photo, live phone and desktop preview, Publish and Discard.

### Visual test runners and scripts
- `npm run visual` runs `scripts/visual.cjs` (customer templates). Options: `--out`, `--viewports`, `--modes default,reduced,pal-yellow,pal-plum,slow`, `--slug`, `--only`, `--template`. `scripts/contact-sheet.cjs` builds contact sheets. `scripts/seed-visual.ts` adds a long-content salon and a bare salon (plus a bare owner login `bare@example.in` / `bare1234`).
- `npm run visual:staff` runs `scripts/visual-staff.cjs` (roles x viewports x palettes, layout and axe checks). `node scripts/flow-staff.cjs [--viewport 1280x800]` does end-to-end staff jobs.
- `scripts/journey.cjs` walks one order through the whole lifecycle (agency, owner, customer, receptionist) and saves screenshots; `scripts/journey-book.cjs` builds the page; `scripts/journey-sheets.cjs` builds numbered sheets. Output in `docs/screenshots/journey/`.
- `npm run assets` regenerates fonts, Lucide icons and the Lottie player for the customer app; `npm run assets:staff` regenerates the staff icon sprite.

### Demo photos and licences
Real photos in `apps/server/static/demo/*.webp`, credited in `docs/IMAGE_CREDITS.md`. Staff 1 to 4 are Indian-looking Unsplash portraits; the bridal service photo is a Wikimedia Commons image (CC BY-SA 4.0, cropped from a small thumbnail so it is soft). Hero, other service and gallery photos are earlier mixed stock, not yet Indian-looking.

### Tests
`npm test` (166 tests at the time of writing; includes customer app, multi-service, bulk template change, staff shell and PWA files, trailing-slash redirect) and `npm run typecheck`.

## 3. What is left or imperfect

- **`stylists.mode` is not implemented in the customer app.** The WhatsApp engine (another session) now enforces `stylists.mode` (`off` / `balanced` / `promote`; balanced is the default and spreads bookings evenly). The customer app's stylist picker and the "any available stylist" choice must read that setting and behave the same way (for example, in `balanced` do not let the UI steer everyone to one stylist; in `promote` show the promoted stylist first). Check the flag names in the merged branch before wiring it.
- **More templates are coming.** The owner will supply more designs. Build each from the reference on the first pass.
- **Photos**: hero, service and gallery images are not yet Indian-looking; the bridal photo is low resolution. The owner plans to supply final photos from their laptop.
- **Payment-method list** screen only exists inline; build it properly when `payments.online` is turned on (no gateway is connected).
- **Install on a real phone** (PWA, both customer and staff) has not been tested on a device.
- **Control Centre editor** has no Playwright test of its own beyond the staff flow script (it checks the editor opens).
- Customer date inputs on the staff Calendar show a plain date button; other native date fields use the browser's own format.
- Known design choice, not a bug: the staff Counter shows no customer photos; the demo salon has sample data created by the seed (`npm run seed -- --reset`), and the flow scripts add rows (reseed to clean).
- Real WhatsApp delivery is outside this branch; in development the login code is shown on the login screen (`dev_code`).

## 4. Decisions and why

- **Rose renamed to Blush, Gilded replaced by Orchid.** The owner asked for better-sounding names and a violet second template based on their second reference image instead of the golden one. Migration `004_rename_blush.sql` moves existing sites from `salon-rose` to `salon-blush`.
- **Server-rendered HTML with a small progressive-enhancement script** (`static/app.js`) rather than a SPA: fast on cheap phones, works without JS for reading, simple per-template styling.
- **Tokens only, derived palette, enforced contrast**: so every salon can change colours safely and the owner never sees unreadable text.
- **Multi-service booking in the shared backend, not in a template**: the owner said service flow must not differ by look.
- **Staff app takes the salon's look** and shares the palette engine, so all screens feel like one product.
- **Plain-language settings**: the staff Settings, Rules tab shows switches and numbers instead of raw flag keys and JSON.
- **Reasons in sheets, not browser dialogs** (`ask()` in `core.js`) for discounts, cancellations, complaint resolution.
- **Bill**: prices marked "from" ask for the final price; services on the bill show above the picker; pay later and split payments are supported.

## 5. How to run and check it

```bash
npm install
service postgresql start            # if the database is not running
npm run migrate
npm run seed -- --reset             # demo agency, salons, 60 days of data; prints logins
npx tsx scripts/seed-visual.ts      # long-content and bare salons for the visual runs
npm run dev                         # http://localhost:3000  (staff app /app, customer site /glamour-studio)
npm test && npm run typecheck
npm run visual                      # customer templates; add --template salon-orchid, --modes default,reduced,pal-yellow,pal-plum,slow
npm run visual:staff                # staff app
node scripts/flow-staff.cjs         # end-to-end staff jobs (phone), --viewport 1280x800 for desktop
node scripts/journey.cjs --out docs/screenshots/journey   # whole lifecycle screenshots (reseed first)
```

Logins (demo seed): admin `admin@vectorscale.in / admin1234`, owner `owner@glamour.in / owner1234` (PIN 1111), reception `desk@glamour.in / desk1234` (PIN 2222). Bare owner (after `seed-visual`): `bare@example.in / bare1234`.

The **journey book** (interactive page: every step at phone, tablet and desktop, with a size switch and enlarge on tap) is exported in the repo at `docs/journey-book/index.html` (open it in a browser; its images are in `docs/journey-book/strip/`). It was also published as a private claude.ai artifact: https://claude.ai/artifact/A1gFvHYQa3J6t9p1ZiMTLY. To rebuild it after new captures: `node scripts/journey.cjs --out docs/screenshots/journey` then `node scripts/journey-book.cjs docs/screenshots/journey docs/journey-book`.

Look at: `docs/screenshots/blush/`, `docs/screenshots/orchid/`, `docs/screenshots/staff/`, and `docs/screenshots/journey/` (manifest and numbered steps). The journey book shows every step at phone, tablet and desktop.

Notes: the rate limit on logins can block repeated runs (reset with `update rate_limits set reset_at = now() - interval '1 minute'`). Postgres may need restarting after a worker restart.

## 6. Rules for whoever continues

- Follow `AGENTS.md`. Business logic in `packages/core`; every API route through `route()`; all data access inside `withTx(actor, ...)` (tenant isolation is enforced by Postgres RLS); use `ctx.now`, not `new Date()`, in core; run `npm test` and `npm run typecheck` before committing.
- **Add a template**: follow `docs/ADDING_A_TEMPLATE.md` (register in `templates/registry.ts`, provide default palette, presets, token labels, thumbnails, CSS, screens; then run the visual protocol). Use tokens only, never raw colours.
- **Do not break**: palette contrast checks and the publish refusal for unreadable colours; the multi-service cart URL format; the WhatsApp login code flow (`login_otp` is transactional and hidden from staff); the `payments.online` switch (off by default); reduced-motion support; self-hosted fonts, icons and the Lottie player (no CDN at runtime); the staff `VIEWS` / `NAV` registration pattern; the old demo files in the repo root (`app.py`, `index.html`, `list.txt`, `req.txt`) are untouched and unrelated.
- Keep rounded corners, Lucide line icons, no emojis, rupee prices, English only.
- Never use AI model names in code or commit messages.
- After UI changes, run the visual scripts and look at the screenshots, then fix and repeat.
