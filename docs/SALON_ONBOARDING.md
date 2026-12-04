# Onboarding a salon to VectorScale: what to collect

Use this list for every new salon. Collect it once, in one conversation or through the salon intake form when it is built. Then:

1. a VectorScale person, or Claude Code, enters it into the Control Centre;
2. check what is still missing with the onboarding checklist (`agency_health` shows it for every client).

- **★** = needed before the salon goes live.
- Everything else can follow in the first two weeks.

The **Format** column says what to ask for, so nothing comes back in the wrong shape.

---

## A. Business

| | Item | Format | Why we need it |
|---|---|---|---|
| ★ | Brand name (as customers know it) | Text | Shown in every message, the website and the app |
| | Legal / registered name | Text | Invoices and Meta verification |
| ★ | Salon type(s) | One or more of: unisex, women's, men's / barber, bridal & makeup, nail studio, skin / aesthetic clinic, spa / massage, hair & colour studio, lash & brow, kids | The chatbot's menu, wording, questions and safety rules depend on it |
| ★ | Who it serves | Women / men / everyone | Menus, prices and wording |
| | Home service offered? | Yes/no, plus areas covered and travel fee | Address capture and service-area checks in the bot |
| ★ | Full address and Google Maps link | Text + link | Website, bot "where are you?", booking messages |
| | Branches (if more than one) | Address, phone and hours for each | The bot asks which branch |
| ★ | Salon phone number | Mobile/landline | Website and the "Call us" button |
| ★ | Owner's name and **owner's WhatsApp number** | Name + mobile | Daily alerts, complaints, approvals, owner reports |
| | Owner's email | Email | Monthly report copy, invoices |
| ★ | Opening hours for each day; weekly off; last appointment time | e.g. Mon–Sat 10:00–20:30, Tue off, last booking 19:45 | Booking slots, after-hours replies, quiet hours |
| | Holidays this year | Dates | Closures are told to customers in advance |
| | GSTIN (if registered); do menu prices include GST? | GSTIN + yes/no | Correct bills and tax invoices |
| | PAN or a business document | Number / photo | VectorScale's invoices to the salon |

## B. Services and prices

| | Item | Format | Why we need it |
|---|---|---|---|
| ★ | Full menu: category, service name, price, **duration** | Excel / photo of the rate card (we type it in) | Billing, booking slots, the bot's answers |
| ★ | Price variants | e.g. haircut: short / medium / long; men / women; "starting from" services | Correct quotes. The bot gives a range for "from" prices. |
| | Add-ons | e.g. head massage +₹200 on hair spa | Upsell at the counter and in the bot |
| | Packages, memberships and prepaid cards they sell | Name, price, validity, what's included | Selling and tracking balances |
| | Revisit interval per service | e.g. haircut 5 weeks, facial 4 weeks, colour 8 weeks (defaults exist per salon type) | "Time for your next visit" reminders |
| | Patch test, preparation and aftercare notes | Per service, e.g. colour: patch test 48 h before; keratin: no wash for 72 h | Automatic prep and aftercare messages; safety |
| | Retail products | Name, price, GST rate | Billing and refill reminders |

## C. Team

| | Item | Format | Why we need it |
|---|---|---|---|
| ★ | Each stylist / therapist | Name, services they do, working days and shift times | Booking slots and who can do what |
| | Gender of each stylist | Male/female | Customers who ask for a female/male stylist |
| | Photo of each stylist | Photo | Website/app (only if the salon wants stylists shown) |
| | Commission % per stylist | % (by service or product, if different) | Commission report |
| ★ | Staff logins | Name and mobile of the manager and each receptionist | App access with the right permissions |
| ★ | **Stylist mode** | **Off** (reception assigns) / **Balanced** (default: no stylist promotion, work spread evenly) / **Promote** (personal booking links and a leaderboard) | Some owners don't want customers crowding one stylist |
| | Can customers choose their stylist? | Yes / only returning customers / no | Booking flow |

## D. Offers and policies

| | Item | Format | Why we need it |
|---|---|---|---|
| | Current offers | Name, discount, **minimum bill**, validity, who it's for | Counter, website, bot |
| ★ | Minimum bill for any offer | Default ₹500 | Nobody gets a free service with a code |
| | Most an offer can take off a bill | Default 50% | Same reason |
| ★ | Loyalty type | **Points** (earn % of the bill, value of a point, minimum to redeem) **or stamps** (every N visits → reward) | Loyalty card |
| | Referral reward | Default ₹200 to both people; minimum bill to use it (default ₹800) | Referral programme |
| | Cancellation, late-arrival and no-show policy | Text | The bot quotes it; repeat no-shows pay an advance |
| | Advance / deposit rules | e.g. bridal 30% advance; bookings over ₹5,000 need ₹1,000 advance | Fewer no-shows on big bookings |
| | Refund policy | Text | Complaint handling |
| | Biggest discount reception can give without asking the owner | Default 20% or ₹1,000 | Discount control |
| ★ | Payment modes accepted | Cash / UPI / card / other | Billing and daily closing |
| ★ | **UPI ID** (and the QR image) | e.g. salon@okhdfc | Payment links in messages and on the bill |

## E. Existing customers

