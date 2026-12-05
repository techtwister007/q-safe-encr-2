/* VectorScale staff app core: helpers, theme (same palette engine as the customer app), shell, navigation, shared components.
   Views live in reception.js, owner.js, agency.js, setup.js, look.js and register themselves on VIEWS. See docs/DESIGN_GUIDE.md. */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (p) => p == null ? '' : '₹' + (p / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const IST = 5.5 * 3600e3;
const today = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const fmtDate = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const fmtDT = (iso) => fmtDate(new Date(new Date(iso).getTime() + IST).toISOString()) + ', ' + fmtTime(iso);
const initials = (n) => String(n || '?').replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const ic = (n, c = '') => '<svg class="ic ' + c + '" aria-hidden="true" focusable="false"><use href="/static/staff/icons.svg#i-' + n + '"/></svg>';
const avatar = (n, c = '') => '<span class="avatar ' + c + '" aria-hidden="true">' + h(initials(n)) + '</span>';
const badge = (b) => '<span class="badge ' + (b.tone || '') + '"' + (b.detail ? ' title="' + h(b.detail) + '"' : '') + '>' + h(b.label) + '</span>';
const status = (kind, text) => { const m = { ok: 'circle-check', warn: 'clock', bad: 'triangle-alert', info: 'info' }[kind]; return '<span class="badge ' + kind + '">' + (m ? ic(m) : '') + h(text) + '</span>'; };
const skeleton = (n = 4) => Array.from({ length: n }, (_, i) => '<div class="skel" style="height:' + (i ? 56 : 90) + 'px"></div>').join('');
const empty = (icon, title, text, action) => '<div class="empty"><div class="iconbox">' + ic(icon) + '</div><h3>' + h(title) + '</h3><p>' + h(text || '') + '</p>' + (action || '') + '</div>';
const banner = (kind, html, action) => '<div class="banner ' + kind + '">' + ic({ ok: 'circle-check', warn: 'clock', bad: 'triangle-alert', info: 'info' }[kind]) + '<div class="grow">' + html + '</div>' + (action || '') + '</div>';
const stat = (l, v, d, cls = '') => '<div class="stat ' + cls + '"><span class="l">' + h(l) + '</span><b class="money">' + v + '</b>' + (d ? '<span class="d ' + (/^\+/.test(d) ? 'up' : /^[-−]/.test(d) ? 'down' : '') + '">' + h(d) + '</span>' : '') + '</div>';
const card = (inner, cls = '') => '<section class="card ' + cls + '">' + inner + '</section>';

let ME = null, BIZ = null, AG = null, SITE_BRAND = null, BILL = null;
const VIEWS = {};
const B = (p = '') => '/businesses/' + BIZ.id + p;
const can = (perm) => !BIZ || BIZ.permissions?.includes('*') || BIZ.permissions?.includes(perm);
const isOwner = () => BIZ && (BIZ.role === 'owner' || BIZ.role === 'agency');

/* ---------- api ---------- */
async function api(method, path, body, opts = {}) {
  let r;
  try { r = await fetch('/api/v1' + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' }); }
  catch (e) { const err = new Error('No connection. Check the internet and try again.'); err.offline = true; throw err; }
  const j = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) {
    if (r.status === 401 && !opts.quiet) { showLogin(); const e = new Error('Please log in'); e.status = 401; e.silent = true; throw e; }
    const e = new Error(j?.error?.message || r.statusText); e.status = r.status; e.body = j; throw e;
  }
  return j;
}
async function guard(fn) {
  try { return await fn(); }
  catch (e) { if (e.silent) return; toast(e.message || String(e), { bad: true }); }
}

/* ---------- toast, sheet, dialogs ---------- */
let toastTimer;
function toast(msg, o = {}) {
  if (o === true) o = { bad: true };
  const t = $('#toast'); t.className = o.bad ? 'bad' : ''; t.innerHTML = '<span>' + h(msg) + '</span>';
  if (o.undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { t.classList.remove('on'); o.undo(); }; t.appendChild(b); }
  requestAnimationFrame(() => t.classList.add('on'));
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), o.undo ? 30000 : 3800);
}
const SHEETS = [];
function sheet(title, html, o = {}) {
  const el = document.createElement('div'); el.className = 'sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', title);
  el.innerHTML = '<div class="grab"></div><header><h3>' + h(title) + '</h3><button class="ibtn" data-close aria-label="Close">' + ic('x') + '</button></header><div class="sbody">' + html + '</div>';
  document.body.appendChild(el); SHEETS.push(el); $('#scrim').classList.add('on');
  const api_ = { el, body: $('.sbody', el), close: (v) => { el.classList.remove('on'); SHEETS.splice(SHEETS.indexOf(el), 1); if (!SHEETS.length) $('#scrim').classList.remove('on'); setTimeout(() => el.remove(), 300); o.onClose?.(v); api_.done?.(v); } };
  $('[data-close]', el).onclick = () => api_.close(null);
  requestAnimationFrame(() => { el.classList.add('on'); (o.focus ? $(o.focus, el) : $('input,select,textarea,.btn,button:not([data-close])', el))?.focus(); });
  return api_;
}
function closeSheets() { [...SHEETS].reverse().forEach((s) => $('[data-close]', s).click()); }
/** Ask for a value or a reason in a sheet (replaces prompt()). Resolves to the value, or null when dismissed. */
function ask({ title, text, label, placeholder, ok = 'Save', danger, required = true, type = 'text', value = '' }) {
  return new Promise((res) => {
    const s = sheet(title, (text ? '<p class="muted">' + h(text) + '</p>' : '') + (label !== undefined ? '<div class="field"><label for="askv">' + h(label) + '</label>' + (type === 'textarea' ? '<textarea id="askv" placeholder="' + h(placeholder || '') + '">' + h(value) + '</textarea>' : '<input id="askv" type="' + type + '" placeholder="' + h(placeholder || '') + '" value="' + h(value) + '">') + '</div>' : '') + '<div class="bar end"><button class="soft" id="ask-no">Cancel</button><button class="' + (danger ? 'bad' : '') + '" id="ask-ok">' + h(ok) + '</button></div>', { focus: '#askv' });
    s.done = (v) => res(v === undefined ? null : v);
    $('#ask-no', s.el).onclick = () => s.close(null);
    $('#ask-ok', s.el).onclick = () => { const v = $('#askv', s.el)?.value.trim() ?? true; if (required && label !== undefined && !v) { $('#askv', s.el).focus(); return toast('Please fill this in', { bad: true }); } s.close(v); };
    $('#askv', s.el)?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && type !== 'textarea') $('#ask-ok', s.el).click(); });
  });
}
const confirmSheet = (title, text, ok = 'Yes, do it', danger = false) => ask({ title, text, ok, danger }).then((v) => v === true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && SHEETS.length) $('[data-close]', SHEETS[SHEETS.length - 1]).click(); });

