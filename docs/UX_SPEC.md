# VectorScale Business OS — UX Specification (v1.0)

Companion to `docs/FINAL_SPEC.md` (features). This document defines **how each person moves through the
product**: screens, layouts, tap counts and rules, so nobody has to jump between screens to finish a job.

---

## 1. UX principles (apply everywhere)

1. **Finish a job where it starts.** A task opens in a *sheet/drawer* over the current screen, not a new
   page. Close it and you are exactly where you were. Maximum depth: screen → sheet → (rarely) a second
   sheet. Never a third.
2. **One search box finds everything.** Customer by phone/name, bill number, booking, service. Always at
   the top, always focused on the counter.
3. **Information comes to the user.** Badges, counts and banners show what needs attention; users don't
   go looking through menus.
4. **Smart defaults and memory.** Last stylist for this customer, most-used services first, salon's most
   common payment mode preselected, today's date, current time rounded.
5. **Undo instead of "Are you sure?".** Saving is instant; an Undo toast stays for 30 s. Only money
   reversals (cancel, refund, balance correction) ask for a reason — never a plain confirm dialog.
6. **Primary action in the thumb zone.** On phones, the one main button sits at the bottom, full width.
7. **Right keyboard every time.** Number pad for phone, amount, PIN; text keyboard only for names/notes.
8. **Big, plain, readable.** Touch targets ≥ 48 px, body text ≥ 16 px, status = colour + icon + word.
9. **Fast on cheap phones.** Instant local feedback (optimistic UI), skeletons not spinners, clear
   "offline — will retry" banner.
10. **Same patterns everywhere.** A list row, a badge, a sheet, an action bar look and behave the same in
    counter, owner and Control Centre — learn once.
11. **Teach in the empty state.** Empty screens explain the one thing to do next.
12. **Role decides the home screen,** not a menu. A receptionist lands on the Counter; an owner on Today;
    the agency on Health.

---

## 2. Devices and layouts

| Who | Main device | Layout |
|---|---|---|
| Receptionist (small salon) | Android phone, portrait | Single column, bottom navigation, sheets slide up |
| Receptionist (larger salon) | Tablet landscape or desktop | Two panes: left = counter/search/queue, right = active customer & bill; calendar with stylist columns |
| Owner | Phone | Single column cards, bottom navigation |
| Owner-operator (owner is also at the counter) | Phone or tablet | Counter + Today both in bottom nav (role switch not needed) |
| Customer | Any phone, slow data | Single page, sticky bottom action bar |
| Agency / AI-supervising human | Desktop | Sidebar + table/detail; command palette; keyboard shortcuts |

Breakpoints: phone < 768 px, tablet 768–1279 px, desktop ≥ 1280 px. The same screen adapts; no separate
apps.

---

## 3. Receptionist (Counter) — the most important UX

### 3.1 Navigation (only 4 places)

```
┌───────────────────────────────────────────┐
│  [Counter]   [Calendar]   [Inbox •7]  [More] │   ← bottom bar (phone) / left rail (tablet, desktop)
└───────────────────────────────────────────┘
```

- **Counter** — home: search, today at a glance, start bills.
- **Calendar** — appointments and booking requests.
- **Inbox** — everything that needs a follow-up, with a count.
- **More** — customers list, bills list, closing, products, my PIN, help.
- **Closing** also appears automatically as a banner near closing time.

### 3.2 Counter home (phone)

```
┌──────────────────────────────────────┐
│ Glamour Studio        Priya ▾  (PIN)  │  ← who is working; tap to switch user
│ ┌──────────────────────────────────┐ │
│ │ 🔍  Phone or name…           📞  │ │  ← number pad opens by default
│ └──────────────────────────────────┘ │
│                                      │
│ NOW & NEXT                           │
│ ● 10:30 Neha · Hair spa · Ravi  [Arrived] │
│ ○ 11:00 Aarav · Colour · Sana  [Arrived]  │
│ ○ 11:30 Request: Riya · Facial [Confirm]  │
│                                      │
│ TODAY  ₹14,200 · 18 bills · 3 waiting│  ← (if receptionist allowed to see totals)
│                                      │
│ ┌──────────────────────────────────┐ │
│ │        + Walk-in bill            │ │  ← primary action, thumb zone
│ └──────────────────────────────────┘ │
│ [Counter] [Calendar] [Inbox •7] [More]│
└──────────────────────────────────────┘
```

