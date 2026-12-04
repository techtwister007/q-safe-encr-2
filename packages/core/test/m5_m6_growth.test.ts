import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetDb, makeWorld, actorOf } from './helpers.ts';
import {
  withTx, closePools, q, SYSTEM, setupDemoSalon, createCustomer, createOrder, createBooking, runAutomations, claimDueMessages, updateMessageStatus, todayMetrics, insights,
  customerMetrics, growthMetrics, feedbackMetrics, createCampaign, submitCampaign, listApprovals, decideApproval, getCampaign, previewSegment, segmentCustomers, listReports,
  getReport, sendReport, createWebhookEndpoint, deliverWebhooks, signWebhook, hmac, zonedTime, submitClosing, createLead, addReputationSnapshot, updateBusiness, type Actor,
} from '../src/index.ts';

let w: Awaited<ReturnType<typeof makeWorld>>;
let d: Awaited<ReturnType<typeof setupDemoSalon>>;
let owner: Actor, rec: Actor, agency: Actor;
const A = () => w.a.id;
const T = (date: string, time = '11:00') => zonedTime(date, time);
const at = <R>(actor: Actor, when: Date, fn: (ctx: any) => Promise<R>) => withTx(actor, fn, { now: when });
const run = (when: Date) => runAutomations({ now: when, businessIds: [A()] }).then((r) => r[A()] as Record<string, number>);
const msgs = (type: string, customerId?: string) => withTx(SYSTEM, (ctx) => q(ctx, `SELECT * FROM message_requests WHERE business_id = $1 AND type = $2 ${customerId ? 'AND customer_id = $3' : ''} ORDER BY created_at`, customerId ? [A(), type, customerId] : [A(), type]));
let neha: any, raj: any, pia: any, old: any;

