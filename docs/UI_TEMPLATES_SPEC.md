# Customer app UI templates: requirements and build plan

Status: requirements agreed with the owner of VectorScale. Build **template 1 (Rose)** first, test it thoroughly and stop for review. Build **template 2 (Gilded)** only after approval. More templates will follow, so the system must make adding one routine.

> **Update (owner decision):** template 1 is now called **Blush** (formerly "Rose"). The gold **Gilded** template (template 2) is **dropped and replaced by Orchid**, a violet template based on a different reference (lavender, gradient buttons, photo-led cards). Both templates share one flow: customers can book **several services in one visit**; a template only changes how the app looks, never how it works. Sections below that say "Rose" mean Blush; "Gilded" means Orchid.

## 1. What we are building

Each salon's **customer-facing app** gets a choice of visual templates. This is what the salon's own customers use: the installable branded PWA and the public website at `vectorscale.in/<slug>` or a custom domain.

- The VectorScale agency picks a template per salon in the Control Centre.
- Every template ships with a **default colour scheme**. The agency can change the colours per salon without touching layout or code.
- Out of scope: the staff counter app, the calendar, the owner dashboard and the Control Centre itself. They keep one neutral design, polished separately later.

### Agreed decisions
| Topic | Decision |
|---|---|
| Scope | Customer app only |
| Features | Add customer login (WhatsApp OTP), live slot booking and stylist choice so the screens work for real. Payment is **"Pay at salon"** for now; the online-payment step exists in the UI behind a switch that stays off. |
| Loading screen | Each salon can upload an animated logo as **Lottie JSON**. Without one, its static logo shows with a gentle animation. |
| Large screens | Phones get the app layout. Desktop gets a wide **website layout in the same style**, not a phone frame. |
| Language / currency | English only; prices in ₹ with Indian digit grouping (₹2,31,899). Never `$`. |

## 2. The two reference designs (described, not copied)

The owner shared two published design mockups as **style references**. Do not reproduce them screen for screen. Never use their photos, illustrations or brand names; the repository is public. Capture the aesthetic only.

### Template 1: "Rose" (default palette = the pink reference)
- **Mood:** soft, warm, feminine, airy. Blush-pink backgrounds, white cards, a dusty-rose primary, generous white space, large rounded corners.
- **Default colours** (approximate; tune by eye):

  | Role | Colour |
  |---|---|
  | primary | `#D9777B` (dusty rose) |
  | primary-soft | `#F6DCDD` |
  | background | `#FDF2F2` |
  | surface | `#FFFFFF` |
  | text | `#2B2224` |
  | muted | `#8E8486` |
  | accent | `#C2185B` (small highlights) |

  The splash/welcome screen uses a dark photo background with white text and a rose highlight word.
- **Type:** a geometric sans in the Poppins style, self-hosted. Headings 600, body 400. The headline can mix colours: "Look Good, Feel **Beautiful**" with the last word in primary.
- **Shapes:**
  - card radius about 16px;
  - full-width CTA buttons, about 52px tall, radius about 12px;
  - small "Book" pill buttons on list rows;
  - icon tiles in soft-primary circles;
  - very soft shadows (a large blur at low opacity).
- **Screens shown in the reference:**
  - full-bleed photo welcome with a headline and "Book Appointment" button (arrow in a circle) and an "Explore services" link;
  - login / sign-up segmented tabs;
  - home: "Hi, Name", search with a primary search button, "Popular services" horizontal cards with icon, price and a small Book button, a "Special offers" banner card with a photo, "Upcoming appointment", and a bottom tab bar (Home, Appointments, Explore, Profile) with the active tab in primary;
  - service list with thumbnail, name, subtitle, price and Book button;
  - service detail with a large photo, price on the right, an icon row (duration, staff level, product grade), "About this service" and a full-width "Book now";
  - "Select staff" cards with photo, title, star rating, review count, specialities and a selection radio;
  - "Booking summary" with service, stylist, date/time, location, price breakdown, payment method and "Confirm booking";
  - payment method list;
  - a booking-confirmed screen with a soft confetti-style animation;
  - a profile menu list with icons.

### Template 2: "Gilded" (default palette = the gold reference)
- **Mood:** premium and glamorous. Deep charcoal/black hero areas with gold-gradient accents and decorative soft gold "bubbles" (circles at varying opacity); warm cream surfaces elsewhere; orange-gold CTAs.
- **Default colours** (approximate):

  | Role | Colour |
  |---|---|
  | primary | `#D98A2B` (orange gold) |
  | gold gradient | `#B8862F` → `#E9C46A` |
  | background | `#FFFBF4` |
  | surface | `#FFFFFF` |
  | hero-dark | `#161616` |
  | text | `#1E1A16` |
  | muted | `#8A7F72` |
  | primary-soft | `#FBEBD6` |

