const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const step = async (name, fn) => { try { await fn(); console.log('OK  ', name); } catch (e) { console.log('FAIL', name, e.message.split('\n')[0]); } };
  const base = process.env.BASE_URL ?? 'http://localhost:3000';
  await step('login as reception', async () => {
    await page.goto(base + '/app');
    await page.fill('input[name=email]', 'desk@glamour.in');
    await page.fill('input[name=password]', 'desk1234');
    await page.click('text=Log in');
    await page.waitForSelector('header');
  });
  await step('counter: search + open customer', async () => {
    await page.goto(base + '/app#counter'); await page.waitForSelector('#q');
    await page.fill('#q', 'Neha');
    await page.waitForSelector('#res [data-id]');
    await page.click('#res [data-id]');
    await page.waitForSelector('#cb');
  });
  await step('bill: add facial, staff, save', async () => {
    await page.click('#cb');
    await page.waitForSelector('#add');
    const val = await page.$eval('#add', (s) => [...s.options].find((o) => o.text.startsWith('Facial')).value);
    await page.selectOption('#add', val);
    await page.click('#addb');
    await page.waitForSelector('[data-st]');
    await page.selectOption('[data-st="0"]', { index: 1 });
    await page.waitForFunction(() => document.querySelector('#pv')?.textContent.includes('Total'));
    await page.click('#padd');
    await page.click('#save');
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('saved'));
  });
  await step('calendar', async () => { await page.goto(base + '/app#calendar'); await page.waitForSelector('#cd'); });
  await step('inbox', async () => { await page.goto(base + '/app#inbox'); await page.waitForSelector('text=Inbox'); });
  await step('closing page', async () => { await page.goto(base + '/app#closing'); await page.waitForSelector('text=Close the day'); });
  await step('PIN switch to owner', async () => {
    await page.click('#pinsw'); await page.waitForSelector('[data-id]');
    await page.click('text=Asha (Owner)'); await page.fill('#pin', '1111');
    await page.waitForFunction(() => document.querySelector('header')?.textContent.includes('Asha'));
  });
  await step('owner dashboard', async () => { await page.goto(base + '/app#owner'); await page.waitForSelector('text=This month'); await page.screenshot({ path: (process.argv[2] ?? '.') + '/owner.png', fullPage: true }); });
  await step('growth', async () => { await page.goto(base + '/app#growth'); await page.waitForSelector('text=Campaigns'); });
  await step('setup', async () => { await page.goto(base + '/app#setup'); await page.waitForSelector('text=Onboarding'); });
  await step('site editor', async () => { await page.goto(base + '/app#site'); await page.waitForSelector('text=NFC / QR cards'); });
  await step('public site renders', async () => { await page.goto(base + '/glamour-studio'); await page.waitForSelector('text=Services & prices'); await page.screenshot({ path: (process.argv[2] ?? '.') + '/site.png', fullPage: false }); });
  await step('booking form submit', async () => {
    await page.goto(base + '/glamour-studio/book');
    await page.fill('input[name=name]', 'Smoke Test'); await page.fill('input[name=phone]', '9826011111');
    await page.click('text=Send request'); await page.waitForSelector('text=Request sent');
  });
  await step('agency control centre', async () => {
    const p2 = await browser.newPage();
    p2.on('pageerror', (e) => errors.push('pageerror2: ' + e.message));
    await p2.goto(base + '/app'); await p2.fill('input[name=email]', 'admin@vectorscale.in'); await p2.fill('input[name=password]', 'admin1234'); await p2.click('text=Log in');
    await p2.waitForSelector('header'); await p2.goto(base + '/app#agency'); await p2.waitForSelector('text=Change many at once');
    await p2.fill('#bkey', 'booking.reminder_hours'); await p2.fill('#bval', '4'); await p2.click('#bprev');
    await p2.waitForFunction(() => document.querySelector('#bout')?.textContent.includes('will_change'));
    await p2.screenshot({ path: (process.argv[2] ?? '.') + '/agency.png', fullPage: true });
  });
  console.log('errors:', errors.length ? errors : 'none');
  await browser.close();
})();
