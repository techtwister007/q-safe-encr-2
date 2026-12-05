/* Journey capture: walks an order through the whole salon lifecycle (agency, owner, customer, receptionist) and saves a
 * screenshot of every step at phone, tablet and desktop size. Output: <out>/<chapter>/<nn>-<size>.webp + <out>/manifest.json
 *   node scripts/journey.cjs [--out docs/screenshots/journey]      (needs the running, freshly seeded server; npm run seed -- --reset first)
 * Steps that change data run once (at phone size) and the other sizes are the same page resized. Other steps are reloaded per size. */
const { chromium } = require('playwright');
const sharp = require('sharp');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = arg('out', 'docs/screenshots/journey');
const SLUG = 'glamour-studio';
const SIZES = { phone: [390, 844], tablet: [768, 1024], desktop: [1440, 900], tabletL: [1024, 768] };
const WIDTH = { phone: 390, tablet: 768, desktop: 1200, tabletL: 1024 };
const MAXH = { phone: 1700, tablet: 1500, desktop: 1300, tabletL: 1100 };
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });

const manifest = []; let chapter = null; let n = 0; const problems = [];
const chap = (id, title, who, intro) => { chapter = { id, title, who, intro, steps: [] }; manifest.push(chapter); fs.mkdirSync(path.join(OUT, id), { recursive: true }); console.log('\n' + title); };
const resetRate = () => { try { execSync(`psql ${process.env.DATABASE_URL || 'postgres://vs_owner:vs@localhost/vectorscale'} -qc "update rate_limits set reset_at = now() - interval '1 minute'"`, { stdio: 'ignore' }); } catch { /* optional */ } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle(page) {
  await page.waitForFunction(() => !document.querySelector('#m .skel') && !document.querySelector('.splash.on, .splash:not([hidden]):not(.out)'), null, { timeout: 12000 }).catch(() => {});
  await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
  // lazy images below the fold would be blank in a full-page screenshot: load them all first
  await page.evaluate(async () => { document.querySelectorAll('img[loading=lazy]').forEach((i) => { i.loading = 'eager'; }); await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 5000); })))); }).catch(() => {});
  await sleep(1500); // entry animations finish
}
/** One step of the journey. prepare(page) must leave the page showing the step. */
async function step(page, id, title, caption, prepare, o = {}) {
  const sizes = o.sizes || ['phone', 'tablet', 'desktop']; const idx = String(++n).padStart(3, '0');
  const rec = { id: idx, title, caption, who: o.who || chapter.who, shots: {}, same: !!o.same };
  try {
    let first = true;
    for (const s of sizes) {
      await page.setViewportSize({ width: SIZES[s][0], height: SIZES[s][1] });
      if (first || !o.once) { await prepare(page, s); first = false; }
      await settle(page);
      const buf = await page.screenshot({ fullPage: !o.viewportOnly, ...(o.viewportOnly ? {} : { clip: undefined }) });
      const meta = await sharp(buf).metadata(); const h = Math.min(meta.height, MAXH[s]);
      const file = `${chapter.id}/${idx}-${s}.webp`;
      await sharp(buf).extract({ left: 0, top: 0, width: meta.width, height: h }).resize({ width: WIDTH[s] }).webp({ quality: 74 }).toFile(path.join(OUT, file));
      rec.shots[s] = file;
    }
    chapter.steps.push(rec); console.log('  ' + idx + ' ' + title);
  } catch (e) { problems.push(`${idx} ${title}: ${e.message.split('\n')[0]}`); console.log('  ✗ ' + idx + ' ' + title + ' — ' + e.message.split('\n')[0]); }
}
async function api(page, method, p, body) {
  return page.evaluate(async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined, credentials: 'same-origin' }); return { status: r.status, json: await r.json().catch(() => null) }; }, [method, p, body]);
}
const aroute = (page, hash) => async () => { await page.goto(BASE + '/app#' + hash); await page.reload(); await page.waitForSelector('#m', { timeout: 15000 }); };
async function staffPage(browser, email, password, vp = 'phone') {
  resetRate(); const ctx = await browser.newContext({ viewport: { width: SIZES[vp][0], height: SIZES[vp][1] } }); const page = await ctx.newPage();
  const r = await page.request.post(BASE + '/api/v1/auth/login', { data: { email, password } }); if (!r.ok()) throw new Error('login ' + email + ' ' + r.status());
  await page.goto(BASE + '/app'); await page.waitForSelector('#m'); return page;
}
const days = (k) => new Date(Date.now() + 5.5 * 3600e3 + k * 86400e3).toISOString().slice(0, 10);