- **Type:** a high-contrast serif in gold (Playfair Display / Cormorant style) for display headings, with a clean sans for body. Both self-hosted.
- **Shapes:**
  - card radius about 16–20px;
  - floating rounded bottom nav bar in primary with white icons;
  - image-first service grid (2 columns, photo card with name, price and a rating chip);
  - circular portrait framed in white on top of a cover photo;
  - month calendar in a soft-primary header pill with chevrons, today ringed and dots under days with availability;
  - "Available slots" as rounded chips, the selected one filled with primary.
- **Screens shown:**
  - splash with a serif gold title on black with bubbles and a circular photo;
  - grid listing with search bar;
  - service/booking detail with calendar, slots and "Book your appointment".
- Gilded must cover the same full screen list as Rose (section 4); only the look differs.

## 3. Template and colour system

### 3.1 Template = layout and components; colour scheme = tokens
- Template code lives in `apps/server/src/templates/<key>/`. It holds the layout, components and CSS, and uses **only design tokens** (CSS custom properties); never hard-coded brand colours.
- Each template is registered in a template registry with:
  - its key and name;
  - its default palette;
  - its fonts;
  - which optional sections and screens it supports;
  - preview thumbnails.
- Each template also has a row in `site_templates` (vertical `salon`) via the vertical's `siteTemplates`, so the existing picker, publish and rollback keep working. Keep the existing templates (`salon-luxe`, `salon-bold`, `bridal-studio`) working, or map them onto the new system.
- A salon's choice and colour overrides use the existing site document: `overrides.theme.colors`, publish/rollback and versions. Setting a colour to `null` returns it to the template default, as today.

### 3.2 Colour tokens
- **Editable per salon:** `primary`, `accent`, `background`, `surface`, `text`, `muted`, plus template extras (Gilded: `hero_dark`, `gold_from`, `gold_to`).
- **Derived automatically** (CSS `color-mix()` / OKLCH, with a fallback): `primary-soft`, `primary-strong` (hover/pressed), `on-primary` (white or dark, whichever passes contrast), borders, shadows and focus ring.
- **Contrast:** when the agency saves a palette, check it against WCAG AA (4.5:1 for text, 3:1 for large text and icons). Show warnings and an "auto-fix" that nudges lightness. Never silently publish unreadable text.
- **Control Centre colour editor:**
  - pickers for each token;
  - "Reset to template default";
  - a few preset palettes per template;
  - a **live preview** of the selected template in a phone frame and a desktop frame, updating as colours change.

### 3.3 Adding future templates
Write `docs/ADDING_A_TEMPLATE.md`: the folder structure, the registry entry, token list, required screens and the test command. Adding template N must not mean editing other templates.

## 4. Screens (both templates, mobile first)

All screens use real data from the existing core services.

1. **Loading screen (per salon).**
   - Shows the salon's Lottie animation if uploaded; otherwise the static logo (or the salon name in the heading font) with a subtle scale/opacity "breathe".
   - Background uses the template's splash style (Rose: blush or primary gradient; Gilded: dark with gold bubbles).
   - Show it **only** on the first launch of the installed PWA and on the first visit in a browser session.
   - Minimum display 600ms (no flash); dismiss as soon as the app is ready, maximum 2.5s.
   - Never block repeat navigation or Google visitors on every page.
   - The Lottie player loads lazily on this screen only.