**Search behaviour**
- Typing digits searches as you type (from the 3rd digit), matching start **and** last digits
  (receptionists often ask "last 4 digits?").
- Results show name, last visit, and badges, so the right person is obvious.
- **One phone, several people** (very common: wife/children use husband's number): the number shows a
  family list → pick the person or "+ add family member" inline.
- Number not found → the same box turns into **"New customer: [Name____] [Save]"** — no new screen.

### 3.3 Customer sheet (opens on selecting a customer)

```
┌──────────────────────────────────────┐
│ Neha Sharma  ·  98xxxx2210      ✕    │
│ [Member ★] [₹2,350 prepaid] [3 haircuts left] [🎂 Fri] [Due for revisit] │
│ Last: 12 Oct · Hair spa · Ravi · ₹1,450 │
│ Note: “Prefers mild shampoo, no ammonia” ✎ │
│──────────────────────────────────────│
│ [ New bill ]  [ Book ]  [ Send link ▾ ]  [ ⋯ ] │
│ History (last 5)  ▸                  │
└──────────────────────────────────────┘
```

- Badges are tappable for detail (e.g. prepaid history) — inside the sheet, no navigation.
- **Send link ▾**: Review · Card · Booking · Price list — one tap sends a message request.
- `⋯`: edit, add family, merge duplicates, opt-out status, complaint.

### 3.4 Bill drawer (the core screen — must be perfect)

Opens over the customer sheet (or empty for a walk-in; customer can be attached at any point).

```
┌──────────────────────────────────────┐
│ Bill · Neha Sharma          ✕        │
│ Stylist for next item: [Ravi ▾]      │  ← sticky; defaults to customer's last stylist
│ 🔍 Service or product…               │
│ Frequent: [Haircut] [Hair spa] [Beard] [Facial] [Threading] … │
│──────────────────────────────────────│
│ Haircut · Women · Ravi        ₹0     │  ← "Package: 3→2 left" auto-applied (chip, tap to undo)
│ Hair spa · Long hair · Ravi   ₹1,200 │  ← variant chosen inline
│   Member price applied  −₹240        │
│ + Head massage add-on          ₹150  │
│──────────────────────────────────────│
│ Offer code ▸   Discount ▸   Points (420) ▸ │
│ Subtotal ₹1,350 · GST incl.          │
│ TOTAL                        ₹1,110  │
│ Pay: [UPI ✓] [Cash] [Card] [Prepaid ₹2,350] [+ Split] │
│ ┌──────────────────────────────────┐ │
│ │      Save bill · ₹1,110          │ │
│ └──────────────────────────────────┘ │
└──────────────────────────────────────┘
```

**Rules that remove taps**
- Tapping a service **with variants** expands variant chips in place (Short / Medium / Long); without
  variants it is added immediately.
- "Starting from" services ask for the final price in place, with the allowed range shown.
- Stylist is **sticky** for following lines; change per line by tapping the stylist name.
- Entitlements (package session, member price, family-shared prepaid) are **applied automatically** and
  shown as chips the receptionist can tap to remove — never asked.
- Prepaid balance appears as a payment option only if the customer has one; if it covers the total it is
  preselected.
- Split payment: "+ Split" adds a second mode with the remaining amount prefilled.
- Discount: amount or %, reason chips (Regular, Owner's friend, Complaint, Other); above the limit it
  shows "Needs owner approval" and the bill saves as **pending approval** — the receptionist is never
  blocked.
- Unpaid / partly paid: "Pay later" option records the pending amount on the customer.
- **Save** → drawer closes → toast "Bill #1243 saved · WhatsApp sent · [Undo] [Print]". Done.
- Bill without a phone number is allowed (walk-in) but shows a gentle line: "Add number → customer earns
  points & gets bill on WhatsApp".

**Tap-count targets**

| Task | Target taps |
|---|---|
| Regular customer, 1 service, UPI | Search (4–5 digits) → tap result → New bill → tap service → Save = **4 taps + digits** |
| New customer, 2 services, cash | digits → type name → Save → New bill → 2 services → Cash → Save = **~7 taps + typing** |
| Customer using package session | Same as regular; session applied automatically |
| Appointment completion | [Arrived] … [Complete] → bill prefilled from booking → Save = **2–3 taps** |

### 3.5 Calendar

**Phone:** agenda list for the day, grouped by time; day chips at top (Today, Tomorrow, dates); pending
**Requests** pinned at the top in a coloured section.

**Tablet/desktop:** columns per stylist, time down the side; tap empty slot → booking sheet prefilled with
stylist + time; drag to reschedule; long-press for status.

```
Requests (2)  Riya · Facial · Sat evening   [Confirm 6:00] [Other time ▾] [Decline]
────────────────────────────────────────────────────────────
         Ravi            Sana            Meera
10:00   Neha·Spa ●      —               Bridal trial (2 ppl)
10:30   │               Aarav·Colour ○  │
11:00   —               │               │
```

- **Booking sheet:** customer (search box, same as counter) → services (same picker as bill) → stylist
  → date/time chips → optional advance payment → Save. Multi-person: "+ Add person" adds a line with its
  own service/stylist. Event date field appears for bridal-tagged services.
- **Confirm a request:** one tap on the suggested time; "Other time" shows 3 nearby free times as chips.
- Status changes are single taps on the row: Arrived → Complete (opens bill) / No-show.
- Clash: allowed but marked in red with "Ravi already booked 10:30" — receptionist decides.

### 3.6 Inbox (one list for all follow-ups)

Grouped, most urgent first; every row has **one primary action inline**, swipe for secondary.

| Group | Row primary action | Secondary (swipe/⋯) |
|---|---|---|
| Booking requests | Confirm | Other time, decline |
| New leads | WhatsApp / Call (opens dialer) | Mark booked, lost (reason) |
| Tomorrow unconfirmed | Send reminder | Call |
| No-shows today | Rebook | Mark contacted |
| Complaints | Open | Assign to owner |
| Pending payments | Collect (opens bill) | Call |
| Memberships/prepaid expiring (7 days) | Send reminder | Note |
| Bills waiting for owner approval | (view only) | — |

Done items disappear with an Undo toast. Count on the Inbox tab = items needing action today.

### 3.7 Closing

Banner appears 30 min before closing time: "Close the day". One screen:

```
Expected:  Cash ₹6,400 · UPI ₹9,850 · Card ₹1,200 · Prepaid used ₹2,300
Cash counted:  [ ₹ ______ ]   (optional note counter: ₹500 × _ , ₹200 × _ …)
Difference:  −₹200   Reason: [__________]
[ Submit closing ]
```

Submit → owner summary message request created. Re-open only by owner.

### 3.8 Shared device and speed

- **User switch by PIN** (top-right avatar → 4-digit pad). Every action is attributed. Auto-lock after
  inactivity (setting).
- **Desktop keyboard shortcuts:** `/` search · `N` new walk-in bill · `B` book · `Enter` save ·
  `1–5` payment modes · `Esc` close sheet · `Ctrl+Z` undo.
- **First-run coach marks** (3 steps): search → bill → save. No manual needed.

---

## 4. Owner

### 4.1 Navigation

```
[Today]  [Insights]  [Customers]  [Growth]  [⋯]        🔔 approvals (badge)
```
Owner-operators additionally get **[Counter]** as the first tab (same counter UX as above).

A **period selector** (Today / Week / Month / Custom) stays fixed at the top and applies across
Insights, Customers and Growth.

### 4.2 Today (home)

```
┌──────────────────────────────────────┐
│ Today, Thu 4 Dec            ⟳ 2m ago │
│ ⚠ NEEDS YOU (2)                      │
│   Discount 30% on ₹2,400 by Priya [Approve][Reject] │
│   Complaint: “colour uneven” – Neha  [Open]          │
│──────────────────────────────────────│
│ ₹18,400  sales   ▲12% vs usual Thu   │
│ UPI 9,850 · Cash 6,400 · Card 1,200 · Prepaid 950 │
│ 31 bills · 9 new · 22 returning      │
│ Appointments 14 · done 11 · no-show 1│
│ Discounts ₹1,150 (Priya 3, Ravi 1) ▸ │
│ Edited/cancelled bills 2 ▸           │
│ Closing: −₹200 (reason: change) ▸    │
└──────────────────────────────────────┘
```

- "Needs you" is always first; approvals are done **in place** (no navigation).
- Every number drills into a list **sheet** (e.g. tap "Discounts" → list of bills with reason); from a
  bill row the owner can open the bill read-only.
- "Usual Thu" comparison = average of last 4 same weekdays — more meaningful than yesterday.

### 4.3 Insights (period)

Cards in this order: Revenue (collected vs service revenue) → Average bill & repeat % → Top services →
Stylists (revenue, services, commission payable, export) → Prepaid/packages/memberships (sold,
outstanding owed, expiring) → Feedback (open, resolved, avg time). Charts are simple bars/lines; each
card drills down.

### 4.4 Customers

Ready-made segment chips, each with count and **one action**:
`Due for revisit (42) → [Remind all]` · `Inactive 60d (88) → [Ask VectorScale for win-back]` ·
`Birthdays this week (6)` · `Top spenders` · `Members expiring (9) → [Remind]` ·
`Unused sessions (15) → [Nudge]`.
"Remind all" creates message requests (respecting opt-outs and daily caps) after one confirmation sheet
showing the message preview and count.

### 4.5 Growth — "What VectorScale did for you"

A story, top to bottom: Google rating & reviews gained → taps/scans by placement → enquiries & requests by
source → customers brought back by reminders (₹ revenue) → messages sent. Monthly report button at the
bottom. Designed to be screenshot-friendly (owners share it).

### 4.6 Settings the owner can change (under ⋯)

Only the switches the agency allows: GST on/off, discount limit, automations on/off, business hours,
staff list & commission, prices (if allowed), receptionist PINs, phone masking. Each switch has a
one-line explanation.

### 4.7 Owner via WhatsApp (the zero-screen path)

Daily summary and alerts arrive on WhatsApp with **deep links** that open the exact item (an approval,
a complaint, the day's closing) — logged-in, one tap.

---

## 5. Customer

### 5.1 Salon site / branded app (single page)

```
[Hero: name, rating ★4.8 (312), open now]  
Offers strip
Services (category tabs) — price, "from" price, variants as small chips
Memberships & packages
Team · Gallery / before-after · Reviews · Instagram
Map · Hours · FAQ
─────────────────────────────────────────
Sticky bar:  [ Book ]   [ WhatsApp ]   [ Call ]
Footer: Crafted by VectorScale
```

### 5.2 Booking request (one screen, top to bottom)

1. **Services** — tap to select (multi); variants as chips; running total "approx ₹1,650".
2. **When** — day chips (Today … +7 days) + time chips (Morning / Afternoon / Evening, or exact times
   if the salon enables them).
3. **Stylist** — "Any" preselected; optional pick.
4. **You** — mobile number (number pad) + name; "Add another person" for bridal/group.
5. **[Send request]** → "Thanks! Glamour Studio will confirm on WhatsApp shortly."

No login, no OTP for a request (salon confirms by WhatsApp anyway); spam protected by rate limits.
Tapping a service anywhere on the site jumps into this form with it preselected.

### 5.3 Card page (from WhatsApp bill / "My card")

```
Hi Neha 👋            Glamour Studio
[ Prepaid ₹2,350 · expires 12 Mar ]
[ Haircut package 2 of 6 left ]
[ Member ★ till 30 Jun — 20% off hair ]
[ Points 420 ≈ ₹42 ]
[ Book again: Hair spa with Ravi ]   ← one tap prefills the request
Past visits ▸     Refer a friend (P2)
```

### 5.4 Tap page (NFC/QR) — one thumb, under 2 seconds

```
Glamour Studio
[ ★ Rate us on Google ]        ← first at the counter placement
[ 📷 Follow on Instagram ]
[ 💳 My card / points ]
[ ₹ Pay by UPI ]
[ 📅 Book next visit ]
[ 💬 WhatsApp us ]   [ 👤 Save contact ]   [ 📋 Price list ]
```

Order and visible buttons depend on placement (counter vs mirror vs card). "My card" asks for a mobile
number and sends a secure link on WhatsApp.

---

## 6. Stylist (P2 — designed now so it fits later)

Opened from a personal link + PIN. One screen: today's appointments (customer, service, notes, past
formula) → tap to see customer notes → "Add note". A second tab: "My earnings this month" (services,
revenue, commission). Nothing else.

---

## 7. VectorScale Control Centre (agency)

### 7.1 Layout

```
┌──────────┬────────────────────────────────────────────────────┐
│ ⌘K search│  Health  ·  Approvals (3)  ·  Outbox  ·  Templates │
│ Businesses│──────────────────────────────────────────────────│
│ ▸ Salons  │  ☐ Business      Plan   Bills 7d  %phone  Fails  Last bill  Setup │
│ ▸ Bakeries│  ☐ Glamour St.   Prem   212       91%     0      12 min    ✓     │
│ Templates │  ☐ Hair Hub      Basic  48        52% ⚠   3      2 days ⚠  80%   │
│ Campaigns │  ...                                                          │
│ Links     │  [Bulk action bar appears when rows are selected]              │
│ Keys/Audit│                                                                │
└──────────┴────────────────────────────────────────────────────┘
```

- **Command palette (⌘K / Ctrl+K):** jump to any business, screen or action ("Glamour → site",
  "turn on GST for Hair Hub", "new salon").
- **Health table** sorted by "needs attention" (low % phone, failures, no recent bills, setup incomplete).
- **Business page** = tabs: Overview · Setup · Pricing · Site · Links · Messages · Users · Audit. Opening a
  business keeps the sidebar, so switching business keeps the same tab ("Site" of the next salon).

### 7.2 Bulk changes

Select rows (or a saved filter like "Premium salons in Indore") → action (switch, template, message
template) → **Preview**: list of businesses × before/after → **Apply** → result report with per-business
success and **Rollback** button.

### 7.3 Site editor

```
┌─ Sections ─────┬──────── Live preview ────────┬─ Properties ───────┐
│ ☰ Hero      ●  │  [ phone | tablet | desktop ] │ Hero               │
│ ☰ Offers       │                              │ Title  [inherited] │
│ ☰ Services     │        (live site)           │ Image  [overridden ↺]│
│ ☰ Team         │                              │ Layout ○ A ● B     │
│ + Add section  │                              │                    │
├─ Theme ────────┤                              │                    │
│ Colours Fonts  │                              │                    │
│ Radius Logo CSS│                              │                    │
└────────────────┴──────────────────────────────┴────────────────────┘
       [Draft saved]     [Preview link]     [Publish]     [History ↺]
```

- Every field shows **inherited** (from template) or **overridden**, with reset ↺.
- Changes auto-save as draft; **Publish** creates a version; **History** lists versions with author
  (human or agent) and one-click rollback.

### 7.4 Onboarding wizard

Checklist on the business Overview: Profile → Menu & pricing (paste a price list or upload a photo/Excel;
review table) → Staff & commission → Products → Prepaid/packages/memberships → Import customers → Links &
print → Train reception → Go live. Each step shows done/missing; resume anytime.

### 7.5 Approvals

One queue for all approvals that need a human: agent-proposed bulk changes, campaigns awaiting owner
approval (status), refunds escalated, domain changes. Each item shows a readable diff and Approve / Reject.

---

## 8. AI agents (developer experience is also UX)

- Predictable resource names and IDs (`/businesses/{id}/catalogue/items/{id}`).
- Every response includes links to related resources; errors explain **how to fix** ("variant price
  missing for 'Long'; add `price` or remove variant").
- `dry_run=true` returns a human-readable diff plus machine diff.
- Idempotency keys on writes so retries never duplicate bills or messages.
- `AGENTS.md` and MCP resources describe the model, safe workflows and approval rules.
- Agent actions show in the UI with an "agent" label, so humans always see who changed what.

---

## 9. Notifications and messages (who gets what, where)

| Event | Receptionist | Owner | Agency |
|---|---|---|---|
| Booking request | Inbox + Calendar badge | — | — |
| Discount above limit | Bill saved as pending | "Needs you" + WhatsApp deep link | — |
| Complaint | Inbox | "Needs you" + WhatsApp alert | Health flag if unresolved > 48 h |
| Closing difference | — | Daily summary | — |
| Low % bills with phone | — | — | Health flag |
| Message failures | — | — | Outbox + Health flag |
| Membership expiring | Inbox (7 days) | Insights card | — |

No push spam: receptionists see in-app counts; owners get one daily summary + only urgent alerts.

---

## 10. States, errors and edge cases

| Situation | UX |
|---|---|
| Offline | Yellow banner "Offline — bills will be saved when back" (P2 true offline; MVP: retry with the bill kept on screen, never lost) |
| Slow network | Optimistic save; row shows "syncing…" then tick |
| Duplicate customer suspected | Inline "Looks like Neha Sharma (same number) — use her?" |
| Same phone, many people | Family list chooser |
| Wrong stylist on a saved bill | Edit line → reason chip → audited, owner notified |
| Customer opted out | Badge "No WhatsApp"; "Send link" disabled with reason; receipts shown as printable/QR instead |
| Price outside allowed range | Inline hint with range; owner approval path |
| Receptionist leaves job | Owner disables user; PIN removed; history kept |
| Empty calendar / inbox | Friendly message + the one relevant action |

---

## 11. Visual system (supports both efficiency and per-salon branding)

- **Staff apps (counter, owner, Control Centre):** one neutral VectorScale design for speed and
  consistency; only the salon's logo and an accent colour appear. Efficiency beats decoration here.
- **Customer-facing (site, card, tap page):** fully themed per business (colours, fonts, radius, imagery,
  layout) via the site engine.
- Status colours fixed across all apps: green = done/paid, amber = pending/needs action, red =
  problem/overdue, blue = info, grey = inactive.
- Icon + text on every action; no icon-only buttons except universal ones (close, search, back).
- Numbers formatted Indian style (₹1,23,450), dates "Thu 4 Dec", times 12-hour.

---

## 12. Screen inventory (MVP)

| Role | Screens | Sheets |
|---|---|---|
| Receptionist | Counter, Calendar, Inbox, More (Customers, Bills, Closing, Products) | Customer, Bill, Booking, Request, Send link, Discount, Split payment, PIN |
| Owner | Today, Insights, Customers, Growth, Settings (+ Counter for owner-operators) | Drill-down list, Approval, Bill (read), Remind preview, Monthly report |
| Customer | Site, Booking request, Card page, Tap page, Feedback form | — |
| Agency | Health, Business (8 tabs), Site editor, Templates, Campaigns, Links, Outbox, Approvals, Keys & Audit, Onboarding | Bulk preview, Diff, Rollback |

That is **5 receptionist places** to learn and **5 owner places** — small enough to master in a day.

---

## 13. How we validate the UX before and during build

1. **Clickable prototype** of Counter + Bill drawer + Calendar + Owner Today on a real phone; test with 2–3
   real receptionists doing Flow 1 (walk-in bill) — measure taps and seconds.
2. Fix anything over target (Flow 1 < 30 s; confirm request = 1 tap).
3. During the pilot, track per salon: time to save a bill, % bills with phone, % bills edited after save,
   Inbox items left undone at closing, owner opens per day.
4. Weekly UX review from those numbers; change defaults first, screens last.
