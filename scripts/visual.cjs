/* Visual protocol runner for customer-app templates (docs/UI_TEMPLATES_SPEC.md section 8).
 * node scripts/visual.cjs [--out DIR] [--viewports a,b] [--palettes default,yellow] [--slug glamour-studio] [--only screen,screen]
 * Needs a running, seeded server (BASE_URL, default http://localhost:3000) and playwright + axe-core resolvable. */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = arg('out', 'test-results/visual');
const SLUG = arg('slug', 'glamour-studio');
const VIEWPORTS = { '360x640': [360, 640], '375x667': [375, 667], '390x844': [390, 844], '412x915': [412, 915], '768x1024': [768, 1024], '1280x800': [1280, 800], '1440x900': [1440, 900] };
const vpNames = arg('viewports', Object.keys(VIEWPORTS).join(',')).split(',');
const TEMPLATE = arg('template', '');
const only = arg('only', '') ? arg('only').split(',') : null;
const MODES = arg('modes', 'default').split(',');
const PALETTES = { default: null, plum: { primary: '#8E3B6B', accent: '#B0306A', background: '#FBF1F6', text: '#2A1B25', muted: '#6E5F69' }, yellow: { primary: '#F2B705', accent: '#B45309', background: '#FFFBEA', text: '#2B2412', muted: '#6B6140' } };
const axeSrc = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
fs.mkdirSync(OUT, { recursive: true });

async function api(page, method, p, body) {
  return page.evaluate(async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined, credentials: 'same-origin' }); return { status: r.status, json: await r.json().catch(() => null) }; }, [method, p, body]);
}
async function loginCustomer(page, bid, phone, name) {
  await page.goto(`${BASE}/${SLUG}/login`);
  const a = await api(page, 'POST', `/api/v1/public/${bid}/auth/request-otp`, { phone });
  let v = await api(page, 'POST', `/api/v1/public/${bid}/auth/verify-otp`, { phone, code: a.json.dev_code });
  if (v.json && v.json.needs_profile) v = await api(page, 'POST', `/api/v1/public/${bid}/auth/verify-otp`, { phone, code: a.json.dev_code, name, consent: true });
  return v.status;
}

const checks = `(() => {
  const issues = [];
  const de = document.documentElement, vw = innerWidth;
  if (de.scrollWidth > vw + 1) issues.push('horizontal scroll: ' + de.scrollWidth + ' > ' + vw);
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const desc = (el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '') + ' "' + (el.textContent || '').trim().slice(0, 24) + '"';
  // clipped text: overflow without ellipsis/clamp
  for (const el of document.querySelectorAll('body *')) {
    if (!vis(el) || el.closest('svg,.sr,script,style,.chips,.hscroll,[hidden]')) continue;
    const cs = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && ['hidden', 'clip'].includes(cs.overflowX) && cs.textOverflow !== 'ellipsis' && !el.matches('.media,.avatar,.mapart,.mark,.mycard,.banner,.steps i,.splash *,.welcome .bg')) issues.push('clipped text (x): ' + desc(el));
    if (cs.webkitLineClamp === 'none' && el.scrollHeight > el.clientHeight + 2 && ['hidden', 'clip'].includes(cs.overflowY) && el.clientHeight > 0 && !el.matches('.media,.avatar,.mapart,.mark,.banner,.mycard,.welcome,.splash,.bsheet,.hero-img,.visual,.panel,.dhero *')) issues.push('clipped text (y): ' + desc(el));
  }
  // interactive overlap
  const sel = 'a[href],button,input:not([type=hidden]):not(.sr),select,textarea,summary,label.slot,label.pick,label.opt';
  const els = [...document.querySelectorAll(sel)].filter((e) => vis(e) && !e.closest('[hidden],.bsheet:not(.open),.splash,.sr') && !(e.tagName === 'INPUT' && e.closest('label.slot,label.pick,label.opt,.switch,.stars-in,.check')));
  const rects = els.map((e) => [e, e.getBoundingClientRect()]);
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const [a, ra] = rects[i], [b, rb] = rects[j];
    if (a.contains(b) || b.contains(a)) continue;
    const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (ox > 2 && oy > 2) {
      const fixed = (e) => getComputedStyle(e).position === 'fixed' || !!e.closest('.bottom-nav,.cta-bar,.appbar,.topbar,.cartbar');
      if (fixed(a) !== fixed(b)) continue; // scroll-under of fixed bars is checked separately
      issues.push('overlap: ' + desc(a) + ' x ' + desc(b));
    }
  }
  // small tap targets
  for (const [e, r] of rects) if ((r.width < 40 || r.height < (innerWidth < 1024 ? 40 : 24)) && !e.closest('.pill,.hscroll') && !e.matches('.pill,.nm') && e.tagName !== 'INPUT' && !(e.tagName === 'A' && getComputedStyle(e).display === 'inline')) issues.push('tap target ' + Math.round(r.width) + 'x' + Math.round(r.height) + ': ' + desc(e));
  // content hidden under fixed bottom bars at the end of the page
  const bars = [...document.querySelectorAll('.bottom-nav .tabs,.cta-bar,.cartbar')].filter((e) => vis(e) && getComputedStyle(e.closest('.cta-bar,.bottom-nav,.cartbar')).position === 'fixed');
  if (bars.length) {
    const top = Math.min(...bars.map((b) => b.getBoundingClientRect().top));
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    const last = [...document.querySelectorAll('.app > .page *, .app > .page')].filter((e) => vis(e) && e.children.length === 0 && !e.closest('.cta-bar,.bottom-nav'));
    const bottom = Math.max(0, ...last.map((e) => e.getBoundingClientRect().bottom));
    if (bottom > top + 1 && bottom < innerHeight + 100) issues.push('content under fixed bar: ' + Math.round(bottom) + ' > ' + Math.round(top));
    scrollTo({ top: 0, behavior: 'instant' });
  }
  return issues;
})()`;