2. **Welcome.** Hero photo (the salon's own), editable headline with a highlight word, editable subline, "Book appointment" CTA and "Explore services".
3. **Login / sign-up (customer accounts, new).**
   - Phone number → OTP via WhatsApp → name and optional birthday for new customers → logged in.
   - Shows the consent wording for WhatsApp messages.
   - "Continue without login" lets people browse; booking requires login or a verified phone.
4. **Home.**
   - Greeting (name if logged in) and service search.
   - Popular services: the most-booked items, falling back to sort order.
   - Special offers: offers with `show_on_site`.
   - Upcoming appointment card when logged in.
   - Membership / prepaid teaser.
   - Bottom tab bar: Home, Appointments, Services, Profile.
5. **Services / Explore.** Category chips, search, list or grid per template, a "from" price when variants exist, a Book button on each row.
6. **Service detail.**
   - Photo, name, price (variant-aware: "from ₹…"), duration, description.
   - Variant picker (e.g. hair length, stylist level), add-ons.
   - Member price shown when logged in and a member.
   - "Book now".
7. **Select stylist (new).**
   - Active staff who can perform the service: photo, level (junior/senior/director), specialities, rating average and count from customer feedback.
   - "Any available stylist" as the first option.
8. **Date and time slot (new).** Month calendar with available days marked; slot chips for the chosen day; slots respect everything listed in 5.2.
9. **Booking summary.**
   - Service, stylist, date/time, salon address with a map link.
   - Price breakdown from the existing pricing engine: subtotal, member discount, offer code, GST when on, total.
   - Payment method: "Pay at salon (cash / UPI / card)". The online option is hidden while `payments.online` is off.
   - "Confirm booking".
10. **Booking confirmed.** Subtle success animation, details, "Add to calendar" (.ics), "You'll get a WhatsApp reminder", and an option to book another.
11. **My appointments.** Upcoming and past; cancel or reschedule within the salon's policy; "Book again" on past visits.
12. **Profile.**
    - Name, phone, birthday/anniversary.
    - **My card:** loyalty points and their value, prepaid balance, package sessions left, membership with expiry. This reuses the card data.
    - Visit history with bill links.
    - WhatsApp messages on/off (consent).
    - Logout.
13. **Offers, gallery, reviews, about / hours / map / contact, FAQ:** the existing site sections restyled.
14. **Existing public pages restyled in the salon's template:** the tap page `/t/:code`, `/book` (becomes the new flow), card `/c/:token`, bill `/bill/:token` and feedback `/f/:token`.

**Desktop website layout (same template look):**
- hero with headline and CTA;
- services grid with prices;
- team;
- offers, gallery and reviews;
- map and hours;
- a booking panel that opens the same booking flow in a side sheet or modal;
- header nav and footer, including "Crafted by VectorScale" behind its existing switch.

Keep SEO: server-rendered HTML, JSON-LD and the sitemap already present.

**Empty and edge states for every screen:**
- no photos uploaded (tasteful placeholders: gradients or shapes in the palette, never stock faces);
- no offers, no staff photos;
- very long service and salon names;
- 60+ services;
- a closed day, no slots left, a holiday;
- logged out;
- network error and retry.

## 5. New backend features (API-first)

Every new feature needs:
- a core service in `packages/core` with permission checks and RLS;
- routes through `route()` in `apps/server/src/routes.ts`, so they appear in OpenAPI and MCP where useful;
- `ctx.now` used throughout, so tests can time-travel;
- tests.

### 5.1 Customer login by WhatsApp OTP
- New tables: `customer_otps` (phone, business, hashed code, expires in 5 min, attempts ≤ 5) and `customer_sessions` (token hash, customer, business, expiry 90 days). Both under RLS.
- The OTP goes out through the existing **outbox** as a transactional message type `login_otp`:
  - it ignores promotional caps and quiet hours;
  - the WhatsApp system delivers it;
  - it must be added to the message-type list and the AGENTS/README docs.
- Rate limits: per phone (3 per 10 min) and per IP, using the shared Postgres limiter.
- Login finds or creates the customer by phone within that business, and records consent if they tick it.
- Cookie scoped to the salon: httpOnly, SameSite=Lax, Secure in production.
- Dev mode (no WhatsApp system): when `NODE_ENV !== 'production'`, log the OTP to the server console and show a small "dev code" hint, so testing works locally.

### 5.2 Availability and slot booking
- Slots are computed from:
  - business hours (`profile.hours`);
  - the service's duration, including variant and add-ons;
  - stylist assignment: the stylist chosen, or any stylist free for that slot;
  - existing bookings (confirmed, arrived, requested);
  - lead time (`booking.min_notice_minutes`, default 60) and horizon (`booking.max_days_ahead`, default 30);
  - slot step (`booking.slot_minutes`, default 30).
- Concurrency: booking a slot must be safe against double booking. Re-check inside the transaction with a row lock or advisory lock per business + stylist + day.
- Customer bookings are `confirmed` when the switch `booking.online_auto_confirm` is on (default on); otherwise `requested`, which goes to the inbox as today.
- Customers may cancel or reschedule until `booking.cancel_hours_before` (default 3).
- Existing confirmation and reminder messages keep working.
- Staff gain optional public fields: photo, specialities and "services they do". Default: all services.
- Staff rating: average and count of customer feedback linked to bills where they served. Hide it until at least 3 ratings exist.

### 5.3 Payment
- The UI has a payment-method step. Only "Pay at salon" is active.
- The switch `payments.online` (default off) prepares for a gateway later. No gateway integration now.

### 5.4 Loading screen assets
- The media upload accepts `application/json` Lottie files:
  - at most 500 KB;
  - must parse as JSON;
  - must have Lottie keys (`v`, `fr`, `layers`);
  - must contain no expressions or external asset URLs. Reject `"x"` expression fields or sanitise them, because Lottie expressions can run code.
- Stored per salon in the site document, e.g. `content.splash: { lottie_media_id, logo_media_id, background }`.
- The Control Centre has an upload with a preview of the loading screen.

## 6. Look and feel rules (both templates)
- **Rounded everything:** cards, buttons, inputs, chips, images, sheets and the bottom nav. Radius comes from template tokens.
- **Icons:** one professional line-icon set, **Lucide** (ISC licence), served as an inline SVG sprite and self-hosted. **No emojis anywhere**: not in UI text, buttons, empty states or code-generated labels. Consistent stroke width and 20–24px sizes.
- **Fonts:** self-hosted WOFF2 (Open Font License). No Google Fonts CDN at runtime.
- **Subtle animation everywhere it helps:**
  - page and screen transitions (View Transitions API where supported, fade/slide fallback);
  - list items and cards easing in with a small stagger;
  - button press scale (0.97);
  - bottom-nav active-indicator slide;
  - bottom sheets sliding up;
  - skeleton shimmer while loading;
  - slot-chip selection;
  - a success check / soft confetti on booking.
- Animation rules: 150–300ms, ease-out, only transform/opacity, never janky. Respect `prefers-reduced-motion` (turn movement off, keep fades).
- **Accessibility:**
  - tap targets ≥ 44px;
  - visible focus rings;
  - labels on every input;
  - contrast AA;
  - works at 200% text zoom without overlap.
- **Performance budget:**
  - critical CSS + JS ≤ 150 KB gzipped, excluding images and the lazily loaded Lottie player;
  - LCP < 2.5s on a mid-range Android over 4G;
  - images use the existing WebP `srcset`;
  - the app must feel fast on budget phones.
- **Tech approach:**
  - server-rendered HTML (Hono), progressively enhanced with small vanilla JS modules or web components;
  - no heavy SPA framework, unless a strong reason is documented;
  - the PWA manifest and service worker (offline shell and cached assets) use the salon's name, icons and theme colour.

## 7. Control Centre additions (agency)
- **Template picker:** cards with a thumbnail per template and "Preview" / "Apply" (to the draft, then publish).
- **Colour scheme editor:** see 3.2.
- **Loading screen:** Lottie and logo upload with a live preview.
- **Bulk operations:** "apply template X with palette Y to filtered salons" through the existing preview/apply/rollback flow.

## 8. Testing protocol (do this before calling a template done)
1. **Automated tests:** unit and API tests for OTP login, slots (hours, durations, clashes, lead time, horizon, closed days, concurrency), booking create/cancel/reschedule, staff rating, Lottie validation and palette contrast. All existing tests stay green and the type check is clean.
2. **Playwright visual run** of every screen and state from section 4, at:
   - 360×640 (budget Android);
   - 375×667;
   - 390×844;
   - 412×915;
   - 768×1024;
   - 1280×800;
   - 1440×900.

   Repeat with:
   - the default palette;
   - two custom palettes, one with a light/yellow primary to test automatic contrast;
   - long-content seed data;
   - empty data (no photos, no offers);
   - reduced motion;
   - throttled "slow 4G" so the loading screen and skeletons appear.
3. **Automated layout checks** on every screenshot run:
   - no horizontal scroll (`document.documentElement.scrollWidth > innerWidth`);
   - no clipped text (elements with `scrollWidth > clientWidth` and no ellipsis intended);
   - no overlapping interactive elements (bounding-box intersection between siblings or buttons);
   - nothing hidden under the fixed bottom nav or the safe-area insets;
   - no console errors or failed requests;
   - an axe-core accessibility scan with no serious or critical issues.
4. **Human-style review:** look at every screenshot yourself, list the defects (overlaps, misalignment, spacing, cut-offs, odd wrapping, low contrast) and fix them. Re-run until clean.
5. **Deliverable for review:** a contact sheet of the key screens per viewport, saved under `docs/screenshots/<template>/`, plus a short report of what was tested and fixed.

## 9. Order of work
- **Phase A, Rose:**
  1. token system and registry;
  2. backend features (5.1–5.4);
  3. all screens in Rose (mobile and desktop);
  4. Control Centre picker, colour editor and loading screen;
  5. tests and the visual protocol.

  **Stop and report** with screenshots for the owner's review.
- **Phase B, Gilded:** only after the owner approves Rose. Same screens, new template folder and default palette, same test protocol.
- **Later:** more templates from the owner's designs, using `docs/ADDING_A_TEMPLATE.md`.

## 10. Constraints
- Work on a branch made from `ccr-8e08834e-qyo7ux`. Never touch `main` or the old encryption demo files (`app.py`, `index.html`, `list.txt`, `req.txt`). No pull request unless the owner asks.
- Follow `AGENTS.md`:
  - business logic stays in `packages/core`;
  - routes go through `route()`;
  - `withTx` and RLS for all data access;
  - `ctx.now`;
  - `npm test` and `npm run typecheck` before each commit.
- No model or product names of AI tools in code, comments or commit messages, other than the commit footer the session requires.
- Do not commit the owner's reference images or any third-party photos. The repo is public.