| | Item | Format | Why we need it |
|---|---|---|---|
| | Customer list | Excel or CSV: name, mobile, birthday / anniversary, last visit date, notes | Reminders, birthday wishes and win-back start from day one |
| | Open balances | Prepaid balances, unused package sessions, active memberships per customer | Customers keep what they paid for |
| ★ | WhatsApp consent | How these customers agreed to receive messages, **or** agreement that we first send a short "would you like updates?" message | WhatsApp rules and Indian data law (DPDP) |

## F. WhatsApp

| | Item | Format | Why we need it |
|---|---|---|---|
| ★ | **Which mode** | **Mode A**: VectorScale's shared number, messages carry the salon's name. **Mode B**: the salon's own number, with full chatbot and catalogue. | Decides everything below |
| ★ (B) | The salon's number is on the **WhatsApp Business app** (not personal WhatsApp) | Yes/no; if no, they switch first | Coexistence needs the Business app |
| ★ (B) | The phone with that number, available for 10 minutes during setup | Appointment | QR scan to connect the number (coexistence) |
| ★ (B) | Meta (Facebook) Business account | Admin access for VectorScale, or permission for us to create one | Connecting the number and templates |
| (B) | Business verification document | GST certificate, Udyam certificate, or shop & establishment licence (a utility bill if Meta asks) | Meta verification: higher limits and a trusted profile |
| (B) | WhatsApp profile | Display name (must match the brand), logo, short description, address, website, category, email | Profile customers see |
| ★ (B) | Is this number also used for **personal chats**? | Yes/no; if yes, the contacts to keep private | Private chats are hidden from staff and the AI |
| ★ | Who replies to chats, and when | Names and mobiles of staff in the inbox; hours they reply | Hand-over from the bot to people |
| ★ | **AI receptionist** | On / off | The AI answers enquiries and handles bookings |
| ★ | **Booking mode** | **Auto** (AI books by itself) / **Propose** (AI proposes, reception confirms) / **Off** | Bridal studios are always "propose" |
| ★ | Languages and tone | English / Hindi / Hinglish / regional; warm / premium / youthful | How the bot and messages sound |
| | Common questions and answers | Parking, AC, women-only staff, card payments, kids, product brands, home service area, etc. | The bot answers them correctly |
| | Monthly WhatsApp marketing budget (Mode B), or plan allowance (Mode A) | ₹ per month | Spend cap with an 80% alert |
| | Features to switch off, if any | Any of: reminders, birthday wishes, win-back, campaigns, referral, waitlist, after-hours replies, catalogue, AI | Every layered feature can be switched off |

## G. Reviews, brand and website

| | Item | Format | Why we need it |
|---|---|---|---|
| ★ | **Google Business Profile** link and the review link | Links (we can find the review link if they give us edit access) | Happy customers are sent to Google |
| | Current Google rating and number of reviews | e.g. 4.3★, 120 reviews | Before/after in the monthly report |
| ★ | Review routing | **Soft** (default and recommended): unhappy customers go to a private complaint first, with alerts to the owner and VectorScale; Google stays available to all, as Google's policy requires | Complaints reach the owner before they reach Google |
| | Instagram and Facebook handles | Links | Website, tap cards, bot |
| | Logo | SVG, or PNG at least 1000 px wide | Website, app, bills, WhatsApp profile |
| | Brand colours | Hex codes, or "match the logo" | App and website colour scheme |
| | Animated logo for the app's loading screen | Lottie JSON (optional) | Loading screen |
| | Photos | Salon interior, team, their work (with the clients' permission) | Website, app gallery, the bot's "See our work" |
| | Custom website domain | e.g. www.glamoursalon.in, plus someone who can add DNS records | The salon's own web address |
| | Important festivals and seasons; their typical customer | Text | Seasonal campaigns and growth suggestions |

## H. Agreements

| | Item | Format | Why we need it |
|---|---|---|---|
| ★ | VectorScale plan and contract | Signed | Billing and scope |
| ★ | Data processing terms (DPDP) | Signed | VectorScale handles their customers' data |
| ★ | Consent wording shown to customers | Approved text (we provide a default) | WhatsApp opt-in |
| | Who approves what | Campaigns, refunds, price changes, large discounts: owner, manager or VectorScale | Approval rules |
| | Alert preferences | Which alerts go to whom (complaints, stuck leads, daily closing) | Nobody is flooded, nothing is missed |

## I. Physical setup

| | Item | Format | Why we need it |
|---|---|---|---|
| | NFC / QR placements | Counter, each mirror station, reception, cards for customers; how many of each | Taps are counted per placement |
| ★ | Counter device | Phone or tablet; internet at the counter | Billing and bookings |
| | Printer (optional) | Model | Printed bills, if wanted |

---

## Go-live check

Before switching a salon on, confirm:

- [ ] All ★ items above are filled in
- [ ] A test bill was made and the WhatsApp bill arrived
- [ ] A test booking was made through the bot (Mode B) or the website (Mode A)
- [ ] A test rating of 2★ reached the owner **and** the VectorScale alert number
- [ ] The owner can log in and sees the dashboard
- [ ] NFC cards are written, tested on another phone, and locked
- [ ] Existing customers are imported, and their balances checked against the salon's records