const SCREENS = (ctx) => [
  ['welcome', '/welcome', 'guest'], ['home', '/', 'guest'], ['home-in', '/', 'user'], ['login', '/login', 'guest'], ['services', '/services', 'guest'], ['services-q', '/services?q=zzz', 'guest'],
  ['service', `/service/${ctx.svc}`, 'guest'], ['service-member', `/service/${ctx.svc}`, 'member'], ['stylist', `/book/stylist?item=${ctx.simple}`, 'guest'], ['time', `/book/time?item=${ctx.simple}`, 'guest'],
  ['time-closed', `/book/time?item=${ctx.simple}&date=${ctx.closedDay}&month=${ctx.closedDay.slice(0, 7)}`, 'guest'], ['time-holiday', `/book/time?item=${ctx.simple}&date=${ctx.holiday}&month=${ctx.holiday.slice(0, 7)}`, 'guest'],
  ['multi-stylist', `/book/stylist?cart=${ctx.multi}`, 'guest'], ['multi-time', `/book/time?cart=${ctx.multi}`, 'guest'], ['multi-summary', `/book/summary?cart=${ctx.multi}&staff=any&start=${encodeURIComponent(ctx.summaryStart)}`, 'user'], ['services-add', `/services?cart=${ctx.simple}`, 'guest'], ['service-add', `/service/${ctx.svc}?cart=${ctx.simple}`, 'guest'],
  ['summary', `/book/summary?item=${ctx.simple}&staff=any&start=${encodeURIComponent(ctx.summaryStart)}`, 'user'], ['confirmed', `/booking/${ctx.booking}/confirmed`, 'user'],
  ['appointments', '/appointments', 'user'], ['appointments-out', '/appointments', 'guest'], ['appointments-past', '/appointments?tab=past', 'user'], ['reschedule', `/appointments/${ctx.booking}/reschedule`, 'user'],
  ['profile', '/profile', 'member'], ['profile-out', '/profile', 'guest'], ['profile-edit', '/profile/edit', 'user'], ['history', '/profile/history', 'member'],
  ['offers', '/offers', 'guest'], ['gallery', '/gallery', 'guest'], ['reviews', '/reviews', 'guest'], ['faq', '/faq', 'guest'], ['about', '/about', 'guest'],
  ['tap', '/t/glam', 'guest', true], ['card-request', '/card', 'guest'], ['bill', ctx.billUrl, 'guest'], ['card', ctx.cardUrl, 'guest'], ['feedback', ctx.feedbackUrl, 'guest'], ['request', '/book/request', 'guest'],
];