beforeAll(async () => {
  await resetDb();
  w = await makeWorld();
  owner = await actorOf(w.ownerA.user_id);
  rec = await actorOf(w.recA.user_id, A());
  agency = await actorOf(w.agencyUser.id);
  d = await withTx(owner, (ctx) => setupDemoSalon(ctx, A()));
  const day = '2027-01-10';
  await at(rec, T(day, '10:00'), async (ctx) => {
    neha = await createCustomer(ctx, A(), { name: 'Neha', phone: '9811000001', birthday: '1996-01-25', consent: 'opted_in' });
    raj = await createCustomer(ctx, A(), { name: 'Raj', phone: '9811000002', consent: 'opted_in' });
    pia = await createCustomer(ctx, A(), { name: 'Pia', phone: '9811000003', consent: 'opted_in' });
    old = await createCustomer(ctx, A(), { name: 'Old Timer', phone: '9811000004' });
  });
  // a customer who last came long ago (unknown consent → not reachable for promos)
  await at(rec, T('2026-12-05'), (ctx) => createOrder(ctx, A(), { customer_id: old.id, lines: [{ item_id: d.facial.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }));
  await at(rec, T(day, '11:00'), async (ctx) => {
    await createOrder(ctx, A(), { customer_id: neha.id, lines: [{ item_id: d.haircut.id, variant_id: d.haircut.variants[1].id, staff_id: d.sana.id }], payments: [{ mode: 'upi', amount_paise: 50000 }] });
    await createOrder(ctx, A(), { customer_id: raj.id, lines: [{ product_id: d.pkg.id }], payments: [{ mode: 'upi', amount_paise: 120000 }] });
    await createOrder(ctx, A(), { customer_id: raj.id, lines: [{ item_id: d.haircut.id, variant_id: d.haircut.variants[0].id, staff_id: d.ravi.id }], payments: [] });
    await createOrder(ctx, A(), { customer_id: pia.id, lines: [{ product_id: d.prepaid.id }], payments: [{ mode: 'cash', amount_paise: 500000 }] });
    await createOrder(ctx, A(), { customer_id: pia.id, lines: [{ item_id: d.colour.id, price_paise: 570000, staff_id: d.sana.id }], payments: [{ mode: 'prepaid', amount_paise: 570000 }] });
    await createBooking(ctx, A(), { customer_id: neha.id, start_at: T('2027-01-11', '12:00').toISOString(), lines: [{ item_id: d.facial.id, staff_id: d.meera.id }] });
  });
});
afterAll(async () => { await closePools(); });

describe('automations', () => {
  it('prepaid low balance, daily summary after closing, idempotent', async () => {
    const bal = await at(rec, T('2027-01-10', '12:00'), async (ctx) => (await (await import('../src/index.ts')).customerBalances(ctx, pia.id)).prepaid_paise);
    expect(bal).toBeGreaterThan(0);
    expect(bal).toBeLessThan(50000);
    await at(rec, T('2027-01-10', '20:30'), (ctx) => submitClosing(ctx, A(), { counted_cash_paise: 500000 }));
    const r = await run(T('2027-01-10', '20:45'));
    expect(r.entitlement_low_balance).toBe(1);
    expect(r.owner_daily_summary).toBe(1);
    const sum = (await msgs('owner_daily_summary'))[0];
    expect(sum.recipient).toBe('owner');
    expect(sum.phone).toBe('+919800000009');
    expect(sum.preview_text).toMatch(/Glamour Studio today: ₹.* sales, 5 bills/);
    expect(sum.preview_text).toContain('Tomorrow: 1 booking(s).');
    const again = await run(T('2027-01-10', '20:50'));
    expect(again.entitlement_low_balance ?? 0).toBe(0);
    expect(again.owner_daily_summary ?? 0).toBe(0);
  });
  it('appointment reminder inside the reminder window, once', async () => {
    expect((await run(T('2027-01-11', '08:00'))).booking_reminder ?? 0).toBe(0);
    expect((await run(T('2027-01-11', '09:30'))).booking_reminder).toBe(1);
    expect((await run(T('2027-01-11', '10:00'))).booking_reminder ?? 0).toBe(0);
    expect((await msgs('booking_reminder', neha.id))[0].preview_text).toContain('Facial at 12:00 today');
  });
  it('festival kit drafted ahead of the festival', async () => {
    await run(T('2027-01-12', '10:00'));
    const c = await withTx(owner, (ctx) => q(ctx, `SELECT * FROM campaigns WHERE business_id = $1 AND name = 'Makar Sankranti wishes'`, [A()]));
    expect(c[0].status).toBe('draft');
  });
  it('birthday wish on the day, once a year', async () => {
    const r = await run(T('2027-01-25', '10:00'));
    expect(r.birthday_wish).toBe(1);
    expect((await run(T('2027-01-25', '12:00'))).birthday_wish ?? 0).toBe(0);
  });
  it('monthly report drafted on the 1st, agency sends it', async () => {
    const r = await run(T('2027-02-01', '09:30'));
    expect(r.monthly_report).toBe(1);
    const reps = await withTx(owner, (ctx) => listReports(ctx, A()));
    expect(reps.map((x: any) => x.period)).toContain('2027-01');
    const rep = await withTx(owner, (ctx) => getReport(ctx, A(), '2027-01'));
    expect(rep.data.highlights[0]).toMatch(/^Sales ₹/);
    expect(rep.data.insights.bills).toBe(5);
    const sent = await at(agency, T('2027-02-01', '12:00'), (ctx) => sendReport(ctx, A(), '2027-01', 'Great month!'));
    expect(sent.message.queued).toBe(true);
    await expect(withTx(agency, (ctx) => sendReport(ctx, A(), '2027-01'))).rejects.toThrow(/already sent/);
  });
  it('revisit reminder after the service interval; return visit is attributed', async () => {
    const r = await run(T('2027-02-10', '10:00'));
    expect(r.revisit_reminder).toBe(2); // Neha and Raj (haircut 30 days)
    expect((await msgs('revisit_reminder', neha.id))[0].preview_text).toMatch(/31 days since your Haircut/);
    const claimed = await at(SYSTEM, T('2027-02-10', '10:05'), (ctx) => claimDueMessages(ctx, { business_id: A() }));
    expect(claimed.some((m: any) => m.type === 'revisit_reminder')).toBe(true);
    expect(claimed[0].whatsapp_mode).toBe('own'); // premium plan → own number
    for (const m of claimed) await at(SYSTEM, T('2027-02-10', '10:06'), (ctx) => updateMessageStatus(ctx, m.id, 'delivered'));
    await at(rec, T('2027-02-14', '16:00'), (ctx) => createOrder(ctx, A(), { customer_id: neha.id, lines: [{ item_id: d.spa.id, variant_id: d.spa.variants[0].id }], payments: [{ mode: 'upi', amount_paise: 100000 }] }));
    const g = await at(owner, T('2027-02-28', '20:00'), (ctx) => growthMetrics(ctx, A(), { from: '2027-02-01', to: '2027-02-28' }));
    expect(g.returned_after_reminders.customers).toBe(1);
    expect(g.returned_after_reminders.by_type.revisit_reminder.revenue_paise).toBe(100000);
    expect(g.messages_sent_total).toBeGreaterThan(0);
  });
  it('unused package sessions nudge and expiry warning', async () => {
    const r = await run(T('2027-02-26', '10:00'));
    expect(r.entitlement_unused_sessions).toBe(1);
    expect((await msgs('entitlement_unused_sessions', raj.id))[0].preview_text).toContain('5 Haircut');
    const r2 = await run(T('2027-06-26', '10:00')); // package valid 180 days → expires ~2027-07-09
    expect(r2.entitlement_expiry).toBe(1);
    const r3 = await run(T('2027-07-08', '10:00'));
    expect(r3.entitlement_expiry).toBe(1); // 3-day warning
    const r4 = await run(T('2027-07-12', '10:00'));
    expect(r4.entitlements_expired).toBeGreaterThanOrEqual(1);
  });
  it('stale lead alerts the owner; paused business does nothing', async () => {
    await at(rec, T('2027-03-01', '10:00'), (ctx) => createLead(ctx, A(), { name: 'Ask Price', phone: '9811000099', source: 'whatsapp' }));
    expect((await run(T('2027-03-01', '15:00'))).lead_stale).toBe(1);
    await withTx(agency, (ctx) => updateBusiness(ctx, A(), { status: 'paused' }));
    expect(await run(T('2027-03-01', '16:00'))).toEqual({ skipped_paused: 1 });
    await withTx(agency, (ctx) => updateBusiness(ctx, A(), { status: 'active' }));
  });
});

describe('dashboards', () => {
  it('today vs usual weekday, insights, customers, feedback', async () => {
    const t = await at(owner, T('2027-01-10', '21:00'), (ctx) => todayMetrics(ctx, A(), '2027-01-10'));
    expect(t.bills).toBe(5);
    expect(t.cards_sold).toBe(2);
    expect(t.by_staff.map((s: any) => s.name).sort()).toEqual(['Ravi', 'Sana']);
    expect(t.closing.counted_cash_paise).toBe(500000);
    await expect(withTx(rec, (ctx) => todayMetrics(ctx, A()))).rejects.toThrow(/dashboard.read/);
    const i = await withTx(owner, (ctx) => insights(ctx, A(), { from: '2027-01-01', to: '2027-01-31' }));
    expect(i.collected_paise).toBe(50000 + 120000 + 500000);
    expect(i.prepaid_used_paise).toBeGreaterThan(0);
    expect(i.service_revenue_paise).toBeGreaterThan(0);
    const c = await withTx(owner, (ctx) => customerMetrics(ctx, A()));
    expect(c.total).toBe(4);
    const f = await withTx(owner, (ctx) => feedbackMetrics(ctx, A()));
    expect(f.responses).toBe(0);
  });
  it('reputation trend in growth', async () => {
    await withTx(owner, (ctx) => addReputationSnapshot(ctx, A(), { date: '2027-01-31', rating: 4.3, review_count: 120 }));
    await withTx(owner, (ctx) => addReputationSnapshot(ctx, A(), { date: '2027-02-28', rating: 4.5, review_count: 150 }));
    const g = await withTx(owner, (ctx) => growthMetrics(ctx, A(), { from: '2027-02-01', to: '2027-02-28' }));
    expect(g.reputation).toMatchObject({ rating: 4.5, reviews: 150, new_reviews: 30 });
  });
});

describe('campaigns', () => {
  it('segments', async () => {
    const now = T('2027-04-20', '10:00');
    const inactive = await at(owner, now, (ctx) => segmentCustomers(ctx, A(), { key: 'inactive', params: { days: 90 } }));
    expect(inactive.map((c) => c.name).sort()).toEqual(['Old Timer', 'Pia', 'Raj']);
    const p = await at(owner, now, (ctx) => previewSegment(ctx, A(), { key: 'inactive', params: { days: 90 } }));
    expect(p).toMatchObject({ total: 3, reachable: 2, not_opted_in: 1 });
    const top = await at(owner, now, (ctx) => segmentCustomers(ctx, A(), { key: 'top_spenders', params: { limit: 1 } }));
    expect(top[0].name).toBe('Pia');
  });
  it('agency-created campaign needs owner approval, then sends to opted-in only, respecting quiet hours', async () => {
    const late = T('2027-04-20', '22:30');
    const c = await at(agency, late, (ctx) => createCampaign(ctx, A(), { name: 'We miss you', segment: { key: 'inactive', params: { days: 90 } }, template_key: 'win_back', data: { message: '20% off this week.' } }));
    expect(c.audience.reachable).toBe(2);
    const s = await at(agency, late, (ctx) => submitCampaign(ctx, A(), c.id));
    expect(s.approval_required).toBe(true);
    const ap = (await withTx(owner, (ctx) => listApprovals(ctx, { business_id: A(), status: 'pending' }))).find((a: any) => a.type === 'campaign.send');
    expect(ap.summary).toContain('2 customers');
    await at(owner, late, (ctx) => decideApproval(ctx, ap.id, 'approve'));
    const got = await withTx(owner, (ctx) => getCampaign(ctx, A(), c.id));
    expect(got.status).toBe('sent');
    expect(got.stats).toMatchObject({ audience: 3, queued: 2, no_marketing_consent: 1 });
    const queued = await withTx(SYSTEM, (ctx) => q(ctx, 'SELECT * FROM message_requests WHERE campaign_id = $1', [c.id]));
    expect(new Date(queued[0].send_after).toISOString()).toBe(T('2027-04-21', '09:00').toISOString());
    expect(queued[0].preview_text).toContain('We miss you, ');
  });
  it('owner can send directly; receptionist cannot create', async () => {
    const c = await withTx(owner, (ctx) => createCampaign(ctx, A(), { name: 'Top clients', segment: { key: 'top_spenders', params: { limit: 2 } }, data: { message: 'Free head massage.' } }));
    const s = await withTx(owner, (ctx) => submitCampaign(ctx, A(), c.id));
    expect(s.status).toBe('sent');
    await expect(withTx(rec, (ctx) => createCampaign(ctx, A(), { name: 'x', segment: { key: 'all_opted_in' } }))).rejects.toThrow(/campaigns.write/);
  });
});

describe('webhooks', () => {
  it('due messages are pushed as signed webhooks with retries', async () => {
    const ep = await withTx(agency, (ctx) => createWebhookEndpoint(ctx, { agency_id: w.agency.id, url: 'https://wa.example.test/hook', events: ['message.*'] }));
    const when = T('2027-04-21', '09:05');
    const r = await run(when);
    expect(r.messages_pushed).toBeGreaterThanOrEqual(2);
    const calls: any[] = [];
    let fail = true;
    const fetcher = async (url: string, init: any) => { calls.push({ url, init }); return fail ? { ok: false, status: 500 } : { ok: true, status: 200 }; };
    const r1 = await deliverWebhooks({ now: when, fetcher });
    expect(r1.retrying).toBe(r.messages_pushed);
    fail = false;
    expect((await deliverWebhooks({ now: when, fetcher })).delivered).toBe(0); // backoff not elapsed
    const r2 = await deliverWebhooks({ now: new Date(when.getTime() + 3 * 60000), fetcher });
    expect(r2.delivered).toBe(r.messages_pushed);
    const last = calls[calls.length - 1];
    const body = JSON.parse(last.init.body);
    expect(body.type).toBe('message.due');
    expect(body.data.phone).toMatch(/^\+91/);
    const [t, v1] = last.init.headers['x-vs-signature'].split(',');
    expect(v1).toBe(`v1=${hmac(`${t.slice(2)}.${last.init.body}`, ep.secret)}`);
    expect(signWebhook('x', 's', 1)).toBe(`t=1,v1=${hmac('1.x', 's')}`);
  });
});