/* ---------- theme: same palette engine as the customer app ---------- */
const LOOKS = {
  blush: { primary: '#D9777B', accent: '#C2185B', background: '#FDF2F2', surface: '#FFFFFF', text: '#2B2224', muted: '#766C6E' },
  orchid: { primary: '#7C4DDB', primary_2: '#A178F5', accent: '#D6409F', background: '#EEEBFB', surface: '#FFFFFF', text: '#1E1B3A', muted: '#625F85' },
};
const prefKey = () => 'vs.look.' + (BIZ?.id || 'x');
function readPref() { try { return JSON.parse(localStorage.getItem(prefKey()) || 'null') || {}; } catch { return {}; } }
function writePref(p) { try { localStorage.setItem(prefKey(), JSON.stringify(p)); } catch { /* private mode */ } }
async function applyTheme() {
  const pref = readPref();
  const match = pref.match !== false && SITE_BRAND;
  const look = pref.look || (match ? SITE_BRAND.look : 'blush');
  document.documentElement.dataset.look = look;
  let colors = { ...LOOKS[look] };
  if (match && !pref.look) colors = { ...colors, ...SITE_BRAND.colors };
  if (pref.colors) colors = { ...colors, ...pref.colors };
  try {
    const P = await import('/static/palette.js');
    const safe = P.autoFixPalette(colors); const d = P.deriveTokens(safe); const r = P.parseHex(d.shadow);
    const st = document.documentElement.style;
    for (const [k, v] of Object.entries({ ...safe, ...d })) st.setProperty('--' + k.replace(/_/g, '-'), v);
    st.setProperty('--shadow-rgb', r.r + ' ' + r.g + ' ' + r.b);
    st.setProperty('--grad', look === 'orchid' ? 'linear-gradient(135deg,' + safe.primary + ',' + (safe.primary_2 || safe.primary) + ')' : safe.primary);
    st.setProperty('--btn', look === 'orchid' ? 'linear-gradient(135deg,' + d['primary-deep'] + ',' + safe.primary + ')' : d['primary-deep']);
    $('meta[name=theme-color]')?.setAttribute('content', safe.surface || '#ffffff');
  } catch { /* defaults from staff.css stay */ }
}
async function loadBrand() {
  SITE_BRAND = null;
  if (!BIZ || !can('site.write')) return;
  try { const s = await api('GET', B('/site'), undefined, { quiet: true }); SITE_BRAND = { look: /orchid/.test(s.template.key) ? 'orchid' : 'blush', colors: s.resolved.theme.colors || {} }; } catch { /* optional */ }
}

