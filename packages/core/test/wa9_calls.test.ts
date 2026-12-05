import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCustomer, one, q, setupDemoSalon, withTx, wa, type Actor } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z'); // Fri 11:30 IST, salon open
let clock = T0.getTime();
const tick = (min = 1) => new Date((clock += min * 60_000));
let w: Awaited<ReturnType<typeof makeWorld>>;
let rec: Actor;
const A = () => w.a.id;

async function chat(phone: string, input: string | { button?: string; text?: string; title?: string; referral?: any }) {
  const now = tick();
  const before = fakeWa.sentTo(phone).length;
  await sys((ctx) => wa.simulateInbound(ctx, A(), typeof input === 'string' ? { phone, text: input } : input.text ? { phone, text: input.text, referral: input.referral } : { phone, button_id: input.button, button_title: input.title ?? input.button, referral: input.referral }), now);
  await wa.runEngine({ now, periodic: false });
  return fakeWa.sentTo(phone).slice(before).map((s) => ({ body: (s.msg as any).body ?? `[${s.msg.kind}]`, titles: ((s.msg as any).buttons ?? []).map((b: any) => b.title) }));
}
const calls = () => withTx(rec, (ctx) => wa.listCalls(ctx, A()), { now: new Date(clock) });
const card = async (phone: string) => (await calls()).find((c: any) => c.phone === phone);

