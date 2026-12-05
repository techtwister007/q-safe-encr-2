import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetDb, makeWorld, sys } from '../../../packages/core/test/helpers.ts';
import * as core from '@vs/core';
import { createApp } from '../src/app.ts';

const app = createApp();
let w: Awaited<ReturnType<typeof makeWorld>>;
let d: any;
let ownerCookie = '', recCookie = '', agencyCookie = '';
let waKey = '', agentKey = '';
const A = () => w.a.id;

async function call(method: string, path: string, opts: { body?: unknown; cookie?: string; bearer?: string; headers?: Record<string, string>; form?: Record<string, string>; host?: string } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  if (opts.host) headers.host = opts.host;
  let body: any;
  if (opts.form) { body = new URLSearchParams(opts.form).toString(); headers['content-type'] = 'application/x-www-form-urlencoded'; }
  else if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['content-type'] ??= 'application/json'; }
  const r = await app.request(`http://localhost${path}`, { method, headers, body, redirect: 'manual' });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, headers: r.headers, json: ct.includes('json') ? await r.json() : null, text: ct.includes('json') ? '' : await r.text() };
}
async function login(email: string, password: string) {
  const r = await call('POST', '/api/v1/auth/login', { body: { email, password } });
  expect(r.status).toBe(200);
  return r.headers.get('set-cookie')!.split(';')[0];
}

beforeAll(async () => {
  process.env.PUBLIC_BASE_URL = 'http://localhost';
  await resetDb();
  w = await makeWorld();
  ownerCookie = await login('owner@glamour.test', 'pass1234');
  agencyCookie = await login('am@vectorscale.test', 'pass1234');
  d = await sys((ctx) => core.setupDemoSalon(ctx, A()));
  const pinRes = await call('POST', '/api/v1/auth/pin', { cookie: ownerCookie, body: { business_id: A(), member_id: w.recA.id, pin: '2222' } });
  expect(pinRes.status).toBe(200);
  recCookie = pinRes.headers.get('set-cookie')!.split(';')[0];
  const k1 = await call('POST', `/api/v1/agencies/${w.agency.id}/api-keys`, { cookie: agencyCookie, body: { name: 'WhatsApp system', kind: 'whatsapp' } });
  waKey = k1.json.token;
  const k2 = await call('POST', `/api/v1/agencies/${w.agency.id}/api-keys`, { cookie: agencyCookie, body: { name: 'Claude', kind: 'agent', permissions: ['write'] } });
  agentKey = k2.json.token;
});
afterAll(async () => { await core.closePools(); });

describe('auth & basics', () => {
  it('login, me, wrong password, no auth, openapi', async () => {
    expect((await call('POST', '/api/v1/auth/login', { body: { email: 'owner@glamour.test', password: 'nope' } })).status).toBe(401);
    expect((await call('GET', `/api/v1/businesses/${A()}`)).status).toBe(401);
    const me = await call('GET', '/api/v1/me', { cookie: recCookie });
    expect(me.json.businesses).toHaveLength(1);
    expect(me.json.businesses[0].role).toBe('receptionist');
    const spec = await call('GET', '/api/v1/openapi.json');
    expect(Object.keys(spec.json.paths).length).toBeGreaterThan(100);
    expect(spec.json.paths['/api/v1/businesses/{bid}/bills'].post.requestBody).toBeTruthy();
  });
  it('cookie writes must be JSON (CSRF guard); bad ids and missing routes are clean errors', async () => {
    const r = await call('POST', `/api/v1/businesses/${A()}/customers`, { cookie: recCookie, form: { name: 'x' } });
    expect(r.status).toBe(415);
    expect((await call('GET', `/api/v1/businesses/${A()}/customers/not-a-uuid`, { cookie: recCookie })).status).toBe(400);
    expect((await call('GET', '/api/v1/nope', { cookie: recCookie })).status).toBe(404);
    expect((await call('GET', `/api/v1/businesses/${w.b.id}/menu`, { cookie: recCookie })).status).toBe(403);
  });
});

