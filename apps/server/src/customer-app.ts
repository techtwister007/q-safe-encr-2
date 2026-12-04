import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import * as core from '@vs/core';
import { customerCookieName } from './customer-routes.ts';
import { clientIp, rateLimit } from './app.ts';
import { uiTemplate, templateCss } from './templates/registry.ts';
import { tokensCss } from './templates/shared/tokens.ts';
import { esc } from './templates/shared/format.ts';
import type { PageData, Rendered } from './templates/types.ts';

const STATIC_DIR = path.resolve(import.meta.dirname, '../static');
const CORE_PALETTE = path.resolve(import.meta.dirname, '../../../packages/core/src/palette.js');
const MIME: Record<string, string> = { css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', woff2: 'font/woff2', svg: 'image/svg+xml', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', txt: 'text/plain; charset=utf-8', json: 'application/json' };
const UUID = /^[0-9a-f-]{36}$/i;
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const hashes = new Map<string, string>();
async function fileHash(file: string) {
  let h = hashes.get(file);
  if (!h) { h = createHash('sha1').update(await readFile(file)).digest('hex').slice(0, 10); hashes.set(file, h); }
  return h;
}

/** /static/*: self-hosted fonts, scripts, demo art and the per-template stylesheet (no CDN anywhere). */
export function staticRoutes(app: Hono) {
  app.get('/static/t/:file', (c) => {
    const key = c.req.param('file').replace(/\.css$/, '');
    const t = uiTemplate(key);
    if (!t) return c.notFound();
    return c.body(templateCss(t).css, 200, { 'content-type': MIME.css, 'cache-control': 'public, max-age=31536000, immutable' });
  });
  app.get('/static/palette.js', async (c) => c.body(await readFile(CORE_PALETTE), 200, { 'content-type': MIME.js, 'cache-control': 'public, max-age=300' }));
  app.get('/static/*', async (c) => {
    const rel = c.req.path.slice('/static/'.length);
    if (!/^[a-z0-9._\/-]+$/i.test(rel) || rel.includes('..')) return c.notFound();
    try {
      const ext = rel.split('.').pop()!;
      const buf = await readFile(path.join(STATIC_DIR, rel));
      const versioned = !!c.req.query('v') || /^(fonts|vendor|demo|templates)\//.test(rel);
      return c.body(buf, 200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=300' });
    } catch { return c.notFound(); }
  });
}

const monogram = (name: string, color: string, on: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${color}"/><text x="256" y="340" font-family="Poppins,Arial,sans-serif" font-size="240" font-weight="600" fill="${on}" text-anchor="middle">${esc((name.trim()[0] ?? 'S').toUpperCase())}</text></svg>`;

async function uiFor(businessId: string, preview: boolean) {
  const d = await core.withTx(core.customerActor(businessId), (ctx) => core.publicSiteData(ctx, businessId, { preview }));
  const tpl = d.site ? uiTemplate((d.site as any).ui_template) : null;
  return tpl ? { d, tpl } : null;
}
export const uiTemplateForBusiness = async (businessId: string) => (await uiFor(businessId, false))?.tpl ?? null;

const tz = (b: any) => b.timezone;

/** Build a page for one screen and send it. */
export async function renderScreen(opts: { b: any; base: string; d: any; tpl: ReturnType<typeof uiTemplate> & {}; customer: PageData['customer']; embed?: boolean; preview?: boolean; screen: string; x?: Record<string, any>; canonical?: string }) {
  const { b, d, tpl } = opts;
  const t = templateCss(tpl);
  const theme = d.site?.theme ?? {};
  const colors = { ...tpl.defaultPalette, ...(theme.colors ?? {}) };
  const p: PageData = { b: { id: b.id, slug: b.slug, name: b.name, timezone: b.timezone, profile: b.profile }, base: opts.base, d, customer: opts.customer, flags: d.flags, embed: !!opts.embed, preview: !!opts.preview,
    x: { screen: opts.screen, todayKey: DAY_KEYS[new Date(`${core.localDate(new Date(), b.timezone)}T00:00:00Z`).getUTCDay()], themeColor: colors.primary, cssHref: `/static/t/${tpl.key}.css?v=${t.v}`, jsVersion: await fileHash(path.join(STATIC_DIR, 'app.js')), canonical: opts.canonical ?? `${core.publicBase()}${opts.base}`, ...(opts.x ?? {}) } };
  const screen = tpl.module.screens[opts.screen];
  const r: Rendered = screen(p);
  const html = tpl.module.shell(p, r, tokensCss(theme, tpl.defaultPalette));
  return { html, status: r.status ?? 200, redirect: r.redirect ?? null };
}

const uuidList = (v: string | undefined) => (v ?? '').split(',').filter((x) => UUID.test(x));

export function registerCustomerApp(pub: Hono, h: { biz: (c: Context) => any; baseFor: (c: Context, slug: string) => string; canPreview: (c: Context, b: any) => Promise<boolean> }) {
  const customerOf = async (c: Context, b: any) => {
    const token = getCookie(c, customerCookieName(b.id));
    return token ? core.withTx(core.customerActor(b.id), (ctx) => core.customerFromSession(ctx, b.id, token)) : null;
  };

  /** Run a UI-template screen; calls next() when the salon uses an older template. */
  const screen = (route: string, name: string, load?: (a: { c: Context; b: any; d: any; customer: PageData['customer']; base: string; ctx: core.Ctx }) => Promise<Record<string, any> | Response | null>, opts: { needLogin?: boolean } = {}) => {
    pub.get(route, async (c, next) => {
      const b = h.biz(c);
      const preview = !!c.req.query('preview') && await h.canPreview(c, b);
      const ui = await uiFor(b.id, preview);
      if (!ui) return next();
      const base = h.baseFor(c, b.slug);
      const customer = await customerOf(c, b);
      const embed = c.req.query('embed') === '1';
      if (opts.needLogin && !customer) return c.redirect(`${base}/login?next=${encodeURIComponent(c.req.path + new URL(c.req.url).search)}`, 302);
      let x: Record<string, any> | Response | null = {};
      if (load) {
        try { x = await core.withTx(core.customerActor(b.id), (ctx) => load({ c, b, d: ui.d, customer, base, ctx })); }
        catch (e: any) {
          if (e instanceof core.AppError && [400, 404, 409].includes(e.status)) x = { __error: e.message, __status: e.status };
          else throw e;
        }
      }
      if (x instanceof Response) return x;
      if (!x) return c.notFound();
      let screenName = name, extra: Record<string, any> = x;
      if (x.__error) { screenName = 'message'; extra = { title: b.name, heading: x.__status === 404 ? 'Not found' : 'That did not work', text: x.__error, icon: 'circle-alert', status: x.__status, actions: `<a class="btn" href="${base}/services">Browse services</a>` }; }
      const r = await renderScreen({ b, base, d: ui.d, tpl: ui.tpl, customer, embed, preview, screen: screenName, x: extra, canonical: `${core.publicBase()}${base}${c.req.path.replace(`/${b.slug}`, '').replace(/^\/$/, '')}` });
      if (r.redirect) return c.redirect(r.redirect, 302);
      return c.html(r.html, r.status as any);
    });
  };

  /** Everything the booking flow carries in the link: the cart (one or several services), stylist, day, time, offer code. */
  const flow = (c: Context): any => {
    const q = c.req.query();
    const cart: core.CartLine[] = q.cart ? core.parseCart(q.cart) : UUID.test(q.item ?? '') ? [{ item_id: q.item!, variant_id: UUID.test(q.variant ?? '') ? q.variant : null, addon_ids: uuidList(q.addons) }] : [];
    return { cart, cartStr: core.cartToString(cart), staff: UUID.test(q.staff ?? '') ? q.staff : null, date: /^\d{4}-\d{2}-\d{2}$/.test(q.date ?? '') ? q.date : null, month: /^\d{4}-\d{2}$/.test(q.month ?? '') ? q.month : null, start: q.start ?? null, code: (q.code ?? '').trim().slice(0, 30), embed: q.embed === '1' };
  };
  const notFound = () => new core.AppError(404, 'not_found', 'We could not find that service.');
  /** The services in the cart as rows for the screens (with a link that removes one) and the link that adds another. */
  const cartView = (spec: core.CartSpec, base: string, f: any) => ({
    rows: spec.lines.map((l, i) => {
      const rest = f.cart.filter((_: any, k: number) => k !== i);
      const price = (l.variant?.price_paise ?? (l.item.price_type === 'from' ? l.item.min_price_paise ?? l.item.price_paise : l.item.price_paise)) + l.addons.reduce((a, x) => a + x.price_paise, 0);
      return { item_id: l.item.id, name: l.item.name, variant: l.variant?.name ?? null, addons: l.addons.map((x) => x.name), duration_min: l.duration_min, price_paise: price, photo_url: l.item.photo_url, remove: spec.lines.length > 1 ? `${base}/book/stylist${qs(rest.length ? { cart: core.cartToString(rest), embed: f.embed ? '1' : '' } : {})}` : null };
    }),
    addMore: `${base}/services?cart=${encodeURIComponent(f.cartStr)}${f.embed ? '&embed=1' : ''}`,
  });
  const qs = (o: Record<string, string>) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v)); const t = p.toString(); return t ? `?${t}` : ''; };

  screen('/welcome', 'welcome');
  screen('/login', 'login', async ({ c, customer, base }) => (customer ? Response.redirect(new URL(c.req.query('next') && /^\/[^\/\\]/.test(c.req.query('next')!) ? c.req.query('next')! : `${base}/`, c.req.url).toString(), 302) : {}));
  screen('/', 'home', async ({ ctx, b, customer }) => ({ upcoming: customer ? (await core.listCustomerBookings(ctx, b.id, customer.id)).upcoming[0] ?? null : null }));
  screen('/services', 'services', async ({ c }) => ({ q: c.req.query('q') ?? '', cat: UUID.test(c.req.query('cat') ?? '') ? c.req.query('cat') : '', cart: core.cartToString(core.parseCart(c.req.query('cart'))) }));
  screen('/service/:id', 'service', async ({ c, ctx, b, customer }) => {
    if (!UUID.test((c.req.param('id') as string))) throw notFound();
    return { service: await core.serviceDetail(ctx, b.id, (c.req.param('id') as string), customer?.id ?? null), cart: core.cartToString(core.parseCart(c.req.query('cart'))) };
  });

  screen('/book/stylist', 'stylist', async ({ c, ctx, b, customer, base }) => {
    const f = flow(c); if (!f.cart.length) throw notFound();
    const spec = await core.cartSpec(ctx, b.id, { items: f.cart });
    const quote = await core.quoteBooking(ctx, b.id, customer?.id ?? null, { items: f.cart });
    return { spec, cartStr: f.cartStr, cartView: cartView(spec, base, f), staff: await core.publicStaff(ctx, b.id, { item_ids: spec.item_ids }), priceFrom: quote.total_paise };
  });

  const timeData = async (ctx: core.Ctx, b: any, f: any, spec: core.CartSpec, opts: { staffId: string | null; exclude?: string; path: string; keep: Record<string, string>; reschedule?: string; base: string }) => {
    const today = core.localDate(ctx.now, b.timezone);
    let month = f.month ?? (f.date ? f.date.slice(0, 7) : today.slice(0, 7));
    const q = { items: f.cart, staff_id: opts.staffId };
    let days = await core.availableDays(ctx, b.id, { ...q, month });
    if (!f.month && !f.date && !days.days.some((d: any) => d.state === 'open')) {
      const nm = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) , 1)).toISOString().slice(0, 7);
      if (nm <= days.last_bookable.slice(0, 7)) { const d2 = await core.availableDays(ctx, b.id, { ...q, month: nm }); if (d2.days.some((d: any) => d.state === 'open')) { days = d2; month = nm; } }
    }
    const date = f.date && f.date.startsWith(month) ? f.date : days.days.find((d: any) => d.state === 'open')?.date ?? null;
    const day = date ? await core.slotsForDay(ctx, b.id, { ...q, date, exclude_booking_id: opts.exclude }) : null;
    const flags = await core.flags(ctx, b.id);
    const staff = await core.publicStaff(ctx, b.id, { item_ids: spec.item_ids });
    return { spec, staff, cartStr: f.cartStr, cartView: cartView(spec, opts.base, f), month: days, date, day, duration: days.duration_min, staffId: opts.staffId, path: opts.path, keep: opts.keep, reschedule: opts.reschedule ?? null, horizon: flags['booking.max_days_ahead'] };
  };

  screen('/book/time', 'time', async ({ c, ctx, b, base }) => {
    const f = flow(c); if (!f.cart.length) throw notFound();
    const spec = await core.cartSpec(ctx, b.id, { items: f.cart });
    const keep: Record<string, string> = { cart: f.cartStr, staff: f.staff ?? 'any', ...(f.embed ? { embed: '1' } : {}) };
    return timeData(ctx, b, f, spec, { staffId: f.staff, path: '/book/time', keep, base });
  });
  screen('/appointments/:id/reschedule', 'time', async ({ c, ctx, b, customer, base }) => {
    const id = (c.req.param('id') as string); if (!UUID.test(id)) throw notFound();
    const list = await core.listCustomerBookings(ctx, b.id, customer!.id);
    const a = list.upcoming.find((x) => x.id === id);
    if (!a || !a.can_reschedule || !a.cart.length) throw new core.AppError(400, 'bad_request', 'This appointment can no longer be changed online. Please call the salon.');
    const spec = await core.cartSpec(ctx, b.id, { items: a.cart });
    const f = { ...flow(c), cart: a.cart, cartStr: core.cartToString(a.cart) };
    const t = await timeData(ctx, b, f, spec, { staffId: null, exclude: id, path: `/appointments/${id}/reschedule`, keep: {}, reschedule: id, base });
    return { ...t, cartView: { rows: t.cartView.rows.map((r) => ({ ...r, remove: null })), addMore: null } };
  }, { needLogin: true });

  screen('/book/summary', 'summary', async ({ c, ctx, b, d, customer, base }) => {
    const f = flow(c); if (!f.cart.length || !f.start) throw notFound();
    const start = new Date(f.start); if (Number.isNaN(start.getTime())) throw notFound();
    const spec = await core.cartSpec(ctx, b.id, { items: f.cart });
    const date = core.localDate(start, b.timezone);
    const day = await core.slotsForDay(ctx, b.id, { items: f.cart, staff_id: f.staff, date });
    if (!day.slots.some((s) => new Date(s.start_at).getTime() === start.getTime())) throw new core.AppError(409, 'conflict', 'That time is no longer available. Please choose another.');
    let quote, codeError: string | null = null;
    try { quote = await core.quoteBooking(ctx, b.id, customer!.id, { items: f.cart, offer_code: f.code }); }
    catch (e: any) { if (!(e instanceof core.AppError)) throw e; codeError = f.code ? 'That offer code cannot be used for this booking.' : e.message; quote = await core.quoteBooking(ctx, b.id, customer!.id, { items: f.cart }); }
    const staff = f.staff ? (await core.publicStaff(ctx, b.id)).find((s) => s.id === f.staff) : null;
    const end = core.localTime(new Date(start.getTime() + spec.duration_min * 60000), b.timezone);
    return { spec, cartStr: f.cartStr, cartView: cartView(spec, base, f), quote, codeError, code: codeError ? '' : f.code, staffId: f.staff, staffName: staff?.name ?? null, start: start.toISOString(), slot: { date, time: core.localTime(start, b.timezone), end }, payOnline: !!d.flags['payments.online'] };
  }, { needLogin: true });

  screen('/booking/:id/confirmed', 'confirmed', async ({ c, ctx, b, customer }) => {
    if (!UUID.test((c.req.param('id') as string))) throw notFound();
    return { booking: await core.customerBooking(ctx, b.id, customer!.id, (c.req.param('id') as string)) };
  }, { needLogin: true });
  screen('/appointments', 'appointments', async ({ c, ctx, b, customer }) => ({ tab: c.req.query('tab'), list: customer ? await core.listCustomerBookings(ctx, b.id, customer.id) : null }));
  screen('/profile', 'profile', async ({ ctx, b, customer }) => ({ profile: customer ? await core.customerProfile(ctx, b.id, customer.id) : null }));
  screen('/profile/edit', 'profileEdit', async ({ ctx, b, customer }) => ({ profile: await core.customerProfile(ctx, b.id, customer!.id) }), { needLogin: true });
  screen('/profile/history', 'history', async ({ ctx, b, customer }) => ({ profile: await core.customerProfile(ctx, b.id, customer!.id) }), { needLogin: true });
  for (const s of ['offers', 'gallery', 'reviews', 'faq', 'about']) screen(`/${s}`, s);
  screen('/offline', 'offline');

  // /book becomes the booking flow
  pub.get('/book', async (c, next) => {
    const b = h.biz(c); const ui = await uiFor(b.id, false); if (!ui) return next();
    return c.redirect(`${h.baseFor(c, b.slug)}/services${c.req.query('embed') ? '?embed=1' : ''}`, 302);
  });
  // request form without login (kept for people who prefer it, and for older links)
  pub.get('/book/request', async (c, next) => {
    const b = h.biz(c); const ui = await uiFor(b.id, false); if (!ui) return next();
    const r = await renderScreen({ b, base: h.baseFor(c, b.slug), d: ui.d, tpl: ui.tpl, customer: null, screen: 'requestForm', x: { today: core.localDate(new Date(), b.timezone), exact: ui.d.flags['booking.exact_times'], bridal: !!c.req.query('bridal') } });
    return c.html(r.html);
  });

  // restyled link pages: card, bill, feedback
  const simple = async (c: Context, name: string, x: Record<string, any>, status = 200) => {
    const b = h.biz(c); const ui = (await uiFor(b.id, false))!;
    const r = await renderScreen({ b, base: h.baseFor(c, b.slug), d: ui.d, tpl: ui.tpl, customer: null, screen: name, x });
    return c.html(r.html, (r.status === 200 ? status : r.status) as any);
  };
  pub.get('/card', async (c, next) => (await uiFor(h.biz(c).id, false) ? simple(c, 'cardRequest', {}) : next()));
  pub.post('/card', async (c, next) => {
    const b = h.biz(c); if (!await uiFor(b.id, false)) return next();
    if (!await rateLimit(`card:${b.id}:${clientIp(c)}`, 5, 60 * 60000)) return simple(c, 'message', { heading: 'Too many requests', text: 'Please try again in a while.', icon: 'circle-alert' }, 429);
    const f = await c.req.parseBody();
    try { const r = await core.withTx(core.publicActor(b.id), (ctx) => core.requestCardLink(ctx, b.id, String(f.phone ?? ''))); return simple(c, 'message', { heading: 'Check WhatsApp', text: r.message, icon: 'message-circle' }); }
    catch (e: any) { return simple(c, 'message', { heading: 'That did not work', text: e.message, icon: 'circle-alert' }, 400); }
  });
  pub.get('/c/:token', async (c, next) => {
    const b = h.biz(c); if (!await uiFor(b.id, false)) return next();
    const card = await core.withTx(core.publicActor(b.id), (ctx) => core.cardPage(ctx, b.id, c.req.param('token')));
    return simple(c, 'card', { card });
  });
  pub.get('/bill/:token', async (c, next) => {
    const b = h.biz(c); if (!await uiFor(b.id, false)) return next();
    const bill = await core.withTx(core.publicActor(b.id), (ctx) => core.billPage(ctx, b.id, c.req.param('token')));
    return simple(c, 'bill', { bill });
  });
  pub.get('/f/:token', async (c, next) => {
    const b = h.biz(c); if (!await uiFor(b.id, false)) return next();
    const fb = await core.withTx(core.publicActor(b.id), (ctx) => core.feedbackContext(ctx, b.id, c.req.param('token')));
    return simple(c, 'feedback', fb.already_submitted ? { done: true, ask: null } : { business: fb.business });
  });
  pub.post('/f/:token', async (c, next) => {
    const b = h.biz(c); if (!await uiFor(b.id, false)) return next();
    const token = c.req.param('token'); core.readToken(token, b.id);
    const f = await c.req.parseBody(); const rating = Number(f.rating);
    try { await core.withTx(core.publicActor(b.id), (ctx) => core.submitFeedback(ctx, token, { rating, comment: String(f.comment ?? '').slice(0, 1000) || null })); }
    catch (e: any) { return simple(c, 'message', { heading: 'That did not work', text: e.message, icon: 'circle-alert' }, 400); }
    const info = await core.withTx(core.publicActor(b.id), (ctx) => core.feedbackContext(ctx, b.id, token));
    return simple(c, 'feedback', { done: true, ask: rating >= 4 && info.review_url ? info.review_url : null });
  });

  // installable app: manifest, icons, service worker (use the salon's name and colours)
  pub.get('/manifest.json', async (c, next) => {
    const b = h.biz(c); const ui = await uiFor(b.id, false); if (!ui || !ui.d.flags['site.branded_app']) return next();
    const base = h.baseFor(c, b.slug); const colors = { ...ui.tpl.defaultPalette, ...(ui.d.site?.theme?.colors ?? {}) };
    return c.json({ name: b.name, short_name: b.name.slice(0, 12), start_url: `${base}/`, scope: `${base}/`, display: 'standalone', background_color: colors.background, theme_color: colors.primary,
      icons: [{ src: `${base}/icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: `${base}/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }, { src: `${base}/icon.svg`, sizes: 'any', type: 'image/svg+xml' }] });
  });
  const iconSvg = async (c: Context) => {
    const b = h.biz(c); const ui = await uiFor(b.id, false); if (!ui) return null;
    const colors = { ...ui.tpl.defaultPalette, ...(ui.d.site?.theme?.colors ?? {}) };
    return monogram(b.name, colors.primary, core.palette.onColor(colors.primary));
  };
  pub.get('/icon.svg', async (c, next) => { const s = await iconSvg(c); return s ? c.body(s, 200, { 'content-type': MIME.svg, 'cache-control': 'public, max-age=3600' }) : next(); });
  for (const size of [192, 512]) pub.get(`/icon-${size}.png`, async (c, next) => { const s = await iconSvg(c); return s ? c.body(await sharp(Buffer.from(s)).resize(size, size).png().toBuffer() as any, 200, { 'content-type': MIME.png, 'cache-control': 'public, max-age=3600' }) : next(); });
  pub.get('/sw.js', async (c, next) => {
    const b = h.biz(c); if (!await uiFor(b.id, false)) return next();
    const base = h.baseFor(c, b.slug); const v = await fileHash(path.join(STATIC_DIR, 'app.js'));
    const shell = ['/static/app.js?v=' + v, '/static/fonts/poppins-latin-400.woff2', '/static/fonts/poppins-latin-600.woff2'];
    return c.body(`const C='vs-${b.id.slice(0, 8)}-${v}',OFF='${base}/offline',SHELL=${JSON.stringify([...shell, `${base}/offline`])};
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;
if(u.pathname.startsWith('/static/')||u.pathname.startsWith('/media/')){e.respondWith(caches.match(r).then(m=>m||fetch(r).then(x=>{const y=x.clone();caches.open(C).then(c=>c.put(r,y));return x})));return}
if(r.mode==='navigate'){e.respondWith(fetch(r).catch(()=>caches.match(OFF)))}});`, 200, { 'content-type': MIME.js, 'service-worker-allowed': `${base}/`, 'cache-control': 'no-cache' });
  });
}

/** Tap page in the salon's template (null when the salon uses an older template). */
export async function renderTapPage(b: any, link: any, buttons: any[], source: string) {
  const ui = await uiFor(b.id, false);
  if (!ui) return null;
  const hasCustomHost = false;
  void hasCustomHost;
  return (await renderScreen({ b, base: `/${b.slug}`, d: ui.d, tpl: ui.tpl, customer: null, screen: 'tap', x: { buttons, code: link.code, source } })).html;
}
void tz;