/* ---------- navigation ---------- */
const NAV = [
  { id: 'today', label: 'Today', icon: 'layout-dashboard', show: () => BIZ && can('dashboard.read') },
  { id: 'counter', label: 'Counter', icon: 'receipt', show: () => BIZ },
  { id: 'calendar', label: 'Calendar', icon: 'calendar-days', show: () => BIZ },
  { id: 'inbox', label: 'Inbox', icon: 'inbox', show: () => BIZ, badge: () => INBOX_N },
  { id: 'insights', label: 'Insights', icon: 'chart-column', show: () => BIZ && can('dashboard.read') },
  { id: 'customers', label: 'Customers', icon: 'users', show: () => BIZ && can('customers.read') },
  { id: 'growth', label: 'Growth', icon: 'megaphone', show: () => BIZ && can('campaigns.read') },
  { id: 'closing', label: 'Close day', icon: 'door-closed', show: () => BIZ && can('closing.write') },
  { id: 'settings', label: 'Settings', icon: 'settings', show: () => BIZ && (can('catalogue.write') || isOwner()) },
  { id: 'site', label: 'Website', icon: 'globe', show: () => BIZ && can('site.write') },
  { id: 'look', label: 'Customer app', icon: 'palette', show: () => BIZ && can('site.write') },
  { id: 'clients', label: 'All clients', icon: 'building-2', show: () => AG },
  // WhatsApp engine screens (whatsapp.js)
  { id: 'chats', label: 'WhatsApp', icon: 'message-circle', show: () => BIZ && can('inbox.read') },
  { id: 'calls', label: 'To call', icon: 'phone', show: () => BIZ && can('inbox.read') },
  { id: 'wa', label: 'WhatsApp settings', icon: 'sliders-horizontal', show: () => BIZ && can('flags.write_owner') },
  { id: 'sim', label: 'Simulator', icon: 'smartphone', show: () => BIZ && can('outbox.read') },
  { id: 'intake', label: 'Intake', icon: 'clipboard-list', show: () => BIZ && can('business.settings') },
  { id: 'ops', label: 'Ops queue', icon: 'clipboard-check', show: () => AG },
];
const ORDER = {
  owner: ['today', 'counter', 'calendar', 'inbox', 'chats', 'insights', 'customers', 'growth', 'closing', 'calls', 'settings', 'wa', 'site', 'look', 'sim', 'intake'],
  staff: ['counter', 'calendar', 'inbox', 'chats', 'closing', 'customers', 'calls', 'today', 'insights', 'growth', 'settings', 'wa', 'site', 'look', 'sim', 'intake'],
  agency: ['clients', 'ops', 'today', 'counter', 'calendar', 'inbox', 'chats', 'insights', 'customers', 'growth', 'closing', 'calls', 'settings', 'wa', 'site', 'look', 'sim', 'intake'],
};
let INBOX_N = 0;
const roleKey = () => (AG ? 'agency' : isOwner() ? 'owner' : 'staff');
const homeTab = () => navItems()[0]?.id || 'counter';
function navItems() { const o = ORDER[roleKey()]; return o.map((id) => NAV.find((n) => n.id === id)).filter((n) => n && n.show()); }
const TITLES = { today: 'Today', counter: 'Counter', calendar: 'Calendar', inbox: 'Inbox', insights: 'Insights', customers: 'Customers', growth: 'Growth', closing: 'Close the day', settings: 'Settings', site: 'Website', look: 'Customer app', clients: 'All clients', chats: 'WhatsApp', calls: 'To call', wa: 'WhatsApp settings', sim: 'WhatsApp simulator', intake: 'Salon intake', ops: 'Ops queue' };
let CUR = '';