describe('counter flow over HTTP', () => {
  let cust: any;
  it('validation errors are readable', async () => {
    const r = await call('POST', `/api/v1/businesses/${A()}/customers`, { cookie: recCookie, body: { phone: '98' } });
    expect(r.status).toBe(400);
    expect(r.json.error.message).toMatch(/name/);
  });
  it('create customer, duplicate → 409 with existing id, dry run creates nothing', async () => {
    const dry = await call('POST', `/api/v1/businesses/${A()}/customers?dry_run=true`, { cookie: recCookie, body: { name: 'Dry Run', phone: '9833000000' } });
    expect(dry.json.dry_run).toBe(true);
    expect(dry.json.changes[0].action).toBe('customer.create');
    expect((await call('GET', `/api/v1/businesses/${A()}/customers?q=Dry`, { cookie: recCookie })).json).toHaveLength(0);
    cust = (await call('POST', `/api/v1/businesses/${A()}/customers`, { cookie: recCookie, body: { name: 'Meena', phone: '9833000001', consent: 'opted_in' } })).json;
    const dup = await call('POST', `/api/v1/businesses/${A()}/customers`, { cookie: recCookie, body: { name: 'Meena', phone: '9833000001' } });
    expect(dup.status).toBe(409);
    expect(dup.json.error.details.existing_id).toBe(cust.id);
  });
  it('bill with idempotency key is created once', async () => {
    const body = { customer_id: cust.id, lines: [{ item_id: d.facial.id, staff_id: d.ravi.id }], payments: [{ mode: 'upi', amount_paise: 150000 }] };
    const r1 = await call('POST', `/api/v1/businesses/${A()}/bills`, { cookie: recCookie, body, headers: { 'idempotency-key': 'bill-1' } });
    const r2 = await call('POST', `/api/v1/businesses/${A()}/bills`, { cookie: recCookie, body, headers: { 'idempotency-key': 'bill-1' } });
    expect(r1.status).toBe(200);
    expect(r2.headers.get('idempotent-replay')).toBe('true');
    expect(r2.json.id).toBe(r1.json.id);
    const bills = await call('GET', `/api/v1/businesses/${A()}/bills?customer_id=${cust.id}`, { cookie: recCookie });
    expect(bills.json).toHaveLength(1);
    const sheet = await call('GET', `/api/v1/businesses/${A()}/customers/${cust.id}`, { cookie: recCookie });
    expect(sheet.json.visits_count).toBe(1);
  });
  it('receptionist cannot see owner dashboard; owner can', async () => {
    expect((await call('GET', `/api/v1/businesses/${A()}/dashboard/today`, { cookie: recCookie })).status).toBe(403);
    const t = await call('GET', `/api/v1/businesses/${A()}/dashboard/today`, { cookie: ownerCookie });
    expect(t.json.bills).toBe(1);
  });
});

describe('AI agent key', () => {
  it('risky action returns 202 + approval; owner approves via API', async () => {
    const r = await call('POST', `/api/v1/businesses/${A()}/catalogue/bulk-price`, { bearer: agentKey, body: { percent: 10 } });
    expect(r.status).toBe(202);
    const aps = await call('GET', `/api/v1/approvals?business_id=${A()}&status=pending`, { cookie: ownerCookie });
    const ap = aps.json.find((a: any) => a.type === 'catalogue.bulk_price');
    expect((await call('POST', `/api/v1/approvals/${ap.id}/decide`, { bearer: agentKey, body: { decision: 'approve' } })).status).toBe(403);
    expect((await call('POST', `/api/v1/approvals/${ap.id}/decide`, { cookie: ownerCookie, body: { decision: 'approve' } })).status).toBe(200);
    const item = await call('GET', `/api/v1/businesses/${A()}/items/${d.facial.id}`, { cookie: ownerCookie });
    expect(item.json.price_paise).toBe(165000);
  });
  it('agent cannot use WhatsApp endpoints; bad key → 401', async () => {
    expect((await call('GET', '/api/v1/whatsapp/outbox', { bearer: 'vs_ak_bad' })).status).toBe(401);
    expect((await call('POST', `/api/v1/whatsapp/businesses/${A()}/leads`, { bearer: agentKey, body: { phone: '9833000099' } })).status).toBe(403);
  });
});

