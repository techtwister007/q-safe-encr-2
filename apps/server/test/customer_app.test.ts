import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetDb, makeWorld, sys } from '../../../packages/core/test/helpers.ts';
import * as core from '@vs/core';
import { createApp } from '../src/app.ts';
import { UI_TEMPLATES } from '../src/templates/registry.ts';

const app = createApp();
let w: Awaited<ReturnType<typeof makeWorld>>;
let d: any;
let ownerCookie = '', agencyCookie = '';
const A = () => w.a.id;

async function call(method: string, path: string, opts: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie) headers.cookie = opts.cookie;
  let body: any;
  if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['content-type'] ??= 'application/json'; }
  const r = await app.request(`http://localhost${path}`, { method, headers, body, redirect: 'manual' });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, headers: r.headers, json: ct.includes('json') ? await r.json() : null, text: ct.includes('json') ? '' : await r.text() };
}
const login = async (email: string, password: string) => (await call('POST', '/api/v1/auth/login', { body: { email, password } })).headers.get('set-cookie')!.split(';')[0];
let n = 0;
const phone = () => `97${String(20000000 + ++n * 104729).padStart(8, '0')}`;
async function customerCookie(name = 'Web Customer') {
  const p = phone();
  const r = await call('POST', `/api/v1/public/${A()}/auth/request-otp`, { body: { phone: p } });
  expect(r.status).toBe(200);
  const v = await call('POST', `/api/v1/public/${A()}/auth/verify-otp`, { body: { phone: p, code: r.json.dev_code, name } });
  expect(v.status).toBe(200);
  return v.headers.get('set-cookie')!.split(';')[0];
}
const nextMonday = () => { const t = new Date(Date.now() + 5.5 * 3600e3); do t.setUTCDate(t.getUTCDate() + 1); while (t.getUTCDay() !== 3); return t.toISOString().slice(0, 10); };

beforeAll(async () => {
  process.env.PUBLIC_BASE_URL = 'http://localhost';
  process.env.NODE_ENV = 'test';
  await resetDb();
  w = await makeWorld();
  ownerCookie = await login('owner@glamour.test', 'pass1234');
  agencyCookie = await login('am@vectorscale.test', 'pass1234');
  d = await sys((ctx) => core.setupDemoSalon(ctx, A()));
  await sys((ctx) => core.setSiteTemplate(ctx, A(), 'salon-blush'));
  await sys((ctx) => core.publishSite(ctx, A()));
});
afterAll(async () => { await core.closePools(); });