function shell() {
  const items = navItems();
  const tabs = items.length > 5 ? items.slice(0, 4) : items; const more = items.length > 5;
  const tabHtml = tabs.map((n) => '<a class="tab" href="#' + n.id + '" data-t="' + n.id + '">' + ic(n.icon) + '<span>' + h(n.label) + '</span><span class="dot" data-badge="' + n.id + '" hidden></span></a>').join('') + (more ? '<button class="tab" id="moretab" aria-haspopup="dialog">' + ic('ellipsis') + '<span>More</span></button>' : '');
  document.body.innerHTML = '<div id="app"><aside id="rail" aria-label="Main menu"><div class="brand"><i>' + h(initials(BIZ?.name || 'VectorScale').slice(0, 1)) + '</i><b>' + h(BIZ?.name || 'VectorScale') + '</b></div>'
    + '<nav class="stack" style="display:contents">' + items.map((n) => '<a class="nav" href="#' + n.id + '" data-t="' + n.id + '">' + ic(n.icon) + '<span>' + h(n.label) + '</span><span class="dot" data-badge="' + n.id + '" hidden></span></a>').join('') + '</nav>'
    + '<div class="rail-foot">' + (BIZ && ME.businesses.length > 1 ? '<button class="nav" id="bizsw" style="box-shadow:none">' + ic('store') + '<span>Switch salon</span></button>' : '') + (BIZ && !AG ? '<button class="nav" id="pinsw">' + ic('users-round') + '<span>Switch user</span></button>' : '') + '<button class="nav" id="lo">' + ic('log-out') + '<span>Log out</span></button></div></aside>'
    + '<div id="main"><header id="top"><h1 id="title"></h1><div class="who"><span id="whoname">' + h(ME.actor.name) + '</span>' + avatar(ME.actor.name) + '</div></header><main id="m" tabindex="-1"></main></div>'
    + '<nav id="tabbar" aria-label="Main menu">' + tabHtml + '</nav></div><div id="scrim"></div><div id="toast" role="status" aria-live="polite"></div>';
  $('#scrim').onclick = closeSheets;
  $('#lo').onclick = async () => { await api('POST', '/auth/logout', {}); location.hash = ''; location.reload(); };
  if ($('#pinsw')) $('#pinsw').onclick = pinSwitch;
  if ($('#bizsw')) $('#bizsw').onclick = bizSwitch;
  if ($('#moretab')) $('#moretab').onclick = () => {
    const rest = items.slice(4);
    const s = sheet('More', '<div class="list">' + rest.map((n) => '<a href="#' + n.id + '" data-go>' + '<span class="iconbox">' + ic(n.icon) + '</span><span class="grow"><span class="t">' + h(n.label) + '</span></span>' + ic('chevron-right') + '</a>').join('')
      + (BIZ && !AG ? '<button id="m-pin"><span class="iconbox">' + ic('users-round') + '</span><span class="grow t">Switch user</span></button>' : '') + (BIZ && ME.businesses.length > 1 ? '<button id="m-biz"><span class="iconbox">' + ic('store') + '</span><span class="grow t">Switch salon</span></button>' : '')
      + '<button id="m-install" hidden><span class="iconbox">' + ic('download') + '</span><span class="grow t">Install this app</span></button><button id="m-lo"><span class="iconbox">' + ic('log-out') + '</span><span class="grow t">Log out</span></button></div>');
    $$('[data-go]', s.el).forEach((a) => a.addEventListener('click', () => s.close()));
    $('#m-lo', s.el).onclick = () => $('#lo').click();
    if ($('#m-pin', s.el)) $('#m-pin', s.el).onclick = () => { s.close(); pinSwitch(); };
    if ($('#m-biz', s.el)) $('#m-biz', s.el).onclick = () => { s.close(); bizSwitch(); };
    if (INSTALL) { $('#m-install', s.el).hidden = false; $('#m-install', s.el).onclick = () => { INSTALL.prompt(); s.close(); }; }
  };
  window.onhashchange = () => show(location.hash.slice(1));
  paintBadges();
}
function paintBadges() { for (const n of NAV) { const v = n.badge?.(); $$('[data-badge="' + n.id + '"]').forEach((d) => { d.hidden = !v; d.textContent = v > 99 ? '99+' : v; }); } }
async function refreshInbox() { if (!BIZ) return; try { INBOX_N = (await api('GET', B('/inbox'), undefined, { quiet: true })).count || 0; paintBadges(); } catch { /* optional */ } }
function setTitle(t) { $('#title').textContent = t; document.title = t + ' · ' + (BIZ?.name || 'VectorScale'); }
async function show(hash) {
  const [tab, qs] = (hash || '').split('?'); const id = VIEWS[tab] && navOk(tab) ? tab : homeTab();
  if (id !== tab) { location.replace('#' + id); return; }
  CUR = id; BILL = null;
  $$('.nav,.tab[data-t]').forEach((a) => { const on = a.dataset.t === id; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const more = $('#moretab'); if (more) more.classList.toggle('on', !$$('.tab[data-t]').some((a) => a.dataset.t === id));
  setTitle(TITLES[id] || id); const m = $('#m'); m.innerHTML = skeleton(); window.scrollTo(0, 0);
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  await guard(async () => { try { await VIEWS[id](m, params); } catch (e) { if (!e.silent && CUR === id) m.innerHTML = card(empty('triangle-alert', 'This screen could not load', e.message, '<button class="soft" onclick="location.reload()">' + ic('refresh-cw') + 'Try again</button>')); throw e; } });
  m.focus({ preventScroll: true });
  if (id !== 'inbox') refreshInbox();
}
const navOk = (id) => navItems().some((n) => n.id === id) || id === 'clients' && AG;
const go = (hash) => { if (location.hash.slice(1) === hash) show(hash); else location.hash = hash; };
const reload = () => show(location.hash.slice(1));

/* ---------- login, switch user / salon ---------- */
function showLogin(msg) {
  document.body.innerHTML = '<div class="login"><div class="card"><div class="logo">V</div><h1>Welcome back</h1><p class="sub">Log in to run your salon.</p><form id="lf"><div class="field"><label for="le1">Email</label><input id="le1" name="email" type="email" inputmode="email" autocomplete="username" required></div><div class="field"><label for="le2">Password</label><input id="le2" name="password" type="password" autocomplete="current-password" required></div><p class="err" id="le" role="alert">' + h(msg || '') + '</p><button class="block">Log in</button></form></div></div><div id="toast"></div>';
  $('#lf').onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target); try { await api('POST', '/auth/login', { email: f.get('email'), password: f.get('password') }, { quiet: true }); location.hash = ''; location.reload(); } catch (err) { $('#le').textContent = err.message; } };
}
async function pinSwitch() {
  const ms = await api('GET', B('/pin-members'));
  const s = sheet('Who is using the counter?', '<p class="muted">Tap your name, then type your PIN.</p><div class="chips" style="flex-wrap:wrap" id="pinms">' + ms.map((m) => '<button class="chip" data-id="' + m.id + '">' + h(m.name) + '</button>').join('') + '</div><div class="field"><label for="pin">PIN</label><input id="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="4 to 6 digits"></div><p class="err" id="pe" role="alert"></p>');
  let sel = null; $$('#pinms .chip', s.el).forEach((b) => b.onclick = () => { sel = b.dataset.id; $$('#pinms .chip', s.el).forEach((x) => x.classList.toggle('on', x === b)); $('#pin', s.el).focus(); });
  $('#pin', s.el).oninput = async (e) => { if (!sel) { $('#pe', s.el).textContent = 'Tap your name first.'; return; } if (e.target.value.length >= 4) { try { await api('POST', '/auth/pin', { business_id: BIZ.id, member_id: sel, pin: e.target.value }); location.reload(); } catch (err) { if (e.target.value.length >= 6) $('#pe', s.el).textContent = err.message; } } };
}
function bizSwitch() {
  const s = sheet('Switch salon', '<div class="list">' + ME.businesses.map((b) => '<button data-id="' + b.id + '">' + avatar(b.name) + '<span class="grow"><span class="t">' + h(b.name) + '</span></span>' + (BIZ && b.id === BIZ.id ? status('ok', 'Open') : '') + '</button>').join('') + '</div>');
  $$('[data-id]', s.el).forEach((b) => b.onclick = () => { try { localStorage.vsBiz = b.dataset.id; } catch { /* ignore */ } location.reload(); });
}