describe('To-call list for reception', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld();
    await sys((ctx) => setupDemoSalon(ctx, A()));
    await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    rec = await actorOf(w.recA.user_id);
    wa.setLLM(new wa.FakeLLM());
  });
  beforeEach(() => { clock += 10 * 60_000; });

  it('a customer taps "Call me back", picks a time with a tap, and lands on the list with that time', async () => {
    const p = '+919800000901';
    await chat(p, 'hi');
    let r = await chat(p, { button: 'act:call_me', title: 'Call me back' });
    expect(r[0].body).toBe('Sure! When should we call you?');
    expect(r[0].titles).toEqual(['Now', 'This evening', 'Tomorrow']);
    r = await chat(p, { button: 'opt:1', title: 'This evening' });
    expect(r[0].body).toMatch(/^Done! We'll call you this evening\./);
    expect(r[0].titles).toEqual(['Book now', 'Menu']);
    const c = await card(p);
    expect(c).toMatchObject({ reasons: ['asked_call'], priority: 1, due_now: false, tel: `tel:${p}` });
    expect(new Date(c.due_at).toISOString()).toBe('2026-12-04T12:30:00.000Z'); // 6 pm IST
    expect(c.last_message).toBe('This evening');
  });

  it('one card per person: new reasons add up, the most urgent priority and earliest time win', async () => {
    const p = '+919800000902';
    await chat(p, 'hi');
    await sys((ctx) => wa.requestCall(ctx, { business_id: A(), phone: p, reason: 'read_no_reply', due_at: new Date(clock + 3 * 3600_000) }), new Date(clock));
    await sys((ctx) => wa.requestCall(ctx, { business_id: A(), phone: p, reason: 'hot_lead', detail: '~₹25,000' }), new Date(clock));
    const all = (await calls()).filter((c: any) => c.phone === p);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ reasons: ['read_no_reply', 'hot_lead'], priority: 1, due_now: true, reason_labels: ['Read our messages, never replied', 'High-value enquiry'] });
    expect(all[0].detail).toContain('High-value enquiry: ~₹25,000');
  });

  it('ad enquiries not booked within 5 minutes go on the list at once (speed to lead)', async () => {
    const p = '+919800000903';
    await chat(p, { text: 'Hi, I saw your ad', referral: { source_type: 'ad', source_id: 'AD42', headline: 'Bridal glow' } });
    expect(await card(p)).toBeUndefined();
    const later = tick(6);
    await sys((ctx) => wa.callTriggers(ctx), later);
    expect(await card(p)).toMatchObject({ reasons: ['ad_lead'], priority: 1 });
  });

  it('no answer: a WhatsApp with tap replies goes out, the card comes back tomorrow, and closes after 3 tries', async () => {
    const p = '+919800000904';
    await sys((ctx) => createCustomer(ctx, A(), { name: 'Meera Shah', phone: p, force: true } as any));
    await chat(p, 'hi');
    const c = (await sys((ctx) => wa.requestCall(ctx, { business_id: A(), phone: p, reason: 'manual' }), new Date(clock)))!;
    const before = fakeWa.sentTo(p).length;
    await withTx(rec, (ctx) => wa.callOutcome(ctx, A(), c.id, { outcome: 'no_answer' }), { now: tick() });
    await wa.runEngine({ now: new Date(clock), periodic: false });
    const msg = fakeWa.sentTo(p).slice(before).pop()!.msg as any;
    expect(msg.body).toMatch(/^Hi Meera, we just tried calling you from Glamour Studio\. When is a good time\?/);
    expect(msg.buttons.map((b: any) => b.title)).toEqual(['Call me later', 'Book now', 'Not now']);
    let row = await sys((ctx) => one(ctx, 'SELECT * FROM wa.call_tasks WHERE id = $1', [c.id]));
    expect(row).toMatchObject({ status: 'open', attempts: 1, outcome: 'no_answer' });
    expect(new Date(row.due_at).getTime()).toBeGreaterThan(clock + 20 * 3600_000);
    await withTx(rec, (ctx) => wa.callOutcome(ctx, A(), c.id, { outcome: 'no_answer' }), { now: tick() });
    await withTx(rec, (ctx) => wa.callOutcome(ctx, A(), c.id, { outcome: 'no_answer' }), { now: tick() });
    row = await sys((ctx) => one(ctx, 'SELECT * FROM wa.call_tasks WHERE id = $1', [c.id]));
    expect(row).toMatchObject({ status: 'done', outcome: 'no_answer', attempts: 3, done_by: 'Priya Reception' });
  });

  it('"Not now" from the customer closes the card; not interested loses the lead with the reason', async () => {
    const p = '+919800000905';
    await chat(p, 'how much is bridal makeup');
    const c = (await sys((ctx) => wa.requestCall(ctx, { business_id: A(), phone: p, reason: 'manual' }), new Date(clock)))!;
    expect(c.lead_id).toBeTruthy();
    await withTx(rec, (ctx) => wa.callOutcome(ctx, A(), c.id, { outcome: 'not_interested', reason: 'Price too high' }), { now: tick() });
    const lead = await sys((ctx) => one(ctx, 'SELECT status, lost_reason FROM leads WHERE id = $1', [c.lead_id]));
    expect(lead).toMatchObject({ status: 'lost', lost_reason: 'Price too high' });
    const p2 = '+919800000906';
    await chat(p2, 'hi');
    await sys((ctx) => wa.requestCall(ctx, { business_id: A(), phone: p2, reason: 'manual' }), new Date(clock));
    const r = await chat(p2, { button: 'act:call_not_now', title: 'Not now' });
    expect(r[0].titles).toEqual(['Book now', 'Menu']);
    expect(await card(p2)).toBeUndefined();
  });

  it('a customer who books by themselves leaves the list (booked after message); callbacks move the card', async () => {
    const p = '+919800000907';
    await chat(p, 'hi');
    const c = (await sys((ctx) => wa.requestCall(ctx, { business_id: A(), phone: p, reason: 'abandoned_booking' }), new Date(clock)))!;
    await withTx(rec, (ctx) => wa.callOutcome(ctx, A(), c.id, { outcome: 'callback', callback_at: new Date(clock + 2 * 3600_000).toISOString() }), { now: tick() });
    expect(await card(p)).toMatchObject({ due_now: false, outcome: 'callback', attempts: 1 });
    // books in chat with taps
    for (const b of ['act:book', 'opt:0', 'opt:0', 'opt:1', 'opt:0', 'opt:0', 'opt:confirm']) await chat(p, { button: b });
    expect(await sys((ctx) => one(ctx, `SELECT count(*)::int AS n FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE c.phone = $1`, [p]))).toEqual({ n: 1 });
    expect(await card(p)).toBeUndefined();
    const done = await withTx(rec, (ctx) => wa.listCalls(ctx, A(), { status: 'done' }), { now: new Date(clock) });
    expect(done.find((x: any) => x.phone === p)).toMatchObject({ outcome: 'booked_self' });
    const st = await withTx(rec, (ctx) => wa.callStats(ctx, A()), { now: new Date(clock) });
    expect(st.booked).toBeGreaterThanOrEqual(1);
  });

  it('after hours the card is due at opening time; staff add a walk-in by hand; overdue cards reach the ops queue', async () => {
    const night = new Date('2026-12-04T17:00:00Z'); // 10:30 pm IST, closed
    clock = night.getTime();
    const c = await withTx(rec, (ctx) => wa.addCall(ctx, A(), { phone: '9800000908', name: 'Walk-in Ritu', note: 'asked keratin price' }), { now: night });
    expect(c.reasons).toEqual(['manual']);
    expect(new Date(c.due_at).getTime()).toBeGreaterThan(night.getTime()); // next opening
    await expect(withTx(rec, (ctx) => wa.addCall(ctx, A(), { phone: '12' }), { now: night })).rejects.toThrow(/valid phone/);
    const late = new Date(new Date(c.due_at).getTime() + 2 * 3600_000);
    clock = late.getTime();
    const ops = await sys((ctx) => wa.opsQueue(ctx, w.agency.id), late);
    expect(ops.find((i: any) => i.kind === 'calls_overdue' && i.business_id === A())?.summary).toMatch(/people waiting for a call for over an hour/);
  });

  it('unanswered chats and unhappy ratings add themselves', async () => {
    const p = '+919800000909';
    await chat(p, 'hi');
    await chat(p, { button: 'act:human', title: 'Talk to us' });
    const later = tick(30);
    await sys((ctx) => wa.alertUnanswered(ctx), later);
    expect((await card(p))?.reasons).toContain('no_reply');
    const conv = await sys((ctx) => one(ctx, `SELECT * FROM wa.conversations WHERE phone = $1 AND business_id = $2`, [p, A()]));
    await sys((ctx) => q(ctx, `UPDATE wa.conversations SET bot_paused_until = NULL, labels = '{}' WHERE id = $1`, [conv.id]));
    await chat(p, { button: 'act:rate_unhappy', title: 'Not happy' });
    const r = await chat(p, { button: 'act:review_reason:wait', title: 'Waiting time' });
    expect(r[0].body).toMatch(/sorry/i);
    const c = await card(p);
    expect(c.reasons).toEqual(['no_reply', 'unhappy']);
    expect(c.detail).toContain('Unhappy after the visit: Waiting time');
  });
});