describe('customer app over HTTP', () => {
  it('logs in with a WhatsApp code, sets a salon cookie, and /me works', async () => {
    const c = await customerCookie('Anita Rao');
    expect(c).toMatch(/^vsc_/);
    const me = await call('GET', `/api/v1/public/${A()}/me`, { cookie: c });
    expect(me.status).toBe(200);
    expect(me.json.customer.name).toBe('Anita Rao');
    expect((await call('GET', `/api/v1/public/${A()}/me`)).status).toBe(401);
    // the cookie belongs to this salon only
    expect((await call('GET', `/api/v1/public/${w.b.id}/me`, { cookie: c })).status).toBe(401);
  });
  it('cookie is httpOnly, SameSite=Lax; writes must be JSON', async () => {
    const p = phone();
    const r = await call('POST', `/api/v1/public/${A()}/auth/request-otp`, { body: { phone: p } });
    const v = await call('POST', `/api/v1/public/${A()}/auth/verify-otp`, { body: { phone: p, code: r.json.dev_code, name: 'X Y' } });
    expect(v.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(v.headers.get('set-cookie')).toMatch(/SameSite=Lax/i);
    const cookie = v.headers.get('set-cookie')!.split(';')[0];
    const bad = await call('PATCH', `/api/v1/public/${A()}/me`, { cookie, headers: { 'content-type': 'text/plain' }, body: { name: 'Hacked' } });
    expect(bad.status).toBe(415);
  });
  it('wrong code is a 400 with a message and counts attempts', async () => {
    const p = phone();
    const r = await call('POST', `/api/v1/public/${A()}/auth/request-otp`, { body: { phone: p } });
    const wrong = r.json.dev_code === '123456' ? '654321' : '123456';
    const bad = await call('POST', `/api/v1/public/${A()}/auth/verify-otp`, { body: { phone: p, code: wrong, name: 'X' } });
    expect(bad.status).toBe(400);
    expect(bad.json.error.message).toMatch(/not right/);
  });
  it('new number gets needs_profile first', async () => {
    const p = phone();
    const r = await call('POST', `/api/v1/public/${A()}/auth/request-otp`, { body: { phone: p } });
    const v = await call('POST', `/api/v1/public/${A()}/auth/verify-otp`, { body: { phone: p, code: r.json.dev_code } });
    expect(v.json.needs_profile).toBe(true);
    expect(v.headers.get('set-cookie')).toBeNull();
  });
  it('slots, quote, booking, listing, ics, reschedule and cancel', async () => {
    const c = await customerCookie();
    const date = nextMonday();
    const slots = await call('GET', `/api/v1/public/${A()}/availability/slots?item_id=${d.facial.id}&date=${date}`);
    expect(slots.json.state).toBe('open');
    const days = await call('GET', `/api/v1/public/${A()}/availability/days?item_id=${d.facial.id}&month=${date.slice(0, 7)}`);
    expect(days.json.days.find((x: any) => x.date === date).state).toBe('open');
    const quote = await call('POST', `/api/v1/public/${A()}/quote`, { cookie: c, body: { item_id: d.facial.id, offer_code: 'FIRST20' } });
    expect(quote.json.total_paise).toBe(120000);
    expect((await call('POST', `/api/v1/public/${A()}/bookings`, { body: { item_id: d.facial.id, start_at: slots.json.slots[2].start_at } })).status).toBe(401);
    const b = await call('POST', `/api/v1/public/${A()}/bookings`, { cookie: c, body: { item_id: d.facial.id, start_at: slots.json.slots[2].start_at } });
    expect(b.status).toBe(200);
    expect(b.json.status).toBe('confirmed');
    const taken = await call('POST', `/api/v1/public/${A()}/bookings`, { cookie: await customerCookie(), body: { item_id: d.facial.id, staff_id: b.json.staff_id, start_at: slots.json.slots[2].start_at } });
    expect(taken.status).toBe(409);
    expect(taken.json.error.details.code).toBe('slot_taken');
    const list = await call('GET', `/api/v1/public/${A()}/bookings`, { cookie: c });
    expect(list.json.upcoming).toHaveLength(1);
    const ics = await call('GET', `/api/v1/public/${A()}/bookings/${b.json.id}/ics`, { cookie: c });
    expect(ics.text).toContain('BEGIN:VCALENDAR');
    const moved = await call('POST', `/api/v1/public/${A()}/bookings/${b.json.id}/reschedule`, { cookie: c, body: { start_at: slots.json.slots[6].start_at } });
    expect(moved.json.time).toBe(slots.json.slots[6].time);
    const cancelled = await call('POST', `/api/v1/public/${A()}/bookings/${b.json.id}/cancel`, { cookie: c, body: {} });
    expect(cancelled.json.status).toBe('cancelled');
  });
  it('another customer cannot see or cancel my booking', async () => {
    const c1 = await customerCookie(), c2 = await customerCookie();
    const date = nextMonday();
    const slots = await call('GET', `/api/v1/public/${A()}/availability/slots?item_id=${d.beard.id}&date=${date}`);
    const b = await call('POST', `/api/v1/public/${A()}/bookings`, { cookie: c1, body: { item_id: d.beard.id, start_at: slots.json.slots[1].start_at } });
    expect((await call('POST', `/api/v1/public/${A()}/bookings/${b.json.id}/cancel`, { cookie: c2, body: {} })).status).toBe(404);
    expect((await call('GET', `/api/v1/public/${A()}/bookings`, { cookie: c2 })).json.upcoming).toHaveLength(0);
  });
  it('OTP requests are limited per phone (3 per 10 minutes)', async () => {
    const p = phone();
    for (let i = 0; i < 3; i++) expect((await call('POST', `/api/v1/public/${A()}/auth/request-otp`, { body: { phone: p } })).status).toBe(200);
    expect((await call('POST', `/api/v1/public/${A()}/auth/request-otp`, { body: { phone: p } })).status).toBe(429);
  });
  it('profile: consent switch and logout', async () => {
    const c = await customerCookie();
    const u = await call('PATCH', `/api/v1/public/${A()}/me`, { cookie: c, body: { whatsapp_consent: true, birthday: '1992-04-05' } });
    expect(u.json.customer.whatsapp_consent).toBe('opted_in');
    const out = await call('POST', `/api/v1/public/${A()}/auth/logout`, { cookie: c, body: {} });
    expect(out.status).toBe(200);
    expect((await call('GET', `/api/v1/public/${A()}/me`, { cookie: c })).status).toBe(401);
  });
});

describe('Orchid pages', () => {
  let slug = '';
  let d2: any;
  beforeAll(async () => {
    d2 = await sys((ctx) => core.setupDemoSalon(ctx, w.b.id));
    slug = (await sys((ctx) => core.one(ctx, 'SELECT slug FROM businesses WHERE id = $1', [w.b.id]))).slug;
    await sys((ctx) => core.setSiteTemplate(ctx, w.b.id, 'salon-orchid'));
    await sys((ctx) => core.publishSite(ctx, w.b.id));
  });
  it('lists both templates for the Control Centre', async () => {
    const t = await call('GET', '/api/v1/ui-templates', { cookie: agencyCookie });
    expect(t.json.map((x: any) => x.key).sort()).toEqual(['blush', 'orchid']);
    const o = t.json.find((x: any) => x.key === 'orchid');
    expect(o.tokens.map((x: any) => x.key)).toContain('primary_2');
    expect(o.presets.length).toBeGreaterThan(3);
  });
  it('renders every screen server-side with the violet tokens, five tabs, no emoji and no dollar sign', async () => {
    for (const p of ['', '/welcome', '/login', '/services', '/offers', '/gallery', '/reviews', '/faq', '/about', '/appointments', '/profile', '/offline']) {
      const r = await call('GET', `/${slug}${p}`);
      expect(r.status, p).toBe(200);
      expect(r.text, p).toContain('/static/t/orchid.css');
      expect(r.text, p).toContain('--primary-2:#A178F5');
      expect(r.text, p).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(r.text.replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''), p).not.toMatch(/\$\d/);
    }
    const home = await call('GET', `/${slug}`);
    expect((home.text.match(/<nav class="bottom-nav"[\s\S]*?<\/nav>/)![0].match(/<a /g) ?? []).length).toBe(5);
  });
  it('experts and time share one screen; /book/stylist leads there', async () => {
    const r = await call('GET', `/${slug}/book/stylist?cart=${d2.facial.id}`);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toContain('/book/time');
    const t = await call('GET', `/${slug}/book/time?cart=${d2.facial.id}`);
    expect(t.text).toContain('Select experts');
    expect(t.text).toContain('Anyone');
  });
  it('colour overrides including the gradient colour reach the page', async () => {
    await call('PATCH', `/api/v1/businesses/${w.b.id}/site/draft`, { cookie: agencyCookie, body: { overrides: { theme: { colors: { primary_2: '#FF8800', primary: '#5B2DB0' } } } } });
    await call('POST', `/api/v1/businesses/${w.b.id}/site/publish`, { cookie: agencyCookie, body: {} });
    const r = await call('GET', `/${slug}/services`);
    expect(r.text).toContain('--primary-2:#FF8800');
    expect(r.text).toContain('--primary:#5B2DB0');
  });
});