/* ---------- PWA ---------- */
let INSTALL = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); INSTALL = e; });
window.addEventListener('offline', () => { if (!$('#offline')) document.body.insertAdjacentHTML('afterbegin', '<div id="offline" role="alert">You are offline. Changes will not save until you are back online.</div>'); });
window.addEventListener('online', () => { $('#offline')?.remove(); toast('Back online'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/app/sw.js', { scope: '/app' }).catch(() => {});

/* ---------- boot ---------- */
async function boot() {
  try { ME = await api('GET', '/me', undefined, { quiet: true }); } catch (e) { if (e.offline) { document.body.innerHTML = '<div class="login"><div class="card">' + empty('wifi-off', 'You are offline', 'Connect to the internet and open the app again.', '<button onclick="location.reload()">Try again</button>') + '</div></div>'; return; } return showLogin(); }
  if (!ME) return showLogin();
  let saved = null; try { saved = localStorage.vsBiz; } catch { /* ignore */ }
  BIZ = ME.businesses.find((b) => b.id === saved) || ME.businesses[0] || null; AG = ME.agencies[0] && (ME.actor.platform || ME.agencies[0].permissions?.length) ? ME.agencies[0] : null;
  await loadBrand(); await applyTheme(); shell();
  if (!navItems().length) { $('#m').innerHTML = card(empty('lock', 'No access yet', 'Your login is not linked to a salon. Ask the owner to add you.')); return; }
  show(location.hash.slice(1) || homeTab()); refreshInbox();
  setInterval(() => { if (!document.hidden) refreshInbox(); }, 120000);
}
window.addEventListener('DOMContentLoaded', () => setTimeout(boot, 0));