(async () => {
  const browser = await chromium.launch(); const ctx0 = {};
  const owner = await staffPage(browser, 'owner@glamour.in', 'owner1234');
  const bid = (await api(owner, 'GET', '/api/v1/me')).json.businesses.find((b) => b.slug === SLUG).id; ctx0.bid = bid;
  const menu = (await api(owner, 'GET', `/api/v1/businesses/${bid}/menu`)).json; const items = menu.categories.flatMap((c) => c.items);
  const simple = items.filter((i) => !i.variants?.length && i.kind !== 'product' && i.price_paise > 0);
  const A = simple.find((i) => /haircut/i.test(i.name)) || simple[0], B2 = simple.find((i) => /facial|spa/i.test(i.name) && i.id !== A.id) || simple[1];
  const setTemplate = async (key) => { await api(owner, 'POST', `/api/v1/businesses/${bid}/site/template`, { template_key: key }); await api(owner, 'POST', `/api/v1/businesses/${bid}/site/publish`, {}); };
  const setLook = async (p, key) => p.evaluate((k) => { try { localStorage.clear(); } catch { /* ignore */ } }, key);

  /* ================= 1. Set up the salon ================= */
  chap('01-setup', '1. Set up the salon', 'Agency and owner', 'VectorScale (agency) onboards the salon, then the owner makes it theirs: services, team, rules, look of the customer app.');
  const agency = await staffPage(browser, 'admin@vectorscale.in', 'admin1234');
  await step(agency, 'clients', 'Agency sees every client', 'The agency lands on All clients: sales, health score and alerts for each salon. Salons that need attention are flagged.', aroute(agency, 'clients'), { who: 'Agency' });
  await step(agency, 'alerts', 'Filter to the salons that need attention', 'One tap on "Need attention" shows only salons with stuck messages, missing closings or complaints.', aroute(agency, 'clients?f=alerts'), { who: 'Agency' });
  await step(agency, 'bulk', 'Change many salons at once', 'Tick salons and choose what to change. Nothing is saved until you preview and apply.', async (p) => { await aroute(p, 'clients')(); await p.locator('[data-b]').first().check(); await p.click('#chg'); await p.waitForSelector('#bk'); }, { who: 'Agency', once: true });
  await agency.context().close();
  const bare = await staffPage(browser, 'bare@example.com'.replace('.com', '.in'), 'bare1234');
  await step(bare, 'day1', 'Day one: a brand-new salon', 'A new owner sees what is missing and where to go next. Nothing is blank without a hint.', aroute(bare, 'today'), { who: 'New owner' });
  await step(bare, 'day1-settings', 'Settings: "Getting your salon ready"', 'A progress card lists the setup steps. Services, team and cards are one tap away.', aroute(bare, 'settings'), { who: 'New owner' });
  await step(bare, 'day1-counter', 'The counter before the first customer', 'Even with no customers the counter is clear: find, add, book, close.', aroute(bare, 'counter'), { who: 'New owner' });
  await bare.context().close();
  await step(owner, 'svc', 'Owner adds services and prices', 'Services are grouped. Tap one to edit its price, time and options; "Change all prices" previews before applying.', aroute(owner, 'settings?s=services'));
  await step(owner, 'svc-add', 'Add a service', 'Name, group, price, time and options such as Short / Medium / Long.', async (p) => { await aroute(p, 'settings?s=services')(); await p.click('#addsvc'); await p.waitForSelector('.sheet.on #in'); }, { once: true });
  await step(owner, 'team', 'Add the team', 'Stylists with commission (visible only to the owner).', aroute(owner, 'settings?s=team'));
  await step(owner, 'cards', 'Cards you sell', 'Prepaid cards, packages and memberships.', aroute(owner, 'settings?s=cards'));
  await step(owner, 'rules', 'House rules in plain words', 'Switches and numbers for billing, loyalty, booking and messages. No codes to remember.', aroute(owner, 'settings?s=rules'));
  await step(owner, 'look', 'Choose the look of the customer app', 'Blush (soft pink) or Orchid (violet). Customers see this look in their app and website.', aroute(owner, 'look'));
  await step(owner, 'look-colours', 'Make the colours yours', 'Every colour can be changed and is checked for readability. The preview updates as you edit.', aroute(owner, 'look?t=colours'));
  await step(owner, 'look-loading', 'Set the loading screen', 'Upload an animated logo (Lottie) or a logo image, or leave the salon name.', aroute(owner, 'look?t=loading'));
  await step(owner, 'look-welcome', 'Write the welcome screen', 'Headline, highlighted word, a line below, and a cover photo.', aroute(owner, 'look?t=welcome'));
  await step(owner, 'site', 'Website and NFC / QR cards', 'Turn sections on or off, publish, and create cards for the counter and mirror.', aroute(owner, 'site'));
  await step(owner, 'mine', 'This screen, your way', 'Each person can pick Blush or Orchid and a main colour for the staff app on their own device, and install it.', aroute(owner, 'settings?s=look'));

  /* ================= 2 and 3. Customer: discover and book (Blush, then Orchid) ================= */
  const customerChapters = async (key, label, num) => {
    await setTemplate(key);
    const cctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); const cp = await cctx.newPage();
    const phone = '98' + String(Math.floor(10000000 + Math.random() * 89999999)).slice(0, 8);
    const goto = (u, wait) => async (p) => { await p.goto(BASE + '/' + SLUG + u); await sleep(wait || 300); };
    chap(`${num}a-discover-${label.toLowerCase()}`, `${num}. The customer finds the salon (${label})`, 'Customer', 'A customer taps the NFC card or scans the QR code, or opens the link. No app store, no sign-up wall.');
    await step(cp, 'tap', 'Tap or scan', 'The tap page: one thumb, a few big buttons. Review, book, card, call, directions.', async (p) => { await p.goto(BASE + '/t/glam'); }, { who: 'Customer' });
    await step(cp, 'splash', 'Loading screen', 'The salon\'s own loading screen (logo or animation) appears for a moment.', async (p) => { await p.context().clearCookies(); await p.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch { /* ignore */ } }).catch(() => {}); await p.goto(BASE + '/' + SLUG + '/welcome'); await sleep(80); }, { viewportOnly: true, once: true, who: 'Customer' });
    await step(cp, 'welcome', 'Welcome', 'Headline and cover photo set by the owner. One button to book.', goto('/welcome', 700));
    await step(cp, 'home', 'Home', 'Popular services, special offers and top stylists.', goto(''));
    await step(cp, 'services', 'Services', 'Search, filter by group, add several services to one booking.', goto('/services'));
    await step(cp, 'service', 'A service', 'Duration, options such as Short / Medium / Long, add-ons, and the stylists who do it.', goto(`/service/${items.find((i) => i.variants?.length)?.id || A.id}`));
    await step(cp, 'offers', 'Offers', 'Current offers and memberships.', goto('/offers'));
    await step(cp, 'about', 'About, hours and map', 'Opening hours, address and a map. The open day is highlighted.', goto('/about'));
    await step(cp, 'reviews', 'Reviews', 'What customers say, with Google rating.', goto('/reviews'));
    chap(`${num}b-book-${label.toLowerCase()}`, `${num}b. The customer books (${label})`, 'Customer', 'Login with a code sent on WhatsApp, pick one or more services, a stylist and a live time slot. Payment is at the salon.');
    await step(cp, 'login', 'Log in with a WhatsApp code', 'Just the mobile number. A 6-digit code arrives on WhatsApp.', async (p) => { await p.goto(BASE + '/' + SLUG + '/login'); await p.waitForSelector('#ph'); }, { who: 'Customer', sizes: ['phone', 'tablet', 'desktop'] });
    await step(cp, 'code', 'Enter the code', 'The code is typed once. (This demo shows the code on screen; in production it comes on WhatsApp.)', async (p) => { await p.goto(BASE + '/' + SLUG + '/login'); await p.fill('#ph', phone); await p.click('[data-send]'); await p.waitForSelector('#cd:visible'); await sleep(200); }, { who: 'Customer', once: true });
    await step(cp, 'profile', 'First time: your name', 'New customers add a name (and optionally a birthday) once. Offers are only sent with their consent.', async (p) => { const dev = (await p.locator('[data-dev]').innerText().catch(() => '')) || ''; const code = (dev.match(/\d{6}/) || [''])[0]; await p.fill('#cd', code); await p.click('[data-verify]'); await p.waitForSelector('#nm:visible', { timeout: 8000 }); await p.fill('#nm', label === 'Blush' ? 'Anita Rao' : 'Kavya Menon'); await sleep(200); }, { who: 'Customer', once: true });
    await p_finish(cp);
    const cartIds = `${A.id},${B2.id}`;
    const bid_ = bid; let slotDay = days(3), startIso;
    for (let k = 2; k < 14 && !startIso; k++) { const d = days(k); const r = await api(cp, 'GET', `/api/v1/public/${bid_}/availability/slots?item_id=${A.id}&date=${d}`); const sl = r.json?.slots || []; if (sl.length > 6) { slotDay = d; startIso = (sl[4].start_at || sl[4].start || sl[4]); } }
    ctx0.bookDay = ctx0.bookDay || slotDay;
    await step(cp, 'cart', 'Pick more than one service', 'Add as many services as you like; the cart bar shows the total and time.', async (p) => { await p.goto(BASE + '/' + SLUG + '/services'); await sleep(300); const adds = p.locator('[data-cart-add]'); const c = await adds.count(); for (let i = 0; i < Math.min(2, c); i++) await adds.nth(i).click().catch(() => {}); await sleep(400); }, { once: true });
    await step(cp, 'stylist', 'Choose a stylist and a day', 'Experts with ratings, a calendar and live time slots, all on one screen.', async (p) => { await p.goto(`${BASE}/${SLUG}/book/stylist?cart=${cartIds}`); await sleep(500); });
    await step(cp, 'time', 'Pick a time', 'Only free times for this stylist and these services are shown.', goto(`/book/time?cart=${cartIds}&date=${slotDay}&month=${slotDay.slice(0, 7)}`, 500));
    await step(cp, 'summary', 'Check the summary', 'Services, stylist, time, total and "Pay at salon". An offer code can be added.', goto(`/book/summary?cart=${cartIds}&staff=any&start=${encodeURIComponent(startIso)}`, 500));
    await step(cp, 'confirmed', 'Booking confirmed', 'A ticket with the booking number, the time, the salon, and Add to calendar.', async (p) => { await p.goto(`${BASE}/${SLUG}/book/summary?cart=${cartIds}&staff=any&start=${encodeURIComponent(startIso)}`); await p.click('[data-confirm-booking]'); await p.waitForURL(/confirmed/, { timeout: 10000 }); await sleep(600); }, { once: true });
    ctx0[label] = { cctx, cp, phone };
    await step(cp, 'appointments', 'My appointments', 'Upcoming and past. Reschedule or cancel until the cut-off time.', goto('/appointments'));
    await step(cp, 'profile-me', 'My profile', 'Details, points and cards.', goto('/profile'));
  };
  const p_finish = async (p) => { try { await p.click('[data-finish]'); await p.waitForURL((u) => !/login/.test(u.pathname), { timeout: 10000 }); await sleep(500); } catch (e) { problems.push('login finish: ' + e.message.split('\n')[0]); } };
  await customerChapters('salon-blush', 'Blush', '2');
  await customerChapters('salon-orchid', 'Orchid', '3');
  await setTemplate('salon-blush');
  const blushCust = ctx0.Blush;

  /* ================= 4. Front desk gets it ================= */
  const desk = await staffPage(browser, 'desk@glamour.in', 'desk1234');
  chap('04-frontdesk', '4. The front desk gets the booking', 'Receptionist', 'Online bookings land in the calendar and the inbox. Requests that need a time wait for one tap.');
  await step(desk, 'inbox', 'Inbox: what needs doing', 'Requests, enquiries, unconfirmed tomorrow, complaints and dues in one list.', aroute(desk, 'inbox'));
  await step(desk, 'cal', 'Calendar: the day at a glance', 'Filter by stylist. Each appointment shows time, customer and services.', async (p) => { await aroute(p, 'calendar?d=' + ctx0.bookDay)(); }, { sizes: ['phone', 'tablet', 'tabletL', 'desktop'] });
  await step(desk, 'confirm', 'Confirm a booking request', 'A customer asked for "Tuesday morning". Free times nearby are suggested; one tap confirms and tells them on WhatsApp.', async (p) => { await aroute(p, 'calendar?d=' + days(1))(); await p.waitForSelector('[data-rq]'); await p.locator('[data-rq]').first().click(); await p.waitForSelector('.sheet.on #rt'); }, { once: true });
  await step(desk, 'counter-morning', 'Counter at the start of the day', 'Search a customer, start a bill, or add someone new. Nobody is waiting yet.', aroute(desk, 'counter'), { sizes: ['phone', 'tablet', 'tabletL', 'desktop'] });

  /* ================= 5. Arrives and is billed ================= */
  chap('05-billing', '5. The customer arrives and is billed', 'Receptionist', 'The customer walks in. Mark arrived, build the bill, take payment. A big discount waits for the owner.');
  const cust = await api(desk, 'GET', `/api/v1/businesses/${bid}/customers?q=${encodeURIComponent('Anita')}`);
  const custId = cust.json?.[0]?.id;
  const t0 = new Date(Date.now() + 15 * 60000); const bk = await api(desk, 'POST', `/api/v1/businesses/${bid}/bookings`, { customer_id: custId, start_at: t0.toISOString(), lines: [{ item_id: A.id }, { item_id: B2.id }] });
  await step(desk, 'waiting', 'Today at the salon', 'The booking shows under "Today at the salon". Tap Arrived when the customer walks in.', aroute(desk, 'counter'), { sizes: ['phone', 'tablet', 'tabletL', 'desktop'] });
  await step(desk, 'customer', 'The customer sheet', 'Visits, spend, prepaid balance, points, upcoming and history. Start a bill, book, or send a link.', async (p) => { await aroute(p, 'counter')(); await p.fill('#q', 'Anita'); await p.waitForSelector('#res [data-id]'); await p.click('#res [data-id]'); await p.waitForSelector('.sheet.on #cb'); await sleep(500); }, { once: true });
  await desk.keyboard.press('Escape'); await sleep(400);
  await step(desk, 'arrived', 'Mark arrived, then Bill', 'One tap each. The services booked online are already on the bill.', async (p) => { await aroute(p, 'counter')(); await p.locator(`[data-arr="${bk.json.id}"]`).click(); await p.waitForSelector(`[data-bill="${bk.json.id}"]`); await sleep(300); }, { once: true });
  await step(desk, 'bill-start', 'The bill, prefilled from the booking', 'Services from the booking are already on the bill. Services priced "from" ask for the final price before the total shows.', async (p) => { await p.locator(`[data-bill="${bk.json.id}"]`).click(); await p.waitForSelector('.sheet.on #bl-lines .bill-line'); await sleep(900); }, { once: true });
  await step(desk, 'bill-price', 'Enter the final price for "from" services', 'Colour and bridal work are priced "from". The receptionist types what was actually charged; the total updates at once.', async (p) => { for (const el of await p.locator('[data-pr]').all()) { await el.fill('1800'); await el.dispatchEvent('change'); } await sleep(1000); }, { once: true });
  await step(desk, 'bill-add', 'Add another service', 'Tap any service to add it. Options (Short / Medium / Long) ask for one choice.', async (p) => { const add = p.locator('#bl [data-add]'); await add.nth(5).click(); if (await p.locator('#bl-var [data-v]').count()) await p.locator('#bl-var [data-v]').first().click(); await sleep(900); await p.locator('.sheet.on').evaluate((e) => { e.scrollTop = 500; }); }, { once: true });
  await step(desk, 'bill-discount', 'A discount that needs the owner', 'Discounts above the limit are allowed but wait for owner approval. The reason is recorded.', async (p) => { await p.locator('.sheet.on details').evaluate((d) => { d.open = true; }); await p.selectOption('#dk', 'percent'); await p.fill('#dv', '40'); await p.fill('#dr', 'Regular customer'); await p.locator('#dr').dispatchEvent('change'); await sleep(1000); await p.locator('.sheet.on').evaluate((e) => { e.scrollTop = 900; }); }, { once: true });
  await step(desk, 'bill-pay', 'How is the customer paying?', 'Cash, UPI, card, prepaid, or pay later. Split between modes when needed.', async (p) => { await p.locator('[data-m=upi]').click(); await sleep(300); await p.locator('.sheet.on').evaluate((e) => { e.scrollTop = e.scrollHeight; }); }, { once: true });
  await step(desk, 'bill-split', 'Split payment', 'Part cash, part UPI. The app shows what is still to pay.', async (p) => { await p.locator('#split').check(); await sleep(300); await p.fill('#pa', '500'); await p.locator('#padd').click(); await sleep(300); await p.locator('.sheet.on').evaluate((e) => { e.scrollTop = e.scrollHeight; }); }, { once: true });
  await desk.locator('#split').uncheck(); await desk.locator('[data-m=upi]').click(); await sleep(300);
  await step(desk, 'bill-saved', 'Bill saved', 'Bill number, total, and a note that the discount is with the owner. New bill or Done.', async (p) => { await p.locator('#save').click(); await p.waitForSelector('#again', { timeout: 10000 }); await sleep(500); }, { once: true });
  await desk.locator('#done').click().catch(() => {}); await sleep(400);

  /* ================= 6. Owner approves ================= */
  chap('06-owner', '6. The owner approves and watches the day', 'Owner', 'Anything risky waits for the owner. Today shows sales against a usual day and who earned what.');
  await step(owner, 'today-approval', 'Today: something is waiting', 'A discount needs a decision. Approve or reject; staff are told either way.', aroute(owner, 'today'), { sizes: ['phone', 'tablet', 'tabletL', 'desktop'] });
  await step(owner, 'approve', 'Approve it', 'One tap. The bill moves from "waiting for owner" to done.', async (p) => { await aroute(p, 'today')(); await p.locator('[data-ok]').first().click(); await sleep(900); }, { once: true });
  await step(owner, 'today', 'Today after the approval', 'Sales, collected, bills, stylists and end-of-day status.', aroute(owner, 'today'));

  /* ================= 7. After the visit ================= */
  chap('07-after', '7. After the visit', 'Customer', 'The customer gets the bill on WhatsApp, sees points and their card, and can leave feedback or book again.');
  const bills = await api(owner, 'GET', `/api/v1/businesses/${bid}/bills?limit=1`); const first = Array.isArray(bills.json) ? bills.json[0] : (bills.json?.items || bills.json?.bills || [])[0];
  const links = JSON.parse(execSync(`npx tsx scripts/journey-links.ts ${bid} ${first.id} ${custId}`, { encoding: 'utf8' }).trim().split('\n').pop());
  const strip = (u) => (u ? new URL(u).pathname : '/offline');
  const gp = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await step(gp, 'bill', 'Digital bill', 'Itemised, with stylist, total and payment. Opens from WhatsApp.', async (p) => { await p.goto(BASE + strip(links.bill_url)); }, { who: 'Customer' });
  await step(gp, 'card', 'My card and points', 'Loyalty points, prepaid balance and package sessions in one place.', async (p) => { await p.goto(BASE + strip(links.card_url)); }, { who: 'Customer' });
  await step(gp, 'feedback', 'How was your visit?', 'A 1–5 rating. Happy customers are sent to Google; unhappy ones tell the salon privately.', async (p) => { await p.goto(BASE + strip(links.feedback_url)); }, { who: 'Customer' });
  await step(blushCust.cp, 'past', 'Visit history', 'Past appointments and bills, and a Book again button.', async (p) => { await p.goto(`${BASE}/${SLUG}/profile/history`); await sleep(300); }, { who: 'Customer' });
  await step(blushCust.cp, 'profile-after', 'Profile with points', 'Points earned from the visit are already there.', async (p) => { await p.goto(`${BASE}/${SLUG}/profile`); await sleep(300); }, { who: 'Customer' });

  /* ================= 8. Follow-ups ================= */
  chap('08-followup', '8. Follow-ups and growth', 'Receptionist and owner', 'Problems are caught the same day; campaigns bring customers back. Both are simple, and campaigns need the owner\'s OK.');
  await api(desk, 'POST', `/api/v1/businesses/${bid}/complaints`, { customer_id: custId, order_id: first.id, description: 'Colour was lighter than we agreed. Customer asked for a touch-up.' });
  await step(desk, 'inbox-complaint', 'A complaint shows up in the inbox', 'Complaints are listed with the customer and what happened.', aroute(desk, 'inbox'));
  await step(desk, 'resolve', 'Resolve it', 'Say what was done. It is recorded against the customer.', async (p) => { await aroute(p, 'inbox')(); await p.locator('[data-rk]').first().click(); await p.waitForSelector('.sheet.on #askv'); await p.fill('#askv', 'Touch-up booked for Friday at no charge.'); await sleep(300); }, { once: true });
  await desk.keyboard.press('Escape'); await sleep(300);
  await step(owner, 'growth', 'Growth: what VectorScale did for you', 'Customers who came back after a reminder, messages, card taps, enquiries and Google rating.', aroute(owner, 'growth'));
  await step(owner, 'campaign', 'Build a campaign', 'Choose who, write a short message, see how many can receive it.', async (p) => { await aroute(p, 'growth')(); await p.click('#newcamp, #newcamp2'); await p.waitForSelector('#cpv b'); await p.fill('#cnm', 'Come back soon'); await p.fill('#cmsg', 'Hi! We miss you. Enjoy 20% off your next visit this week.'); await sleep(300); }, { once: true });
  await step(owner, 'campaign-sent', 'Campaign queued', 'Messages go out on WhatsApp, respecting consent, quiet hours and daily limits.', async (p) => { await p.click('#cgo'); await sleep(1000); }, { once: true });

  /* ================= 9. Close the day ================= */
  chap('09-close', '9. Close the day', 'Receptionist and owner', 'At night the receptionist counts the cash. A difference needs a short note; the owner gets a summary.');
  await step(desk, 'close', 'Close the day', 'Expected cash, UPI and card from today\'s bills. Anything still pending is flagged.', aroute(desk, 'closing'), { sizes: ['phone', 'tablet', 'desktop'] });
  await step(desk, 'close-diff', 'Count the cash', 'Type the amount; the difference appears at once and asks for a note.', async (p) => { await aroute(p, 'closing')(); await p.fill('#cc', '100'); await p.fill('#cn', 'Paid for tea and change given.'); await sleep(300); }, { once: true });
  await step(desk, 'closed', 'Day closed', 'The day is locked. Only the owner can reopen it (with a reason).', async (p) => { await p.click('#cgo'); await sleep(1200); }, { once: true });
  await step(owner, 'today-closed', 'Owner sees it closed', 'The end-of-day line shows whether the cash matched.', aroute(owner, 'today'));

  /* ================= 10. Reports and network ================= */
  chap('10-reports', '10. Reports and the whole network', 'Owner and agency', 'The owner reads the numbers and sends a monthly report; the agency watches all clients and can roll back changes.');
  await step(owner, 'insights', 'Insights', 'Sales by day, what earns the most, stylists, money on cards and discounts.', aroute(owner, 'insights?p=30'), { sizes: ['phone', 'tablet', 'tabletL', 'desktop'] });
  await step(owner, 'customers', 'Customers', 'How many are active, members and lapsed. Search and add.', aroute(owner, 'customers'));
  await step(owner, 'customer-sheet', 'A customer in detail', 'History, balances and quick actions.', async (p) => { await aroute(p, 'customers')(); await p.locator('#cl [data-id]').first().click(); await p.waitForSelector('.sheet.on'); await sleep(600); }, { once: true });
  await owner.keyboard.press('Escape'); await sleep(300);
  await step(owner, 'report', 'Monthly report', 'Create last month\'s report, read it, send it to the owner with a note.', async (p) => { await aroute(p, 'growth')(); await p.click('#rgen'); await sleep(1500); }, { once: true });
  const ag2 = await staffPage(browser, 'admin@vectorscale.in', 'admin1234');
  await step(ag2, 'bulk-preview', 'Agency previews a change for many salons', 'See how many salons would change before applying anything.', async (p) => { await aroute(p, 'clients')(); await p.locator('[data-b]').first().check(); await p.click('#chg'); await p.waitForSelector('#bprev'); await p.fill('#bkey', 'booking.max_days_ahead'); await p.fill('#bval', '30'); await p.click('#bprev'); await p.waitForSelector('#bout .banner', { timeout: 8000 }); await sleep(400); }, { who: 'Agency', once: true });
  await step(ag2, 'network', 'Network health', 'Every client with health score, alerts and recent bulk changes (roll back with one tap).', aroute(ag2, 'clients'), { who: 'Agency' });

  /* ================= Appendix ================= */
  chap('11-appendix', 'Appendix: empty, closed and edge states', 'Everyone', 'What people see when there is nothing yet, when the salon is closed, or when something goes wrong.');
  const bare2 = await staffPage(browser, 'bare@example.in', 'bare1234');
  await step(bare2, 'e-customers', 'No customers yet', 'Empty screens say what to do next.', aroute(bare2, 'customers'));
  await step(bare2, 'e-cal', 'Empty calendar', 'A button to book the first appointment.', aroute(bare2, 'calendar'));
  await step(bare2, 'e-inbox', 'All caught up', 'Inbox with nothing to do.', aroute(bare2, 'inbox'));
  const gp2 = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await step(gp2, 'closed-day', 'Customer picks a closed day', 'Closed days and holidays are greyed out and explained.', async (p) => { const d = (() => { for (let k = 1; k < 20; k++) { const x = new Date(Date.now() + 5.5 * 3600e3 + k * 86400e3); if (x.getUTCDay() === 2) return x.toISOString().slice(0, 10); } })(); await p.goto(`${BASE}/${SLUG}/book/time?item=${A.id}&date=${d}&month=${d.slice(0, 7)}`); await sleep(500); }, { who: 'Customer' });
  await step(gp2, 'login-gate', 'Appointments need a login', 'Logged-out customers are asked to log in; their place in the flow is remembered.', async (p) => { await p.goto(`${BASE}/${SLUG}/appointments`); await sleep(400); }, { who: 'Customer' });
  await step(gp2, 'empty-search', 'No search results', 'A friendly message and a way back.', async (p) => { await p.goto(`${BASE}/${SLUG}/services?q=zzzz`); await sleep(400); }, { who: 'Customer' });
  await step(owner, 'offline', 'Offline', 'The staff app says clearly when the internet is down.', async (p) => { await aroute(p, 'counter')(); await p.context().setOffline(true); await p.evaluate(() => window.dispatchEvent(new Event('offline'))); await sleep(500); }, { once: true });
  await owner.context().setOffline(false);

  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
  console.log(`\n${manifest.reduce((a, c) => a + c.steps.length, 0)} steps captured, ${problems.length} problems`); problems.forEach((p) => console.log(' - ' + p));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
