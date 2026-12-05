# Adding a customer-app template

A template is the **look** of a salon's customer app and website: layout, components and CSS. Colours are not part of the
code: they are design tokens that the agency can change per salon. Adding template N must not mean editing any other
template. Blush (`apps/server/src/templates/blush/`) is the reference implementation; copy it.

## 1. What is shared and what is yours

| Shared (do not copy) | Yours (in `templates/<key>/`) |
|---|---|
| `shared/icons.ts`: Lucide icons as an inline sprite (`icon('name')`) | `styles.ts`: the whole stylesheet, tokens only |
| `shared/tokens.ts`: palette to CSS variables, derived colours, auto-fix | `screens.ts`, `pages.ts`: the HTML of each screen |
| `shared/format.ts`: `esc`, `rs` (₹, Indian grouping), dates, price labels | `shell.ts`: the document, top bar / bottom nav, loading screen |
| `static/app.js`: all behaviour, opt-in with `data-*` attributes | `index.ts`: the registry entry (name, palette, presets, tokens) |
| Backend: login, slots, booking, quotes, ratings | |

Behaviour (OTP login, slot picker, confirm booking, cancel, consent switch, filters, desktop booking sheet) is already in
`static/app.js`. Reuse the data attributes (`data-login`, `data-time-form`, `data-confirm-booking`, `data-cancel`,
`data-book`, `data-services`, `data-detail`, ...) and the same form field names; look at the Blush markup.

## 2. Steps

1. Create `apps/server/src/templates/<key>/` with `index.ts`, `styles.ts`, `screens.ts`, `pages.ts`, `shell.ts`.
2. In `index.ts` export a `TemplateDef` (see `templates/types.ts`):
   - `key`, `siteTemplateKey` (e.g. `salon-<key>`), `name`, `description`;
   - `defaultPalette`: the colours of the design; `presets`: a few alternative palettes;
   - `tokens`: the editable colours the Control Centre shows (`primary`, `accent`, `background`, `surface`, `text`, `muted`, plus extras);
   - `fonts`, `screens`, `sections`, `thumbnails`, and `module: { css, screens, shell }`.
3. Register it in `templates/registry.ts` (one line in `UI_TEMPLATES`).
4. Add its `site_templates` row to the vertical: in `packages/core/src/verticals/salon.ts` add a template object whose
   `config` contains `ui_template: '<key>'`, `theme.colors` (same as `defaultPalette`) and the website `sections`.
   `bootstrapPlatform` inserts it for new databases and existing ones on the next bootstrap. Optional `contrast_rules`
   in the config replace the default WCAG pairs (`[foreground token, background token, minimum ratio, label]`).
5. Self-host any new font as WOFF2 under `apps/server/static/fonts/` (OFL or similar licence; no CDN) and add its licence file.
   New icons: add the Lucide name to `scripts/build-assets.mjs` and run `npm run assets`.
6. Add preview images `apps/server/static/templates/<key>-mobile.webp` and `-desktop.webp` (take them from the visual run).

## 2b. How the two existing templates are built

- **Blush** (`templates/blush/`) is the full reference: its own stylesheet, markup for every screen and its own shell.
- **Orchid** (`templates/orchid/`) shows the shortcut: it keeps the Blush *markup* for screens that only need a different
  look (appointments, profile, offers, bill, ...), writes its own markup where the layout differs (home, services grid,
  experts and time on one screen, ticket) and ships its own stylesheet (`base.ts` is a copy of the structural CSS, `styles.ts`
  is the look). A new template can do the same, or write every screen itself.
- Small shared building blocks (media, avatar, cart block, step bar) live in `templates/shared/parts.ts`.
- A screen may return `{ redirect: url }` (Orchid sends `/book/stylist` to the combined experts-and-time page).
- **Several services in one booking** is part of the flow, not of the look. Links carry `cart=item:variant:addon+addon,item2`
  (`core.parseCart` / `cartToString`); `x.cartView` gives the rows, the remove links and the "add another" link. Blush adds
  services through the URL; Orchid also has a "+" button that keeps the choice in the browser (`data-cart-add`, `#cartbar`).

## 3. Rules

- **Tokens only.** No hard-coded brand colours in CSS. Use `--primary`, `--primary-soft`, `--primary-strong`, `--primary-ink`
  (primary used as text), `--on-primary` (text on primary, auto white or dark), `--accent`, `--accent-ink`, `--on-accent`,
  `--background`, `--surface`, `--surface-alt`, `--text`, `--muted`, `--border`, `--focus`, `--shadow-rgb`.
  Extra colours (Gilded: `hero_dark`, `gold_from`, `gold_to`) are listed in `tokens` and appear as `--hero-dark` etc.
- **Rounded everything**, from radius tokens. **No emojis**: icons are Lucide only. **₹ never `$`**, English only.
- **Motion**: 150-300 ms, ease-out, transform and opacity only, and respect `prefers-reduced-motion` (use `--mv`, which is
  `0px` when motion is reduced; keep fades).
- **Accessibility**: tap targets at least 44 px, visible focus, a label on every input, AA contrast, usable at 200% zoom.
- Pages stay **server-rendered** (SEO, JSON-LD and the sitemap come from the shell and the routes); `app.js` only enhances.
- Phones get the app layout (bottom tab bar), `min-width: 1024px` gets the website layout in the same style, with the
  booking flow in a side sheet (`.bsheet`, an iframe of the same pages with `?embed=1`).

## 4. Required screens (`screens` keys)

`welcome`, `home`, `login`, `services`, `service`, `stylist` (may redirect), `time`, `summary`, `confirmed`, `appointments`, `profile`,
`profileEdit`, `history`, `offers`, `gallery`, `reviews`, `faq`, `about`, `message`, `offline`, plus the simple pages
`tap`, `card`, `cardRequest`, `bill`, `feedback`, `requestForm`. Each receives `PageData` (`p.d` = `publicSiteData`,
`p.customer`, `p.flags`, `p.x` = screen data prepared by `customer-app.ts`) and returns `{ title, body, nav, ... }`.
Handle the empty states: no photos, no offers, no staff photos, long names, 60+ services, a closed day, no slots left,
a holiday, logged out, network error.

## 5. Test

```bash
npm test                      # includes the registry check: every required screen exists for every template
npm run typecheck
npm run dev                   # in one terminal (after npm run seed -- --reset)
npm run visual                # Playwright: every screen, viewports, palettes, layout checks, axe
node scripts/visual.cjs --viewports 390x844,1280x800 --modes default,reduced,pal-yellow --only home,time
```

The runner fails on horizontal scroll, clipped text, overlapping interactive elements, tap targets under 40 px, content
hidden under the fixed bars, console errors, failed requests and serious or critical axe issues. Then look at the
screenshots yourself (`test-results/visual/...`) and fix what the checks cannot see. Save a contact sheet of the key
screens under `docs/screenshots/<key>/`.

The shared design rules (tokens, components, palette engine, checklist) are in `docs/DESIGN_GUIDE.md`. Current status and open items: `docs/UI_BUILD_STATUS.md`.