describe('WhatsApp system boundary', () => {
  it('chatbot creates customer, lead, booking request; pulls outbox; reports status; STOP opts out', async () => {
    const c = await call('POST', `/api/v1/whatsapp/businesses/${A()}/customers`, { bearer: waKey, body: { phone: '+91 98330 00002', name: 'Chat Lady' } });
    expect(c.json.created).toBe(true);
    const again = await call('POST', `/api/v1/whatsapp/businesses/${A()}/customers`, { bearer: waKey, body: { phone: '9833000002' } });
    expect(again.json.created).toBe(false);
    const ctxr = await call('GET', `/api/v1/whatsapp/businesses/${A()}/context`, { bearer: waKey });
    expect(ctxr.json.whatsapp_mode).toBe('own');
    expect(ctxr.json.menu.categories.length).toBeGreaterThan(0);
    const br = await call('POST', `/api/v1/whatsapp/businesses/${A()}/booking-requests`, { bearer: waKey, body: { name: 'Chat Lady', phone: '9833000002', items: [{ item_id: d.facial.id }], date: '2030-01-05', time_of_day: 'evening' } });
    expect(br.json.status).toBe('requested');
    expect(br.json.source).toBe('whatsapp');
    const lead = await call('POST', `/api/v1/whatsapp/businesses/${A()}/leads`, { bearer: waKey, body: { phone: '9833000003', notes: 'price of keratin?' } });
    expect(lead.json.source).toBe('whatsapp');
    const out = await call('GET', `/api/v1/whatsapp/outbox?business_id=${A()}`, { bearer: waKey });
    expect(out.json.length).toBeGreaterThan(0);
    expect(out.json[0]).toHaveProperty('preview_text');
    expect((await call('GET', `/api/v1/whatsapp/outbox?business_id=${A()}`, { bearer: waKey })).json).toHaveLength(0);
    expect((await call('POST', `/api/v1/whatsapp/messages/${out.json[0].id}/status`, { bearer: waKey, body: { status: 'delivered' } })).status).toBe(200);
    const stop = await call('POST', `/api/v1/whatsapp/businesses/${A()}/consent`, { bearer: waKey, body: { phone: '9833000002', status: 'opted_out' } });
    expect(stop.json.updated).toBe(1);
    // receptionist cannot pull the outbox
    expect((await call('GET', `/api/v1/whatsapp/outbox?business_id=${A()}`, { cookie: recCookie })).status).toBe(403);
  });
});