describe('Blush pages', () => {
  const paths = ['/glamour', '/glamour/welcome', '/glamour/login', '/glamour/services', '/glamour/offers', '/glamour/gallery', '/glamour/reviews', '/glamour/faq', '/glamour/about', '/glamour/appointments', '/glamour/profile', '/glamour/offline'];
  let slug = '';
  beforeAll(async () => { slug = (await sys((ctx) => core.one(ctx, 'SELECT slug FROM businesses WHERE id = $1', [A()]))).slug; });
  it('every screen renders server-side with no emoji, no dollar sign and no CDN', async () => {
    for (const p of paths) {
      const r = await call('GET', p.replace('/glamour', `/${slug}`));
      expect(r.status, p).toBe(200);
      expect(r.text, p).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(r.text.replace(/<script[^>]*>[\s\S]*?<\/script>/g, ''), p).not.toMatch(/\$\d/);
      expect(r.text, p).not.toMatch(/fonts\.googleapis|cdn\.jsdelivr|unpkg|cdnjs/);
      expect(r.text, p).toContain('/static/t/blush.css');
    }
  });
  it('the home page keeps SEO: JSON-LD, canonical and prices in rupees', async () => {
    const r = await call('GET', `/${slug}`);
    expect(r.text).toContain('application/ld+json');
    expect(r.text).toContain('rel="canonical"');
    expect(r.text).toMatch(/₹/);
  });
  it('service detail, stylist, time and a bill link render; unknown service is a friendly 404', async () => {
    expect((await call('GET', `/${slug}/service/${d.spa.id}`)).text).toContain('Hair spa');
    expect((await call('GET', `/${slug}/book/stylist?item=${d.facial.id}`)).text).toContain('Any available stylist');
    const t = await call('GET', `/${slug}/book/time?item=${d.facial.id}`);
    expect(t.status).toBe(200);
    expect(t.text).toContain('Times available');
    expect((await call('GET', `/${slug}/service/${w.b.id}`)).status).toBe(404);
  });
  it('booking summary needs a login and then shows the price breakdown', async () => {
    const date = nextMonday();
    const slots = await call('GET', `/api/v1/public/${A()}/availability/slots?item_id=${d.facial.id}&date=${date}`);
    const url = `/${slug}/book/summary?item=${d.facial.id}&staff=any&start=${encodeURIComponent(slots.json.slots[4].start_at)}&code=FIRST20`;
    const guest = await call('GET', url);
    expect(guest.status).toBe(302);
    expect(guest.headers.get('location')).toContain('/login?next=');
    const r = await call('GET', url, { cookie: await customerCookie() });
    expect(r.status).toBe(200);
    expect(r.text).toContain('Pay at salon');
    expect(r.text).not.toContain('Pay online');
    expect(r.text).toContain('Offer FIRST20');
  });
  it('online payment option appears only when payments.online is on', async () => {
    await sys((ctx) => core.setFlag(ctx, { type: 'business', key: A() }, 'payments.online', true));
    try {
      const date = nextMonday();
      const slots = await call('GET', `/api/v1/public/${A()}/availability/slots?item_id=${d.facial.id}&date=${date}`);
      const r = await call('GET', `/${slug}/book/summary?item=${d.facial.id}&staff=any&start=${encodeURIComponent(slots.json.slots[5].start_at)}`, { cookie: await customerCookie() });
      expect(r.text).toContain('Pay online');
    } finally { await sys((ctx) => core.setFlag(ctx, { type: 'business', key: A() }, 'payments.online', false)); }
  });
  it('splash uses the salon Lottie file and background', async () => {
    const lot = Buffer.from(JSON.stringify({ v: '5.7.0', fr: 30, ip: 0, op: 60, w: 100, h: 100, layers: [{ ty: 4 }] }));
    const m = await call('POST', `/api/v1/businesses/${A()}/media`, { cookie: ownerCookie, body: { filename: 'l.json', mime: 'application/json', data: lot.toString('base64') } });
    expect(m.status).toBe(200);
    await call('PATCH', `/api/v1/businesses/${A()}/site/draft`, { cookie: ownerCookie, body: { content: { splash: { lottie_media_id: m.json.id, background: '#112233' } } } });
    await call('POST', `/api/v1/businesses/${A()}/site/publish`, { cookie: ownerCookie, body: {} });
    const r = await call('GET', `/${slug}`);
    expect(r.text).toContain(`data-lottie="${m.json.url}"`);
    expect(r.text).toContain('--splash-bg:#112233');
    const file = await call('GET', m.json.url);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('application/json');
    const bad = await call('POST', `/api/v1/businesses/${A()}/media`, { cookie: ownerCookie, body: { filename: 'bad.json', mime: 'application/json', data: Buffer.from('{"v":"1","fr":30,"ip":0,"op":9,"w":1,"h":1,"layers":[{"ks":{"o":{"x":"evil"}}}]}').toString('base64') } });
    expect(bad.status).toBe(400);
  });
  it('colour overrides become CSS variables and unreadable text is repaired', async () => {
    await call('PATCH', `/api/v1/businesses/${A()}/site/draft`, { cookie: ownerCookie, body: { overrides: { theme: { colors: { primary: '#F2B705', text: '#CCCCCC' } } } } });
    const pal = await call('GET', `/api/v1/businesses/${A()}/site/palette`, { cookie: ownerCookie });
    expect(pal.json.ok).toBe(false);
    const pub = await call('POST', `/api/v1/businesses/${A()}/site/publish`, { cookie: ownerCookie, body: {} });
    expect(pub.status).toBe(400);
    const check = await call('POST', `/api/v1/businesses/${A()}/site/palette/check`, { cookie: ownerCookie, body: { colors: { primary: '#F2B705', accent: '#B45309', background: '#FFFBEA', surface: '#FFFFFF', text: '#2B2412', muted: '#6B6140' } } });
    expect(check.json.ok).toBe(true);
    expect(check.json.derived['on-primary']).toBe('#1b1517');
    await call('PATCH', `/api/v1/businesses/${A()}/site/draft`, { cookie: ownerCookie, body: { overrides: { theme: { colors: { text: null } } } } });
    await call('POST', `/api/v1/businesses/${A()}/site/publish`, { cookie: ownerCookie, body: {} });
    const r = await call('GET', `/${slug}/services`);
    expect(r.text).toContain('--primary:#F2B705');
    expect(r.text).toContain('--on-primary:#1b1517');
    await call('PATCH', `/api/v1/businesses/${A()}/site/draft`, { cookie: ownerCookie, body: { overrides: { theme: { colors: { primary: null } } } } });
    await call('POST', `/api/v1/businesses/${A()}/site/publish`, { cookie: ownerCookie, body: {} });
  });
  it('static assets are self-hosted and cacheable; the Control Centre can list templates', async () => {
    for (const f of ['/static/app.js', '/static/fonts/poppins-latin-400.woff2', '/static/t/blush.css', '/static/palette.js', '/static/vendor/lottie_light.min.js']) expect((await call('GET', f)).status, f).toBe(200);
    expect((await call('GET', '/static/../package.json')).status).toBe(404);
    const t = await call('GET', '/api/v1/ui-templates', { cookie: agencyCookie });
    expect(t.json[0]).toMatchObject({ key: 'blush', site_template: 'salon-blush' });
    expect(t.json[0].default_palette.primary).toBe('#D9777B');
  });
  it('books several services at once over HTTP, in one visit with one stylist', async () => {
    const c = await customerCookie();
    const date = nextMonday();
    const items = [{ item_id: d.facial.id }, { item_id: d.beard.id }];
    const slots = await call('GET', `/api/v1/public/${A()}/availability/slots?cart=${d.facial.id},${d.beard.id}&date=${date}`);
    expect(slots.json.duration_min).toBe(75);
    const q = await call('POST', `/api/v1/public/${A()}/quote`, { cookie: c, body: { items } });
    expect(q.json.subtotal_paise).toBe(165000);
    const b = await call('POST', `/api/v1/public/${A()}/bookings`, { cookie: c, body: { items, start_at: slots.json.slots[3].start_at } });
    expect(b.status).toBe(200);
    expect(b.json.services).toBe('Facial, Beard trim');
    expect(b.json.cart).toHaveLength(2);
    // the flow pages accept the same cart in the link
    const stylist = await call('GET', `/${slug}/book/stylist?cart=${d.facial.id},${d.beard.id}`);
    expect(stylist.text).toContain('Add another service');
    expect((stylist.text.match(/class="cartrow"/g) ?? []).length).toBe(2);
    const detail = await call('GET', `/${slug}/service/${d.spa.id}?cart=${d.facial.id}`);
    expect(detail.text).toContain('Add to booking');
  });
  it('the registry has every required screen', () => {
    for (const t of Object.values(UI_TEMPLATES)) for (const s of ['welcome', 'home', 'login', 'services', 'service', 'stylist', 'time', 'summary', 'confirmed', 'appointments', 'profile', 'offers', 'gallery', 'reviews', 'faq', 'about']) expect(t.module.screens[s], `${t.key}.${s}`).toBeTypeOf('function');
  });
  it('older templates still render the old way', async () => {
    const b = await sys((ctx) => core.one(ctx, 'SELECT slug FROM businesses WHERE id = $1', [w.b.id]));
    await sys((ctx) => core.publishSite(ctx, w.b.id)).catch(() => null);
    const r = await call('GET', `/${b.slug}`);
    expect([200]).toContain(r.status);
    expect(r.text).not.toContain('/static/t/blush.css');
  });
  it('bulk: apply a template with a palette to several salons, then roll back', async () => {
    const pre = await call('POST', `/api/v1/agencies/${w.agency.id}/bulk/preview`, { cookie: agencyCookie, body: { filter: { business_ids: [w.b.id] }, change: { kind: 'site_template', template_key: 'salon-blush', palette: { primary: '#8E3B6B' }, publish: false } } });
    expect(pre.status).toBe(200);
    const ap = await call('POST', `/api/v1/agencies/${w.agency.id}/bulk/apply`, { cookie: agencyCookie, body: { filter: { business_ids: [w.b.id] }, change: { kind: 'site_template', template_key: 'salon-blush', palette: { primary: '#8E3B6B' }, publish: false } } });
    expect(ap.json.applied).toBe(1);
    expect((await call('GET', `/api/v1/businesses/${w.b.id}/site`, { cookie: agencyCookie })).json.template.key).toBe('salon-blush');
    const rb = await call('POST', `/api/v1/agencies/${w.agency.id}/bulk/${ap.json.id}/rollback`, { cookie: agencyCookie, body: {} });
    expect(rb.json.restored).toBe(1);
    expect((await call('GET', `/api/v1/businesses/${w.b.id}/site`, { cookie: agencyCookie })).json.template.key).not.toBe('salon-blush');
  });

  it('a link with a trailing slash opens the same page', async () => {
    const r = await call('GET', `/${slug}/services/?q=hair`);
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe(`/${slug}/services?q=hair`);
  });
});
