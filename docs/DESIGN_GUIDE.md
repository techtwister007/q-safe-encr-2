# VectorScale design guide

One visual language for **everything a person sees**: the customer app templates (Blush, Orchid) and the staff app
(receptionist, owner, agency). Build any new page from this guide and it will fit, in any palette.

Rules in one line: **tokens only, rounded, Lucide line icons, plain words, one main action per screen, every colour changeable.**

## 1. Principles

1. **Tokens, never colours.** No hex value in a component. Every colour is a CSS custom property derived from a small
   palette. Change the palette and the whole product follows.
2. **Say what to do.** Every screen answers: what needs me now (banner/badge), what is the one main action (one filled
   button), and what do I do when it is empty (empty state with the next step).
3. **Rounded and calm.** Cards 16–22 px radius, controls fully rounded or 12 px, soft shadows tinted with the primary
   colour, generous space. No hard borders except 1 px `--border`.
4. **Icons are Lucide line icons**, self-hosted, 1.75 stroke, `currentColor`. Never emojis. Icon + word on every action;
   icon-only only for close, back, search.
5. **Plain English.** Verbs for buttons ("Save bill", not "Submit"). Numbers: ₹1,23,450 (Indian grouping, never `$`),
   dates "Thu 4 Dec", times 12-hour.
6. **Motion is subtle** (150–250 ms, ease-out) and switched off by `prefers-reduced-motion` (`--mv: 0`).
7. **Touch first.** Targets ≥ 44 px (48 px on the counter), text ≥ 16 px on inputs, thumb-zone primary action on phones.
8. **Accessible by default.** WCAG AA contrast (checked by the palette engine, not by eye), visible focus ring,
   status = colour + icon + word, labels on every field.

## 2. Palette (flexible per salon)

A palette is 6–7 colours. Only these are ever edited by a person:

| Key | Meaning | Blush | Orchid |
|---|---|---|---|
| `primary` | Brand colour: buttons, active tab, highlights | `#D9777B` | `#7C4DDB` |
| `primary_2` | Optional second stop for gradients (Orchid) | – | `#A178F5` |
| `accent` | Small highlights: badges, offers, stars | `#C2185B` | `#D6409F` |
| `background` | Page background | `#FDF2F2` | `#EEEBFB` |
| `surface` | Cards and sheets | `#FFFFFF` | `#FFFFFF` |
| `text` | Body text | `#2B2224` | `#1E1B3A` |
| `muted` | Secondary text | `#766C6E` | `#625F85` |

The palette engine (`packages/core/src/palette.js`, also served to the browser at `/static/palette.js`) turns that into the
full token set, the same way for customer templates and the staff app:

`--primary-soft`, `--primary-deep`, `--primary-strong`, `--on-primary`, `--on-primary-deep`, `--primary-ink`,
`--accent-ink`, `--on-accent`, `--border`, `--surface-alt`, `--focus`, `--shadow`.

- Text on a primary fill uses `--on-primary` (white or dark, whichever passes).
- Small coloured text uses `--primary-ink` / `--accent-ink` (guaranteed 4.5:1 on surface).
- `checkPalette` reports every failing pair; `autoFixPalette` repairs it; publishing an unreadable palette is refused.
- A light primary (yellow) is fine: the engine flips to dark text automatically.

**Fixed status colours** (same in every palette, so staff learn them once):

| Status | Token | Icon | Used for |
|---|---|---|---|
| Done / paid / good | `--ok` / `--ok-soft` | `circle-check` | paid, confirmed, closed |
| Needs action / pending | `--warn` / `--warn-soft` | `clock` | pending payment, unconfirmed |
| Problem / overdue | `--bad` / `--bad-soft` | `triangle-alert` | complaint, due, no-show |
| Info | `--info` / `--info-soft` | `info` | tips, notes |
| Inactive | `--muted` | `circle` | closed, archived |

## 3. Foundations

| Thing | Value |
|---|---|
| Fonts | Blush: Poppins. Orchid: Plus Jakarta Sans. Staff app: follows the chosen look. Self-hosted. |
| Type scale | 12 caption · 14 small · 16 body · 18 lead · 22 title · 28 screen title · 34 big number |
| Spacing | 4-pt grid: 4 8 12 16 24 32 48 |
| Radius | `--r-sm` 10 · `--r-md` 14 · `--r-card` 16 (Blush) / 22 (Orchid) · pills 999 |
| Shadow | `0 6px 24px rgb(var(--shadow-rgb) / .10)`; one level only |
| Breakpoints | phone < 768 · tablet 768–1279 · desktop ≥ 1280 |
| Motion | `--mv` 1 or 0; fade/slide 200 ms; View Transitions between screens where supported |

