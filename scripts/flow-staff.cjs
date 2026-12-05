/* End-to-end walk-through of the staff app jobs (what a receptionist and an owner actually do).
 *   node scripts/flow-staff.cjs [--viewport 390x844]   (needs the running, seeded server; writes data into the demo salon) */
const { chromium } = require('playwright');
const { execSync } = require('node:child_process');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const [W, H] = arg('viewport', '390x844').split('x').map(Number);
const resetRate = () => { try { execSync(`psql ${process.env.DATABASE_URL || 'postgres://vs_owner:vs@localhost/vectorscale'} -qc "update rate_limits set reset_at = now() - interval '1 minute'"`); } catch { /* optional */ } };
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const phone = '9' + String(Date.now()).slice(-9);

async function session(browser, email, password) {
  resetRate();
  const ctx = await browser.newContext({ viewport: { width: W, height: H } }); const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const r = await page.request.post(BASE + '/api/v1/auth/login', { data: { email, password } }); if (!r.ok()) throw new Error('login ' + r.status());
  await page.goto(BASE + '/app'); await page.waitForSelector('#m .card,#m .stats,#m .searchbox,#m .banner,#m .daynav', { timeout: 15000 });
  return { page, errs, ctx };
}
const toastText = (p) => p.locator('#toast').innerText().catch(() => '');
const go = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForFunction(() => !document.querySelector('#m .skel'), null, { timeout: 15000 }); await p.waitForTimeout(300); };

(async () => {
  const browser = await chromium.launch();
  console.log('Receptionist');
  let { page: p, errs } = await session(browser, 'desk@glamour.in', 'desk1234');
  ok(await p.locator('#title').innerText() === 'Counter', 'lands on Counter');
  // new customer
  await p.click('#newc'); await p.fill('#ncn', 'Flow Test ' + phone.slice(-4)); await p.fill('#ncp', phone); await p.click('#nc button[type=submit]');
  await p.waitForSelector('.sheet.on #cb', { timeout: 8000 }); ok(true, 'new customer saved and sheet opened');
  // bill with two services
  await p.click('.sheet.on #cb'); await p.waitForSelector('#bl [data-add]'); const svc = p.locator('#bl [data-add]');
  await svc.nth(0).click(); await p.waitForTimeout(200);
  if (await p.locator('#bl-var [data-v]').count()) await p.locator('#bl-var [data-v]').first().click();
  await svc.nth(1).click(); await p.waitForTimeout(200);
  if (await p.locator('#bl-var [data-v]').count()) await p.locator('#bl-var [data-v]').first().click();
  await p.waitForFunction(() => document.querySelectorAll('#bl-lines .bill-line').length >= 2); ok(true, 'two services on one bill');
  await p.waitForFunction(() => !document.querySelector('#save').disabled, null, { timeout: 8000 }); const total = await p.locator('#bl-total').innerText(); ok(/₹/.test(total) && !/\$/.test(total), 'total shown in rupees: ' + total);
  await p.click('[data-m=upi]'); await p.click('#save'); await p.waitForSelector('#again', { timeout: 10000 }); ok(/Bill #\d+ saved/.test(await p.locator('.sheet.on .sbody h3').first().innerText()), 'bill saved'); await p.click('#done');
  // book appointment
  await p.click('#book'); await p.fill('#bcq', 'Flow Test'); await p.waitForSelector('#bcr [data-id]'); await p.click('#bcr [data-id]'); await p.locator('#bk-svc [data-i]').first().click();
  await p.click('#bgo'); await p.waitForTimeout(800); ok(/Booked/.test(await toastText(p)), 'appointment booked: ' + (await toastText(p)).slice(0, 60));
  // calendar, inbox, closing
  await go(p, 'calendar'); ok(await p.locator('.daynav').count() === 1, 'calendar opens');
  if (await p.locator('[data-arr]').count()) { await p.locator('[data-arr]').first().click(); await p.waitForTimeout(600); ok(/arrived/i.test(await toastText(p)), 'customer marked arrived'); }
  await go(p, 'inbox'); ok(await p.locator('#m .card, #m .empty').count() > 0, 'inbox opens');
  await go(p, 'closing'); const closed = await p.locator('#cgo').count() === 0;
  if (!closed) { await p.fill('#cc', '100'); await p.waitForTimeout(200); ok(await p.locator('#cdiff .badge').count() === 1, 'cash difference shown'); await p.fill('#cn', 'flow test'); await p.click('#cgo'); await p.waitForTimeout(800); ok(/closed/i.test(await toastText(p)), 'day closed'); }
  else ok(true, 'day already closed');
  await go(p, 'customers'); ok(await p.locator('#cl [data-id]').count() > 0, 'customers list');
  ok(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs[0] : '')); await p.context().close();

  console.log('Owner');
  ({ page: p, errs } = await session(browser, 'owner@glamour.in', 'owner1234'));
  ok(await p.locator('#title').innerText() === 'Today', 'lands on Today');
  await go(p, 'insights?p=7'); ok(await p.locator('.stats .stat').count() >= 4, 'insights');
  await go(p, 'settings?s=services'); await p.click('#addsvc'); await p.fill('#in', 'Flow Test Service'); await p.fill('#ip', '123'); await p.click('#isv'); await p.waitForTimeout(800); ok(/Saved/.test(await toastText(p)), 'service added');
  await go(p, 'settings?s=rules'); const sw = p.locator('[data-fk="booking.online_auto_confirm"]'); const before = await sw.isChecked(); await sw.click(); await p.waitForTimeout(700); ok(/Saved/.test(await toastText(p)), 'rule saved'); await p.locator('[data-fk="booking.online_auto_confirm"]').setChecked(before); await p.waitForTimeout(600);
  await go(p, 'settings?s=look'); await p.click('[data-l=orchid]'); await p.waitForTimeout(800); ok(await p.evaluate(() => document.documentElement.dataset.look) === 'orchid', 'staff look switches to Orchid'); await p.click('#lr'); await p.waitForTimeout(600);
  await go(p, 'growth'); await p.click('#newcamp, #newcamp2'); await p.waitForSelector('#cpv .money, #cpv b', { timeout: 8000 }); ok(/can receive/.test(await p.locator('#cpv').innerText()), 'campaign audience preview'); await p.keyboard.press('Escape');
  await go(p, 'site'); ok(await p.locator('#pub').count() === 1, 'website editor');
  await go(p, 'look'); ok(await p.locator('#savecol').count() === 1, 'customer app colours and loading screen editor');
  ok(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs[0] : '')); await p.context().close();

  console.log('Agency');
  ({ page: p, errs } = await session(browser, 'admin@vectorscale.in', 'admin1234'));
  ok(await p.locator('#title').innerText() === 'All clients', 'lands on All clients');
  await p.locator('[data-b]').first().check(); await p.click('#chg'); await p.waitForSelector('#bprev'); await p.fill('#bkey', 'booking.max_days_ahead'); await p.fill('#bval', '30'); await p.click('#bprev'); await p.waitForSelector('#bout .banner', { timeout: 8000 }); ok(true, 'bulk change preview'); await p.keyboard.press('Escape');
  ok(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs[0] : '')); await p.context().close();
  await browser.close(); console.log(fails ? `\n${fails} check(s) failed` : '\nAll checks passed'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