(async () => {
  const browser = await chromium.launch();
  const report = [];
  const setup = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const sp = await setup.newPage();
  const biz = await (await fetch(`${BASE}/${SLUG}/manifest.json`)).json().catch(() => ({}));
  void biz;
  // discover ids through the public API as a logged-in customer
  await sp.goto(`${BASE}/${SLUG}`);
  const html = await sp.content();
  const bid = JSON.parse(html.match(/id="vs-cfg">([^<]+)</)[1]).bid;
  const ctx = {};
  const owner = await browser.newContext(); const op = await owner.newPage(); await op.goto(`${BASE}/${SLUG}/login`);
  await api(op, 'POST', '/api/v1/auth/login', { email: 'owner@glamour.in', password: 'owner1234' });
  const original = (await api(op, 'GET', `/api/v1/businesses/${bid}/site`)).json;
  const restoreKey = original && original.template && original.template.key;
  if (TEMPLATE && SLUG === 'glamour-studio') { const r = await api(op, 'POST', `/api/v1/businesses/${bid}/site/template`, { template_key: TEMPLATE }); const pub = await api(op, 'POST', `/api/v1/businesses/${bid}/site/publish`, {}); if (r.status !== 200 || pub.status !== 200) console.log('template switch problem', r.status, pub.status, JSON.stringify(pub.json).slice(0, 200)); }
  const rnd = String(10000000 + Math.floor(Math.random() * 89999999)); await loginCustomer(sp, bid, '98' + rnd.slice(0, 8), 'Visual Tester');
  const svcPage = await (await sp.request.get(`${BASE}/${SLUG}/services`)).text();
  const ids = [...svcPage.matchAll(/\/service\/([0-9a-f-]{36})/g)].map((m) => m[1]);
  const uniq = [...new Set(ids)];
  ctx.svc = process.env.SVC_ID || uniq[1] || uniq[0];
  // a service without options for the direct flow screens
  for (const id of uniq) { const d = await api(sp, 'GET', `/api/v1/public/${bid}/services/${id}`); if (d.json && !d.json.variants.length && !d.json.addons.length) { ctx.simple = id; break; } }
  for (const id of uniq) { if (id === ctx.simple) continue; const d = await api(sp, 'GET', `/api/v1/public/${bid}/services/${id}`); if (d.json && !d.json.variants.length && !d.json.addons.length) { ctx.other = id; break; } }
  ctx.simple = ctx.simple || uniq[0]; ctx.other = ctx.other || uniq[1] || uniq[0];
  ctx.multi = ctx.simple === ctx.other ? ctx.simple : `${ctx.simple},${ctx.other}`;
  const today = new Date(Date.now() + 5.5 * 3600e3);
  const ymd = (d) => d.toISOString().slice(0, 10);
  const day = (n) => ymd(new Date(today.getTime() + n * 86400e3));
  // pick a closed Tuesday and the holiday, a free start tomorrow+
  for (let n = 1; n < 20; n++) { const d = new Date(today.getTime() + n * 86400e3); if (d.getUTCDay() === 2) { ctx.closedDay = ymd(d); break; } }
  ctx.holiday = day(9);
  let startIso = null;
  for (let n = 2; n < 12 && !startIso; n++) { const r = await api(sp, 'GET', `/api/v1/public/${bid}/availability/slots?item_id=${ctx.simple}&date=${day(n)}`); const s = r.json && r.json.slots && r.json.slots.length > 10 && r.json.slots[3]; if (s) { startIso = s.start_at; ctx.summaryStart = r.json.slots[9].start_at; } }
  ctx.start = startIso;
  const bk = await api(sp, 'POST', `/api/v1/public/${bid}/bookings`, { item_id: ctx.simple, start_at: startIso });
  ctx.booking = bk.json.id;
  // bill / card / feedback links from the database through the staff API
  const adm = await api(sp, 'POST', '/api/v1/auth/login', { email: 'owner@glamour.in', password: 'owner1234' });
  const orders = await api(sp, 'GET', `/api/v1/businesses/${bid}/bills?limit=1`);
  const first = Array.isArray(orders.json) ? orders.json[0] : (orders.json && (orders.json.items || orders.json.bills || [])[0]);
  ctx.billUrl = ctx.cardUrl = ctx.feedbackUrl = '/offline';
  if (first) {
    const links = await api(sp, 'GET', `/api/v1/businesses/${bid}/bills/${first.id}`);
    const l = links.json && (links.json.links || {});
    const strip = (u) => (u ? new URL(u).pathname : null);
    ctx.billUrl = strip(l.bill_url) || ctx.billUrl; ctx.feedbackUrl = strip(l.feedback_url) || ctx.feedbackUrl; ctx.cardUrl = strip(l.card_url) || ctx.cardUrl;
  }
  const uState = await setup.storageState();
  await setup.close();

  // member customer: buys a membership at the counter through the API
  const member = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await member.newPage();
  await mp.goto(`${BASE}/${SLUG}/login`);
  await loginCustomer(mp, bid, '97' + String(10000000 + Math.floor(Math.random() * 89999999)).slice(0, 8), 'Meera Member');
  const mState = await member.storageState();
  // make this customer a real member (and give them a prepaid card) through the staff API
  if (SLUG === 'glamour-studio') {
    const adminCtx = await browser.newContext(); const ap = await adminCtx.newPage(); await ap.goto(`${BASE}/${SLUG}/login`);
    await api(ap, 'POST', '/api/v1/auth/login', { email: 'owner@glamour.in', password: 'owner1234' });
    const me = await api(mp, 'GET', `/api/v1/public/${bid}/me`);
    const prods = await api(ap, 'GET', `/api/v1/businesses/${bid}/products`);
    const plist = Array.isArray(prods.json) ? prods.json : []; const mem = plist.find((x) => x.type === 'membership'), pre = plist.find((x) => x.type === 'prepaid');
    if (me.json && mem && pre) await api(ap, 'POST', `/api/v1/businesses/${bid}/bills`, { customer_id: me.json.customer.id, lines: [{ product_id: mem.id }, { product_id: pre.id }], payments: [{ mode: 'upi', amount_paise: mem.price_paise + pre.price_paise }] });
    await adminCtx.close();
  }
  await member.close();
  const guestState = { cookies: [], origins: [] };

  const stateFor = { guest: guestState, user: uState, member: mState };
  const list = SCREENS(ctx).filter((s) => !only || only.includes(s[0]));
  for (const mode of MODES) for (const vpName of vpNames) {
    const [w, h] = VIEWPORTS[vpName];
    for (const [name, url, who, noSlug] of list) {
      const palette = mode.startsWith('pal-') ? PALETTES[mode.slice(4)] : null;
      const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, storageState: stateFor[who], reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference' });
      await context.addInitScript((slug) => { try { localStorage.setItem('vs_w_' + slug, '1'); sessionStorage.setItem('vs_s_' + slug, '1'); } catch (e) {} }, SLUG);
      if (mode === 'slow') { /* slow 4G is applied below with CDP */ }
      const page = await context.newPage();
      const errors = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
      page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
      page.on('requestfailed', (r) => errors.push('request failed: ' + r.url()));
      page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/ics')) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
      if (mode === 'slow') { const cdp = await context.newCDPSession(page); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 }); }
      const full = url.startsWith('/t/') || noSlug ? url : url.startsWith('/' + SLUG) ? url : `/${SLUG}${url === '/' ? '' : url}`;
      const target = url.startsWith('/t/') ? url : full;
      try {
        await page.goto(BASE + target, { waitUntil: mode === 'slow' ? 'domcontentloaded' : 'networkidle', timeout: 60000 });
        if (palette) await page.evaluate(async (c) => { const p = await import('/static/palette.js'); const cs = getComputedStyle(document.documentElement); const base = {}; ['primary', 'accent', 'background', 'surface', 'text', 'muted'].forEach((k) => (base[k] = cs.getPropertyValue('--' + k).trim())); const col = p.autoFixPalette({ ...base, ...c }); const d = p.deriveTokens(col); const r = document.documentElement.style; Object.keys(col).forEach((k) => r.setProperty('--' + k, col[k])); Object.keys(d).forEach((k) => r.setProperty('--' + k, d[k])); const rgb = p.parseHex(d.shadow); r.setProperty('--shadow-rgb', rgb.r + ' ' + rgb.g + ' ' + rgb.b); }, palette);
        await page.waitForTimeout(mode === 'slow' ? 300 : 1100);
        const file = `${OUT}/${mode}/${vpName}/${name}.png`;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
        await page.screenshot({ path: file.replace(/\.png$/, '.v.png'), animations: 'disabled' });
        const issues = await page.evaluate(checks);
        await page.addScriptTag({ content: axeSrc });
        const axe = await page.evaluate(async () => { const r = await axe.run(document, { resultTypes: ['violations'] }); return r.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => v.id + ' (' + v.impact + '): ' + v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')); });
        const all = [...issues, ...axe.map((a) => 'axe ' + a), ...errors];
        report.push({ mode, vp: vpName, screen: name, issues: all });
        if (all.length) console.log(`[${mode} ${vpName} ${name}]\n  ` + all.slice(0, 8).join('\n  '));
      } catch (e) { report.push({ mode, vp: vpName, screen: name, issues: ['run error: ' + e.message] }); console.log(`[${mode} ${vpName} ${name}] run error ${e.message}`); }
      await context.close();
    }
  }
  if (TEMPLATE && restoreKey && SLUG === 'glamour-studio') { await api(op, 'POST', `/api/v1/businesses/${bid}/site/template`, { template_key: restoreKey }); await api(op, 'POST', `/api/v1/businesses/${bid}/site/publish`, {}); }
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
  const bad = report.filter((r) => r.issues.length);
  console.log(`\n${report.length} screens checked, ${bad.length} with issues`);
  await browser.close();
  process.exit(bad.length ? 1 : 0);
})();
