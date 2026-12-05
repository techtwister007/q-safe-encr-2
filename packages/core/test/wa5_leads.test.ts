import { beforeAll, describe, expect, it } from 'vitest';
import { createCustomer, createOrder, one, q, setupDemoSalon, withTx, wa, type Actor } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let w: Awaited<ReturnType<typeof makeWorld>>;
let d: any;
let owner: Actor;
const A = () => w.a.id;
const run = (now: Date) => wa.runEngine({ now, periodic: false });
const seq = async (now: Date) => { const r = await sys((ctx) => wa.runLeadSequences(ctx), now); await run(now); return r; };
const leadOf = (phone: string) => sys((ctx) => one(ctx, `SELECT * FROM leads WHERE business_id = $1 AND phone = $2`, [A(), phone]));

describe('leads: capture, sequences, scoring, pipeline, ROI', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld(); d = await sys((ctx) => setupDemoSalon(ctx, A())); await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    owner = await actorOf(w.ownerA.user_id); wa.setLLM(new wa.FakeLLM());
  });

  it('captures source from a click-to-WhatsApp ad (72-hour window) and from a QR ref code', async () => {
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: '+919800000601', text: 'Hi', referral: { source_type: 'ad', source_id: 'AD123', headline: 'Diwali glow' } }), at(0));
    await run(at(0));
    const l = await leadOf('+919800000601');
    expect(l.source_detail).toMatchObject({ ad_id: 'AD123' });
    const c = await sys((ctx) => one(ctx, `SELECT window_expires_at, window_kind FROM wa.conversations WHERE phone = '+919800000601'`));
    expect(new Date(c.window_expires_at).getTime()).toBe(at(0).getTime() + 72 * 3600_000);
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: '+919800000602', text: 'Hi Glamour Studio (ref:glam-counter)' }), at(1));
    await run(at(1));
    expect((await leadOf('+919800000602')).source_detail).toMatchObject({ ref: 'glam-counter' });
  });

  it('sequence: +1h free, +22h free with slot buttons, +2d template, +7d offer (needs consent), +14d check-in with taps, +30d lost', async () => {
    const p = '+919800000602';
    let r = await seq(at(30)); // too early
    expect(r).toEqual({});
    r = await seq(at(62));
    expect(r.sent_free).toBeGreaterThanOrEqual(1);
    expect((fakeWa.lastTo(p)!.msg as any).body).toMatch(/would you like to book your visit\? Tap below, or we can call you\./);
    expect((fakeWa.lastTo(p)!.msg as any).buttons.map((b: any) => b.title)).toEqual(['Book now', 'Call me back']);
    expect((await leadOf(p)).status).toBe('contacted');
    await seq(at(22 * 60 + 2));
    expect((fakeWa.lastTo(p)!.msg as any).body).toMatch(/we still have free times/);
    await seq(at(2 * 1440 + 2));
    expect(fakeWa.lastTo(p)!.msg.kind).toBe('template'); // window closed: utility template
    await seq(at(7 * 1440 + 2));
    const m = await sys((ctx) => one(ctx, `SELECT m.status, m.error_code FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.phone = $1 AND m.type = 'lead_followup' ORDER BY m.created_at DESC LIMIT 1`, [p]));
    expect(m).toMatchObject({ status: 'failed', error_code: 'no_marketing_consent' }); // marketing step needs opt-in
    await seq(at(14 * 1440 + 2));
    const ci = fakeWa.lastTo(p)!.msg as any;
    expect(ci.kind).toBe('template'); // the check-in, window closed: utility template with three tap replies
    expect(ci.template.name).toMatch(/lead_check_in/);
    await seq(at(30 * 1440 + 2));
    expect(await leadOf(p)).toMatchObject({ status: 'lost', lost_reason: 'no response' });
  });

  it('a reply pauses the sequence; it carries on after 20 quiet hours; a bill moves the lead to visited', async () => {
    const p = '+919800000603';
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: p, text: 'hello' }), at(100));
    await run(at(100));
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: p, text: 'what are your prices' }), at(110));
    await run(at(110));
    await seq(at(170));
    const runOf = () => sys((ctx) => one(ctx, `SELECT r.status, r.step, r.next_at, r.paused_count FROM wa.lead_runs r JOIN leads l ON l.id = r.lead_id WHERE l.phone = $1`, [p]));
    let runRow = await runOf();
    expect(runRow).toMatchObject({ status: 'active', step: 0, paused_count: 1 }); // "what are your prices" must not end the follow-up
    expect(new Date(runRow.next_at).getTime()).toBe(at(110 + 20 * 60).getTime());
    const before = fakeWa.sentTo(p).length;
    await seq(at(110 + 20 * 60 + 1)); // quiet for 20 hours, no booking: the follow-up carries on
    expect(fakeWa.sentTo(p).length).toBe(before + 1);
    runRow = await runOf();
    expect(runRow).toMatchObject({ status: 'active', step: 1 });
    expect(new Date(runRow.next_at).getTime()).toBeGreaterThan(at(110 + 20 * 60 + 1).getTime() + 20 * 3600_000); // spacing kept
    // walks in and pays: the counter creates the customer with the same number
    const cid = (await sys((ctx) => createCustomer(ctx, A(), { name: 'Walk-in lead', phone: p, force: true } as any))).id;
    await sys((ctx) => createOrder(ctx, A(), { customer_id: cid, lines: [{ item_id: d.facial.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }), at(200));
    expect(await leadOf(p)).toMatchObject({ status: 'visited', revenue_paise: 150000 });
  });

  it('scores leads; high value alerts the owner at once and again after the 2-hour SLA', async () => {
    const l = await leadOf('+919800000601');
    await withTx(owner, (ctx) => (wa as any).bulkUpdateLeads(ctx, A(), [l.id], { status: 'qualified' }));
    await sys((ctx) => q(ctx, `UPDATE leads SET estimated_value_paise = 1500000, status = 'new' WHERE id = $1`, [l.id]));
    const s = await sys((ctx) => wa.scoreLead(ctx, l.id), at(300));
    expect(s).toMatchObject({ high_value: true });
    expect(s!.score).toBeGreaterThanOrEqual(55);
    expect(await sys((ctx) => q(ctx, `SELECT 1 FROM message_requests WHERE dedupe_key = $1`, [`hotlead:${l.id}`]))).toHaveLength(1);
    expect((await sys((ctx) => wa.leadSlaAlerts(ctx), at(300 + 121))).alerted).toBe(1);
  });

  it('pipeline by stage/source/ageing and source ROI with ad spend', async () => {
    const p = await withTx(owner, (ctx) => wa.pipeline(ctx, A()), { now: at(400) });
    expect(p.stages.map((s: any) => s.stage).sort()).toEqual(expect.arrayContaining(['lost', 'visited']));
    expect(p.sources.map((s: any) => s.source)).toEqual(expect.arrayContaining(['ad:AD123', 'ref:glam-counter', 'whatsapp']));
    await withTx(owner, (ctx) => wa.setAdSpend(ctx, A(), { month: '2026-12', source: 'ad:AD123', spend_paise: 50000 }));
    const roi = await withTx(owner, (ctx) => wa.sourceRoi(ctx, A(), '2026-12'));
    const ad = roi.find((r: any) => r.source === 'ad:AD123')!;
    expect(ad).toMatchObject({ leads: 1, spend_paise: 50000, cost_per_lead_paise: 50000 });
    const direct = roi.find((r: any) => r.source === 'whatsapp')!;
    expect(direct).toMatchObject({ visited: 1, revenue_paise: 150000 });
  });
});
