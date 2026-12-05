/* Staff app visual + layout + accessibility run.
 *   node scripts/visual-staff.cjs [--out test-results/staff] [--roles owner,reception,agency] [--viewports 360x640,...] [--modes default,pal-yellow,orchid] [--only today,counter]
 * Needs the running, seeded server (BASE_URL, default http://localhost:3000). Screens are saved as <out>/<mode>/<role>/<viewport>/<screen>.png */
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = arg('out', 'test-results/staff');
const VPS = { '360x640': [360, 640], '390x844': [390, 844], '768x1024': [768, 1024], '1280x800': [1280, 800], '1440x900': [1440, 900] };
const vps = arg('viewports', '360x640,390x844,768x1024,1280x800,1440x900').split(',');
const modes = arg('modes', 'default,pal-yellow,orchid').split(',');
const only = arg('only', '') ? arg('only').split(',') : null;
const ROLES = {
  owner: { email: 'owner@glamour.in', password: 'owner1234', screens: ['today', 'counter', 'calendar', 'inbox', 'insights', 'customers', 'growth', 'closing', 'settings', 'settings?s=team', 'settings?s=cards', 'settings?s=rules', 'settings?s=look', 'site', 'look', 'look?t=loading', 'look?t=welcome', 'look?t=preview'] },
  reception: { email: 'desk@glamour.in', password: 'desk1234', screens: ['counter', 'calendar', 'inbox', 'closing', 'customers'] },
  empty: { email: 'bare@example.in', password: 'bare1234', screens: ['today', 'counter', 'calendar', 'inbox', 'insights', 'customers', 'growth', 'closing', 'settings', 'settings?s=services', 'settings?s=team', 'settings?s=cards', 'site'] },
  agency: { email: 'admin@vectorscale.in', password: 'admin1234', screens: ['clients', 'clients?f=alerts', 'today', 'look'] },
};
const roles = arg('roles', 'owner,reception,agency,empty').split(',');
const axeSrc = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const PAL = { 'pal-yellow': { look: 'blush', colors: { primary: '#F2C230', accent: '#8A5A00' }, match: false }, orchid: { look: 'orchid', colors: {}, match: false } };

const layoutCheck = () => {
  const issues = []; const vw = innerWidth; const desc = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' "' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24) + '"';
  if (document.documentElement.scrollWidth > vw + 1) issues.push('horizontal scroll: ' + document.documentElement.scrollWidth + ' > ' + vw);
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') continue;
    if (e.closest('.chips,.tabs-h,.sheet:not(.on),#scrim,svg,.chart,.skel,.sr,#toast,.progress')) continue;
    if (r.right > vw + 1 && cs.position !== 'fixed' && !e.closest('.chips,.tabs-h')) issues.push('overflows right: ' + desc(e));
    if (['BUTTON', 'A', 'SELECT'].includes(e.tagName) && !e.closest('summary') && (r.width < 36 || r.height < 36) && !e.closest('.list,.chart')) issues.push('small tap target ' + Math.round(r.width) + 'x' + Math.round(r.height) + ': ' + desc(e));
    if (e.matches('h1,h2,h3,.t,.s,p,label:not(.swatchbtn):not(.datebtn)') && e.scrollWidth > e.clientWidth + 2 && ['hidden', 'clip'].includes(cs.overflowX) && cs.textOverflow !== 'ellipsis') issues.push('clipped text: ' + desc(e));
  }
  return issues;
};

(async () => {
  const browser = await chromium.launch();
  let screens = 0, bad = 0; const report = [];
  for (const mode of modes) for (const role of roles) {
    const R = ROLES[role]; const list = R.screens.filter((s) => !only || only.includes(s.split('?')[0]));
    for (const vp of vps) {
      const [w, hgt] = VPS[vp];
      const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference', deviceScaleFactor: 1 });
      const page = await ctx.newPage(); const errors = [];
      page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource.*(401|404)/.test(m.text())) errors.push('console: ' + m.text().slice(0, 140)); });
      try { require('node:child_process').execSync(`psql ${process.env.DATABASE_URL || 'postgres://vs_owner:vs@localhost/vectorscale'} -qc "update rate_limits set reset_at = now() - interval '1 minute'"`); } catch { /* optional */ }
      const login = await page.request.post(BASE + '/api/v1/auth/login', { data: { email: R.email, password: R.password } });
      if (!login.ok()) { console.error('login failed for', role, login.status()); await ctx.close(); continue; }
      await page.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#m', { timeout: 15000 });
      const biz = await page.evaluate(() => BIZ?.id);
      if (PAL[mode]) await page.evaluate(([id, p]) => { localStorage['vs.look.' + id] = JSON.stringify(p); }, [biz, PAL[mode]]);
      const dir = path.join(OUT, mode, role, vp); fs.mkdirSync(dir, { recursive: true });
      for (const s of list) {
        errors.length = 0;
        await page.goto(BASE + '/app#' + s); await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#m', { timeout: 15000 }); await page.waitForTimeout(700);
        await page.waitForFunction(() => !document.querySelector('#m .skel'), null, { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(250);
        const issues = await page.evaluate(layoutCheck);
        await page.addScriptTag({ content: axeSrc });
        const axe = await page.evaluate(async () => { const r = await axe.run(document, { resultTypes: ['violations'] }); return r.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => v.id + ' (' + v.impact + '): ' + v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')); });
        const name = s.replace(/[?=&]/g, '-'); await page.screenshot({ path: path.join(dir, name + '.png'), fullPage: true });
        const all = [...issues, ...axe.map((a) => 'axe ' + a), ...errors]; screens++;
        if (all.length) { bad++; report.push({ mode, role, vp, screen: s, issues: all }); console.log(`✗ ${mode}/${role}/${vp}/${s}\n   ` + all.slice(0, 8).join('\n   ')); }
      }
      await ctx.close();
    }
  }
  await browser.close(); fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
  console.log(`\n${screens} screens checked, ${bad} with issues`); process.exit(bad ? 1 : 0);
})();
