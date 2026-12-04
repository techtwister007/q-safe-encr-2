import { beforeAll, describe, expect, it } from 'vitest';
import { createCampaign, createCustomer, createCustomerBooking, createOrder, enqueueMessage, one, q, sendCampaign, setFlag, setupDemoSalon, withTx, wa, type Actor } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z');
let clock = T0.getTime();
const tick = (min = 1) => new Date((clock += min * 60_000));
let w: Awaited<ReturnType<typeof makeWorld>>;
let d: any;
let owner: Actor;
const A = () => w.a.id;
const flag = (key: string, value: unknown) => sys((ctx) => setFlag(ctx, { type: 'business', key: A() }, key, value));
const run = (now = new Date(clock)) => wa.runEngine({ now, periodic: false });

describe('campaigns, hold-outs, stylists, growth features', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld(); d = await sys((ctx) => setupDemoSalon(ctx, A())); await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    owner = await actorOf(w.ownerA.user_id); wa.setLLM(new wa.FakeLLM());
    await sys((ctx) => q(ctx, `UPDATE agencies SET settings = settings || '{"alert_phone":"+919811111111"}'`));
  });

  it('hold-out: deterministic per customer and quarter, ~10%, re-drawn each quarter; never for transactional', () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const q4 = ids.filter((id) => wa.inHoldout(id, '2026-Q4', 10)).length;
    expect(q4).toBeGreaterThan(150); expect(q4).toBeLessThan(250);
    expect(ids.filter((id) => wa.inHoldout(id, '2026-Q4', 10))).toEqual(ids.filter((id) => wa.inHoldout(id, '2026-Q4', 10)));
    const moved = ids.filter((id) => wa.inHoldout(id, '2026-Q4', 10) !== wa.inHoldout(id, '2027-Q1', 10)).length;
    expect(moved).toBeGreaterThan(100);
    expect(wa.typeInfo('booking_reminder').holdout).toBe(false);
    expect(wa.typeInfo('campaign').holdout).toBe(true);
  });

  it('campaign: A/B variants by customer, hold-out logged and skipped, estimate before sending, results by variant', async () => {
    const people = [];
    for (let i = 0; i < 40; i++) people.push(await sys((ctx) => createCustomer(ctx, A(), { name: `Cust ${i}`, phone: `98000${String(70000 + i)}`, consent: 'opted_in', force: true } as any)));
    const est = await withTx(owner, (ctx) => wa.campaignEstimate(ctx, A(), { key: 'all_opted_in' }));
    expect(est).toMatchObject({ reachable: 40, holdout: 4, will_send: 36, unit_cost_paise: 86, max_cost_paise: 36 * 86 });
    const c = await sys((ctx) => createCampaign(ctx, A(), { name: 'Winter glow', segment: { key: 'all_opted_in' }, data: { message: 'Winter glow facial', ab: [{ label: 'a', message: 'Winter glow facial for your skin' }, { label: 'b', message: 'Beat the winter dryness: glow facial' }] } } as any));
    await sys((ctx) => q(ctx, `UPDATE campaigns SET status = 'approved' WHERE id = $1`, [c.id]));
    await sys((ctx) => sendCampaign(ctx, A(), c.id, { skipPerm: true }), tick());
    await run(); await run(tick());
    const held = await sys((ctx) => q(ctx, `SELECT customer_id FROM wa.holdout_log WHERE campaign_id = $1`, [c.id]));
    const expectedHeld = people.filter((p) => wa.inHoldout(p.id, wa.quarterOf(new Date(clock)), 10)).length;
    expect(held).toHaveLength(expectedHeld);
    const sent = await sys((ctx) => q(ctx, `SELECT payload->>'ab' AS ab, body FROM wa.messages WHERE campaign_id = $1 AND status = 'sent'`, [c.id]));
    expect(sent.length).toBe(40 - expectedHeld);
    expect(new Set(sent.map((s: any) => s.ab))).toEqual(new Set(['a', 'b']));
    expect(sent.find((s: any) => s.ab === 'b')).toBeTruthy();
    const res = await withTx(owner, (ctx) => wa.campaignResults(ctx, A(), c.id));
    expect(res.variants.map((v: any) => v.variant).sort()).toEqual(['a', 'b']);
  });

  it('budget: 80% alert once, then the cap stops paid marketing', async () => {
    const spent = (await sys((ctx) => one(ctx, `SELECT coalesce(sum(cost_paise),0)::int AS p FROM wa.messages WHERE business_id = $1 AND category = 'marketing'`, [A()]))).p;
    await flag('whatsapp.budget_monthly_paise', spent + 50);
    await flag('whatsapp.holdout', false);
    for (const ph of ['9800079000', '9800079001']) {
      const c = await sys((ctx) => createCustomer(ctx, A(), { name: 'Budget B', phone: ph, consent: 'opted_in', force: true } as any));
      await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'campaign', data: { message: 'Hi' }, links: { book_url: 'u' } }), tick());
      await run();
    }
    const last = await sys((ctx) => one(ctx, `SELECT m.status, m.error_code FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.phone = '+919800079001' ORDER BY m.created_at DESC LIMIT 1`));
    expect(last).toMatchObject({ status: 'failed', error_code: 'budget_reached' });
    expect(await sys((ctx) => q(ctx, `SELECT 1 FROM message_requests WHERE dedupe_key LIKE 'budget80%'`))).toHaveLength(2);
    await flag('whatsapp.holdout', null);
    await flag('whatsapp.budget_monthly_paise', null);
  });

  it('opt-out alarm pauses a campaign and alerts the agency', async () => {
    const c = await sys((ctx) => one(ctx, `SELECT id FROM campaigns WHERE name = 'Winter glow'`));
    const outs = await sys((ctx) => q(ctx, `SELECT DISTINCT cv.customer_id FROM wa.messages m JOIN wa.conversations cv ON cv.id = m.conversation_id WHERE m.campaign_id = $1 AND m.status = 'sent' LIMIT 3`, [c.id]));
    for (const o of outs) await sys((ctx) => q(ctx, `INSERT INTO consent_events (business_id, customer_id, status, source, created_at) VALUES ($1,$2,'opted_out','whatsapp_stop',$3)`, [A(), o.customer_id, new Date(clock)]));
    await sys((ctx) => q(ctx, `UPDATE agencies SET settings = settings || '{"alert_phone":"+919811111111"}'`));
    const r = await sys((ctx) => wa.optOutAlarm(ctx), tick());
    expect(r.paused).toBe(1);
    expect(await sys((ctx) => q(ctx, `SELECT 1 FROM message_requests WHERE recipient = 'agency' AND preview_text LIKE '%Campaign paused%'`))).toHaveLength(1);
  });

  it('even distribution: "any stylist" goes to whoever has the fewest booked minutes that day; mode off ignores a chosen stylist', async () => {
    const date = '2026-12-08';
    const cust = await sys((ctx) => createCustomer(ctx, A(), { name: 'Even E', phone: '9800079101', force: true } as any));
    const cust2 = await sys((ctx) => createCustomer(ctx, A(), { name: 'Even F', phone: '9800079102', force: true } as any));
    const cust3 = await sys((ctx) => createCustomer(ctx, A(), { name: 'Even G', phone: '9800079103', force: true } as any));
    const slots = await sys((ctx) => wa.findSlots(ctx, A(), { item_id: d.facial.id, date }), new Date(clock));
    // Ravi gets a long booking at 10:00; the next "any" booking at 12:00 goes to someone else
    await sys((ctx) => createCustomerBooking(ctx, A(), cust.id, { item_id: d.facial.id, staff_id: d.ravi.id, start_at: slots.slots[0].start_at } as any), new Date(clock));
    const noon = slots.slots.find((s: any) => s.time === '12:00')!;
    const b2 = await sys((ctx) => createCustomerBooking(ctx, A(), cust2.id, { item_id: d.facial.id, start_at: noon.start_at }), new Date(clock));
    const staff2 = await sys((ctx) => one(ctx, 'SELECT staff_id FROM booking_lines WHERE booking_id = $1', [b2.id]));
    expect(staff2.staff_id).not.toBe(d.ravi.id);
    await flag('stylists.mode', 'off');
    const b3 = await sys((ctx) => createCustomerBooking(ctx, A(), cust3.id, { item_id: d.beard.id, staff_id: d.ravi.id, start_at: noon.start_at }), new Date(clock));
    const staff3 = await sys((ctx) => one(ctx, 'SELECT staff_id FROM booking_lines WHERE booking_id = $1', [b3.id]));
    expect([d.sana.id, d.meera.id]).toContain(staff3.staff_id);
    await flag('stylists.mode', null);
  });

  it('stylist links (promote) credit bookings to the stylist; leaderboard vs balanced load view', async () => {
    await expect(withTx(owner, (ctx) => wa.stylistLinks(ctx, A()))).rejects.toThrow(/promote/);
    await flag('stylists.mode', 'promote');
    await flag('stylists.link_bonus_paise', 5000);
    const links = await withTx(owner, (ctx) => wa.stylistLinks(ctx, A()));
    const sana = links.find((l: any) => l.name === 'Sana')!;
    expect(sana.whatsapp_url).toContain(encodeURIComponent(`(ref:${sana.ref})`));
    const phone = '+919800079201';
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone, text: `Hi Glamour Studio, I'd like to book with Sana (ref:${sana.ref})` }), tick());
    await run();
    const conv = await sys((ctx) => one(ctx, 'SELECT * FROM wa.conversations WHERE phone = $1', [phone]));
    expect(conv.source).toBe(`ref:${sana.ref}`);
    const slots = await sys((ctx) => wa.findSlots(ctx, A(), { item_id: d.facial.id, date: '2026-12-09', staff_id: d.sana.id }), new Date(clock));
    await sys((ctx) => wa.bookFromChat(ctx, conv, { item_id: d.facial.id, staff_id: d.sana.id, start_at: slots.slots[0].start_at, mode: 'auto', source: 'whatsapp' }), tick());
    const board = await withTx(owner, (ctx) => wa.stylistBoard(ctx, A()), { now: new Date(clock) });
    expect(board.mode).toBe('promote');
    expect(board.rows.find((r: any) => r.name === 'Sana')).toMatchObject({ new_clients: 1, link_bookings: 1, bonus_paise: 5000 });
    await flag('stylists.mode', null);
    const load = await withTx(owner, (ctx) => wa.stylistBoard(ctx, A()), { now: new Date(clock) });
    expect(load.mode).toBe('balanced');
    expect(load.rows[0]).not.toHaveProperty('new_clients');
  });

  it('approvals by WhatsApp: the owner taps Approve on a growth suggestion; the token is phone-bound and one-time', async () => {
    for (let i = 0; i < 6; i++) {
      const c = await sys((ctx) => createCustomer(ctx, A(), { name: `Due ${i}`, phone: `98000${80000 + i}`, consent: 'opted_in', force: true } as any));
      await sys((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.beard.id }], payments: [{ mode: 'cash', amount_paise: 15000 }] }), new Date(clock - 40 * 86400000));
    }
    const s = await sys((ctx) => wa.generateSuggestions(ctx, A()), tick());
    expect(s.map((x: any) => x.kind)).toContain('revisit_due');
    await sys((ctx) => wa.sendApprovalRequests(ctx), tick());
    await run();
    const ownerPhone = '+919800000009';
    const req = fakeWa.sentTo(ownerPhone).find((x) => ((x.msg as any).template?.name ?? '').includes('approval_request') || /Approval needed/.test((x.msg as any).body ?? ''))!;
    expect(req).toBeTruthy();
    const tokenMsg = await sys((ctx) => one(ctx, `SELECT payload->>'ref' AS ref, provider_message_id FROM wa.messages WHERE type = 'approval_request' AND payload->'template'->'data'->>'summary' LIKE '%next visit%'`));
    // someone else cannot use it
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: '+919800000444', button_id: `act:approve:${tokenMsg.ref}`, button_title: 'Approve' }), tick());
    await run();
    expect((fakeWa.lastTo('+919800000444')!.msg as any).body).toMatch(/not valid for this number/);
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: ownerPhone, button_id: 'Approve', button_title: 'Approve', reply_to: tokenMsg.provider_message_id }), tick());
    await run();
    const sugg = await sys((ctx) => one(ctx, `SELECT s.status, a.status AS approval FROM wa.suggestions s JOIN approvals a ON a.id = s.approval_id WHERE s.kind = 'revisit_due'`));
    expect(sugg).toMatchObject({ status: 'done', approval: 'executed' });
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: ownerPhone, button_id: `act:approve:${tokenMsg.ref}`, button_title: 'Approve' }), tick());
    await run();
    expect((fakeWa.lastTo(ownerPhone)!.msg as any).body).toMatch(/expired or was already answered/);
  });

  it('gift voucher: a paid voucher has no minimum; the recipient gets a code; "your look" needs consent', async () => {
    const g: any = await withTx(owner, (ctx) => wa.createGiftVoucher(ctx, A(), { buyer_phone: '9800079301', buyer_name: 'Neha', recipient_phone: '9800079302', recipient_name: 'Maa', amount_paise: 200000, message: 'Happy Mother\'s Day!', paid: true }), { now: tick() });
    expect(g.status).toBe('sent');
    const offer = await sys((ctx) => one(ctx, 'SELECT min_bill_paise, value, max_uses FROM offers WHERE code = $1', [g.code]));
    expect(offer).toMatchObject({ min_bill_paise: 0, value: 200000, max_uses: 1 });
    await run();
    expect(fakeWa.lastTo('+919800079302')!.msg.kind).toBe('template');
    const c = await sys((ctx) => one(ctx, `SELECT id FROM customers WHERE phone = '+919800079302'`));
    await expect(withTx(owner, (ctx) => wa.sendYourLook(ctx, A(), { customer_id: c.id, media_url: 'https://x/y.jpg', consent: false }))).rejects.toThrow(/consent/);
  });
});