**Looks.** A *look* is only a different default palette, font and radius over the same components. Today: Blush (soft rose,
Poppins, 16 px) and Orchid (violet gradient, Jakarta, 22 px). A new look is a new set of token defaults. Components are
not copied.

## 4. Components (staff app; customer templates use the same names)

| Component | Class | Notes |
|---|---|---|
| Button | `.btn` (filled), `.btn.soft`, `.btn.ghost`, `.btn.bad` | One filled button per screen/sheet. 44 px min. |
| Icon button | `.ibtn` | Needs `aria-label`. |
| Field | `.field` > `label` + `input/select/textarea` + `.hint` | Right keyboard (`inputmode`), error text under the field. |
| Chip | `.chip`, `.chip.on` | Filters, quick picks. |
| Badge | `.badge.ok/.warn/.bad/.info` | Always icon + word. |
| Card | `.card` | Surface, radius, soft shadow. |
| Stat tile | `.stat` | Label, big number, small delta. |
| List row | `.row-item` | Avatar/icon, title, subtitle, trailing value/action; whole row tappable. |
| Sheet | `sheet(title, html)` | Bottom sheet on phone, side panel on desktop. Max two deep. |
| Empty state | `empty(icon, title, text, action)` | Always says the next step. |
| Banner | `.banner.warn/.bad/.info/.ok` | What needs attention, top of screen. |
| Toast | `toast(msg, {undo})` | Undo for 30 s on reversible actions. |
| Skeleton | `.skel` | Shown while loading; never a bare spinner. |
| Tabs / segmented | `.seg` | Period switches (Today / 7 days / Month). |
| Stepper | `.steps` | Multi-step jobs (bill: Services → Pay → Done). |
| Table | `.tbl` | Becomes stacked cards below 768 px (`data-label` on cells). |

## 5. Layout patterns

- **Phone:** one column, 16 px gutters, bottom navigation (max 5), main action bar above it, sheets slide up.
- **Tablet / desktop:** left rail with icons + words, content max 1200 px, two panes where a task has a list and a detail
  (Counter: customers/queue | bill; Calendar: day | booking).
- **Page anatomy:** title row → attention banner → primary content → secondary content. Nothing important below the fold on a phone.
- **Forms:** one column, labels above, group with cards, sticky save bar on phones.
- **Destructive or money actions:** reversible ones save instantly with Undo; refunds, cancellations and balance
  corrections ask for a reason in a sheet, never a plain "Are you sure?".

## 6. Adding a page or a new template

**Staff page**

1. Add a view in `apps/server/static/staff/<area>.js`: `VIEWS.name = async (m) => { … }`, return markup built from the components above.
2. Add it to `NAV` in `core.js` with an icon, a label, the roles that see it and (optionally) a badge count.
3. Use only tokens. Provide a loading skeleton, an empty state and an error state.
4. Run `npm run visual:staff` (screens at 360/390/768/1280/1440, default + two custom palettes) and fix every finding.

**Customer template** — see `docs/ADDING_A_TEMPLATE.md`. The token names, components and rules in this guide are the contract.

**Checklist for any new screen**

- [ ] No hard-coded colour, font or radius
- [ ] Works at 360 px and 1440 px
- [ ] One obvious main action; empty state says what to do next
- [ ] Buttons are verbs; icons are Lucide; no emojis; ₹ never $
- [ ] Contrast passes in the default palette and a custom one (try yellow)
- [ ] Respects reduced motion; focus ring visible; tap targets ≥ 44 px

## 7. Staff app map

| Role | Phone bottom bar | More / rail |
|---|---|---|
| Receptionist | Counter, Calendar, Inbox, Close day, Customers | – |
| Owner | Today, Counter, Calendar, Inbox, More | Insights, Customers, Growth, Close day, Settings, Website, Customer app |
| Agency | All clients, Today, Counter, Calendar, More | the owner screens for the salon you open |

Jobs and where they start:

- *Make a bill*: Counter → Walk-in bill, or find the customer → Start bill. Pick services, stylist, how they pay, Save.
- *Book someone*: Counter or Calendar → Book. Several services at once are fine.
- *Customer arrived*: Counter ("Today at the salon") or Calendar → Arrived → Bill.
- *Close the day*: Close day → count the cash → Close. The owner gets the summary.
- *Approve a discount or campaign*: Today (owner) shows what is waiting, with Approve / Reject.
- *Change many salons*: All clients → tick salons → Change selected salons → Preview → Apply (roll back from the list).

The staff app takes its colours from the salon's own customer app (Blush or Orchid, including custom colours). A person can
override that on their device under Settings → My screen. It uses the same palette engine, so every pairing stays readable.

Checks: `npm run visual:staff` (all roles, 5 sizes, default / yellow / Orchid palettes, layout + axe) and
`node scripts/flow-staff.cjs` (bill, book, close the day, settings, campaigns, bulk change on phone and desktop).