describe('public pages', () => {
  it('site 404 before publish text, then live with JSON-LD and footer credit', async () => {
    const before = await call('GET', '/glamour-studio');
    expect(before.text).toContain('Website coming soon');
    await call('POST', `/api/v1/businesses/${A()}/site/publish`, { cookie: ownerCookie, body: {} });
    const r = await call('GET', '/glamour-studio');
    expect(r.status).toBe(200);
    expect(r.text).toContain('application/ld+json');
    expect(r.text).toContain('"@type":"BeautySalon"');
    expect(r.text).toContain('Haircut');
    expect(r.text).toContain('Crafted by');
    expect(r.text).toContain('rel="manifest"'); // premium: branded app
    expect((await call('GET', '/glamour-studio/manifest.json')).json.name).toBe('Glamour Studio');
    expect((await call('GET', '/hair-hub/manifest.json')).status).toBe(404);
    expect((await call('GET', '/sitemap.xml')).text).toContain('/glamour-studio');
    expect((await call('GET', '/no-such-salon')).status).toBe(404);
  });
  it('booking form → request in calendar; honeypot ignored', async () => {
    const form = { name: 'Web Visitor', phone: '9833000010', item: `${d.haircut.id}:${d.haircut.variants[1].id}`, date: '2030-01-06', time_of_day: 'morning' };
    const r = await call('POST', '/glamour-studio/book', { form });
    expect(r.text).toContain('Request sent');
    await call('POST', '/glamour-studio/book', { form: { ...form, website: 'spam' } });
    const cal = await call('GET', `/api/v1/businesses/${A()}/calendar?date=2030-01-06`, { cookie: recCookie });
    expect(cal.json.requests.filter((x: any) => x.customer_name === 'Web Visitor')).toHaveLength(1);
    const bad = await call('POST', '/glamour-studio/book', { form: { ...form, phone: '12' } });
    expect(bad.status).toBe(400);
    expect(bad.text).toContain('valid mobile');
  });
  it('tap page records the tap and redirects button clicks', async () => {
    const l = await call('POST', `/api/v1/businesses/${A()}/links`, { cookie: ownerCookie, body: { placement: 'counter', label: 'Counter NFC' } });
    const tap = await call('GET', `/t/${l.json.code}?s=nfc`);
    expect(tap.text).toContain('Rate us on Google');
    const go = await call('GET', `/t/${l.json.code}/go/review?s=nfc`);
    expect(go.status).toBe(302);
    expect(go.headers.get('location')).toBe('https://g.page/r/glamour/review');
    const links = await call('GET', `/api/v1/businesses/${A()}/links`, { cookie: ownerCookie });
    expect(links.json[0]).toMatchObject({ opens: 1, clicks: 1 });
    const qr = await call('GET', `/api/v1/businesses/${A()}/links/${l.json.id}/qr`, { cookie: ownerCookie });
    expect(qr.headers.get('content-type')).toBe('image/svg+xml');
    await call('PATCH', `/api/v1/businesses/${A()}/links/${l.json.id}`, { cookie: ownerCookie, body: { kind: 'redirect', destination: 'instagram' } });
    expect((await call('GET', `/t/${l.json.code}`)).headers.get('location')).toBe('https://instagram.com/glamour');
  });
  it('card, bill and feedback pages from WhatsApp links', async () => {
    const msgs = await sys((ctx) => core.q(ctx, `SELECT * FROM message_requests WHERE business_id = $1 AND type = 'bill_receipt' ORDER BY created_at`, [A()]));
    const billUrl = new URL(msgs[0].links.bill_url);
    const bill = await call('GET', billUrl.pathname);
    expect(bill.text).toMatch(/Bill #1|Tax invoice #1/);
    const cardUrl = new URL(msgs[0].links.card_url);
    expect((await call('GET', cardUrl.pathname)).text).toContain('Hi Meena');
    expect((await call('GET', cardUrl.pathname.replace('/glamour-studio/', '/hair-hub/'))).status).toBe(404);
    const pv = await sys((ctx) => core.q(ctx, `SELECT * FROM message_requests WHERE business_id = $1 AND type = 'post_visit_feedback_review'`, [A()]));
    const fb = new URL(pv[0].links.feedback_url).pathname;
    expect((await call('GET', fb)).text).toContain('How was your visit');
    const sent = await call('POST', fb, { form: { rating: '5', comment: 'Lovely' } });
    expect(sent.text).toContain('Rate us on Google');
    expect((await call('GET', fb)).text).toContain('we have your feedback');
  });
  it('soft review routing: unhappy customers reach the owner first, Google stays available; strict hides it', async () => {
    const item = (await sys((ctx) => core.q(ctx, `SELECT id, price_paise FROM catalogue_items WHERE business_id = $1 AND active AND price_type = 'fixed' AND NOT EXISTS (SELECT 1 FROM item_variants v WHERE v.item_id = catalogue_items.id) ORDER BY price_paise DESC LIMIT 1`, [A()])))[0];
    const cust = await sys((ctx) => core.createCustomer(ctx, A(), { name: 'Routing Test', phone: '9811100001' }));
    const orders = [];
    for (let k = 0; k < 2; k++) orders.push(await sys((ctx) => core.createOrder(ctx, A(), { customer_id: cust.id, lines: [{ item_id: item.id }], payments: [{ mode: 'cash', amount_paise: item.price_paise }] })));
    const link = async (o: any) => new URL((await sys((ctx) => core.customerLinks(ctx, A(), o.customer_id, { order_id: o.id }))).feedback_url).pathname;
    const soft = await call('POST', await link(orders[0]), { form: { rating: '2', comment: 'Waited long' } });
    expect(soft.text).toContain('owner will look into it');
    expect(soft.text).not.toContain('Rate us on Google');
    expect(soft.text).toContain('also review us on');
    await sys((ctx) => core.setFlag(ctx, { type: 'business', key: A() }, 'reviews.routing', 'strict'));
    const strict = await call('POST', await link(orders[1]), { form: { rating: '2' } });
    expect(strict.text).toContain('owner will look into it');
    expect(strict.text).not.toContain('g.page');
    await sys((ctx) => core.setFlag(ctx, { type: 'business', key: A() }, 'reviews.routing', 'soft'));
  });
  it('custom domain serves the site at root and old link 301s', async () => {
    const dom = await call('POST', `/api/v1/businesses/${A()}/domains`, { cookie: ownerCookie, body: { host: 'www.glamour.example' } });
    await sys((ctx) => core.verifyDomain(ctx, A(), dom.json.id, async () => [[dom.json.verification_token]]));
    const root = await call('GET', '/', { host: 'www.glamour.example' });
    expect(root.status).toBe(200);
    expect(root.text).toContain('Glamour Studio');
    expect(root.text).toContain('href="/book"');
    const old = await call('GET', '/glamour-studio/book');
    expect(old.status).toBe(301);
    expect(old.headers.get('location')).toBe('https://www.glamour.example/book');
    expect((await call('GET', '/book', { host: 'www.glamour.example' })).text).toContain('Send request');
  });
  it('staff app shell is served', async () => {
    const r = await call('GET', '/app');
    expect(r.text).toContain('/static/staff/core.js');
    expect(r.text).toContain('/static/staff/staff.css');
    expect(r.text).toContain('rel="manifest"');
  });
  it('staff app is installable and its files are served', async () => {
    const man = await call('GET', '/app/manifest.json');
    expect(man.json.name).toBe('VectorScale');
    expect(man.json.display).toBe('standalone');
    expect(man.json.icons.length).toBeGreaterThan(0);
    const sw = await call('GET', '/app/sw.js');
    expect(sw.text).toContain('/static/staff/staff.css');
    for (const f of ['core.js', 'reception.js', 'owner.js', 'agency.js', 'setup.js', 'look.js', 'staff.css', 'icons.svg']) {
      const r = await call('GET', '/static/staff/' + f);
      expect(r.status).toBe(200);
    }
  });
});

describe('control centre over HTTP', () => {
  it('health, bulk preview/apply/rollback', async () => {
    const h = await call('GET', `/api/v1/agencies/${w.agency.id}/health`, { cookie: agencyCookie });
    expect(h.json).toHaveLength(2);
    const body = { filter: {}, change: { kind: 'flag', key: 'site.footer_credit', value: false } };
    const p = await call('POST', `/api/v1/agencies/${w.agency.id}/bulk/preview`, { cookie: agencyCookie, body });
    expect(p.json.errors).toBe(0);
    const a = await call('POST', `/api/v1/agencies/${w.agency.id}/bulk/apply`, { cookie: agencyCookie, body });
    expect(a.json.applied).toBe(2);
    const site = await call('GET', '/', { host: 'www.glamour.example' });
    expect(site.text).not.toContain('Crafted by');
    await call('POST', `/api/v1/agencies/${w.agency.id}/bulk/${a.json.id}/rollback`, { cookie: agencyCookie, body: {} });
    expect((await call('GET', '/', { host: 'www.glamour.example' })).text).toContain('Crafted by');
    expect((await call('GET', `/api/v1/agencies/${w.agency.id}/health`, { cookie: ownerCookie })).status).toBe(403);
  });
  it('csv export', async () => {
    const r = await call('GET', `/api/v1/businesses/${A()}/export/customers.csv`, { cookie: ownerCookie });
    expect(r.headers.get('content-type')).toContain('text/csv');
    expect(r.text).toContain('Meena');
  });
});

describe('production endpoints', () => {
  it('health, deep health, TLS ask, PDFs and login rate limit', async () => {
    const h = await call('GET', '/api/v1/health');
    expect(h.status).toBe(200);
    expect(h.json.ok).toBe(true);
    const deep = await call('GET', '/api/v1/health/deep');
    expect([200, 503]).toContain(deep.status);
    expect(Array.isArray(deep.json.problems)).toBe(true);
    process.env.HEALTH_TOKEN = 'tok';
    expect((await call('GET', '/api/v1/health/deep')).status).toBe(401);
    expect([200, 503]).toContain((await call('GET', '/api/v1/health/deep?token=tok')).status);
    delete process.env.HEALTH_TOKEN;

    expect((await call('GET', '/internal/tls-ask?domain=localhost')).status).toBe(200);
    expect((await call('GET', '/internal/tls-ask?domain=random-site.example')).status).toBe(404);

    await call('POST', `/api/v1/businesses/${A()}/reports`, { cookie: ownerCookie, body: { month: '2026-11' } });
    const pdf = await app.request(`http://localhost/api/v1/businesses/${A()}/reports/2026-11/pdf`, { headers: { cookie: ownerCookie } });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
    await call('POST', `/api/v1/businesses/${A()}/links`, { cookie: ownerCookie, body: { placement: 'mirror' } });
    const qr = await app.request(`http://localhost/api/v1/businesses/${A()}/links/print.pdf`, { headers: { cookie: ownerCookie } });
    expect(qr.status).toBe(200);
    expect(qr.headers.get('content-type')).toBe('application/pdf');
    // receptionist cannot read reports
    expect((await call('GET', `/api/v1/businesses/${A()}/reports/2026-11/pdf`, { cookie: recCookie })).status).toBe(403);

    // shared limiter: 10 logins per 10 minutes per client IP
    const ip = { 'x-forwarded-for': '203.0.113.9' };
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await call('POST', '/api/v1/auth/login', { body: { email: 'nobody@x.test', password: 'x' }, headers: ip })).status);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
    // a forged earlier hop does not give a fresh bucket
    expect((await call('POST', '/api/v1/auth/login', { body: { email: 'nobody@x.test', password: 'x' }, headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.9' } })).status).toBe(429);
  });
});

describe('WhatsApp provider webhook route', () => {
  it('ChatSync: the secret rides in the URL path or ?token= (its webhooks are unsigned); a wrong token is refused', async () => {
    await sys((ctx) => core.wa.setupFakeWhatsApp(ctx));
    const own = (await sys((ctx) => core.wa.numberForBusiness(ctx, w.a.id)))!;
    await sys((ctx) => core.q(ctx, `UPDATE wa.numbers SET provider = 'chatsync', webhook_secret_ref = 'CS_ROUTE_HOOK' WHERE id = $1`, [own.id]));
    process.env.CS_ROUTE_HOOK = 'route-secret-123';
    try {
      const body = JSON.stringify({ whatsapp_bot_id: 1, chat_id: '919800000777', first_name: 'Test', wa_message_id: 'wamid.ROUTE1', user_message: 'hello' });
      const post = (path: string) => app.request(`/api/v1/wa/webhooks/${path}`, { method: 'POST', body, headers: { 'content-type': 'application/json' } });
      expect((await post(`${own.id}/wrong`)).status).toBe(401);
      expect((await post(own.id)).status).toBe(401);
      const r = await post(`${own.id}/route-secret-123`);
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ ok: true, accepted: 1 });
      expect(await (await post(`${own.id}?token=route-secret-123`)).json()).toMatchObject({ accepted: 0, duplicates: 1 });
      // a client-sent x-vs-url-token header is ignored
      const spoof = await app.request(`/api/v1/wa/webhooks/${own.id}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-vs-url-token': 'route-secret-123' } });
      expect(spoof.status).toBe(401);
    } finally {
      await sys((ctx) => core.q(ctx, `UPDATE wa.numbers SET provider = 'fake', webhook_secret_ref = NULL WHERE id = $1`, [own.id]));
    }
  });
});
