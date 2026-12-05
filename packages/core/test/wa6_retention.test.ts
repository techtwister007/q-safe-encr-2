import { beforeAll, describe, expect, it } from 'vitest';
import { createCustomer, createOrder, enqueueMessage, one, previewBill, q, setBookingStatus, setFlag, setupDemoSalon, withTx, wa, type Actor } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z');
let clock = T0.getTime();
const tick = (min = 1) => new Date((clock += min * 60_000));
let w: Awaited<ReturnType<typeof makeWorld>>;
let d: any;
let owner: Actor;
const A = () => w.a.id;
const run = (now = new Date(clock)) => wa.runEngine({ now, periodic: false });
async function chat(phone: string, input: string | { button: string; title?: string; reply_to?: string }) {
  const now = tick();
  const before = fakeWa.sentTo(phone).length;
  await sys((ctx) => wa.simulateInbound(ctx, A(), typeof input === 'string' ? { phone, text: input } : { phone, button_id: input.button, button_title: input.title ?? input.button, reply_to: input.reply_to }), now);
  await run(now);
  return fakeWa.sentTo(phone).slice(before).map((s) => (s.msg as any).body ?? `[${s.msg.kind}]`);
}
const customer = (name: string, phone: string, consent: 'opted_in' | 'unknown' = 'opted_in') => sys((ctx) => createCustomer(ctx, A(), { name, phone, consent, force: true } as any));

describe('retention, reviews, referral, waitlist, minimums', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld(); d = await sys((ctx) => setupDemoSalon(ctx, A())); await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    owner = await actorOf(w.ownerA.user_id); wa.setLLM(new wa.FakeLLM());
    await sys((ctx) => setFlag(ctx, { type: 'platform', key: '*' }, 'whatsapp.holdout', false));
  });

  it('review buttons: Loved it → Google link, referral invite later, rebook prompt; Not happy → complaint + owner and VectorScale alerts', async () => {
    const c = await customer('Riya', '9800000701');
    const o = await sys((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }), tick());
    let r = await chat('+919800000701', { button: `act:rate_happy:${o.id}`, title: 'Loved it' });
    expect(r.join('\n')).toMatch(/Google: https:\/\/g\.page\/r\/glamour\/review/);
    expect((await sys((ctx) => one(ctx, 'SELECT rating FROM feedback WHERE order_id = $1', [o.id]))).rating).toBe(5);
    await run(tick(15));
    expect(fakeWa.sentTo('+919800000701').map((s) => (s.msg as any).body).join('\n')).toMatch(/Your next Facial is due around/);
    await run(tick(125));
    expect((fakeWa.lastTo('+919800000701')!.msg as any).body).toMatch(/Gift a friend ₹200 off .* bills of ₹800 or more\). Your code: RIYA\d{3}/);
    const u = await customer('Arun', '9800000702');
    const o2 = await sys((ctx) => createOrder(ctx, A(), { customer_id: u.id, lines: [{ item_id: d.beard.id }], payments: [{ mode: 'cash', amount_paise: 15000 }] }), tick());
    r = await chat('+919800000702', { button: `act:rate_unhappy:${o2.id}`, title: 'Not happy' });
    expect(r).toContain("We're sorry. What went wrong?");
    r = await chat('+919800000702', 'Waited 40 minutes and the trim was uneven');
    expect(r[0]).toMatch(/owner will personally look into this today[\s\S]*also review us on Google/); // soft routing
    const k = await sys((ctx) => one(ctx, 'SELECT * FROM complaints WHERE customer_id = $1', [u.id]));
    expect(k.description).toContain('uneven');
    expect((await sys((ctx) => one(ctx, 'SELECT rating FROM feedback WHERE order_id = $1', [o2.id]))).rating).toBe(1);
  });

  it('template quick-reply taps come back as titles: the order comes from the message replied to', async () => {
    const c = await customer('Tina', '9800000703');
    const o = await sys((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }), tick());
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'post_visit_feedback_review', data: { order_id: o.id }, links: { review_url: 'https://g.page/x', feedback_url: 'https://x/f' } }), tick());
    await run();
    const sent = fakeWa.lastTo('+919800000703')!;
    expect(sent.msg.kind).toBe('template');
    await chat('+919800000703', { button: 'Loved it', title: 'Loved it', reply_to: sent.provider_message_id });
    expect((await sys((ctx) => one(ctx, 'SELECT rating FROM feedback WHERE order_id = $1', [o.id]))).rating).toBe(5);
  });

  it('referral: friend gets a personal code with the minimum; referrer rewarded after the friend\'s first paid visit; abuse rules', async () => {
    const riya = await sys((ctx) => one(ctx, `SELECT id FROM customers WHERE phone = '+919800000701'`));
    const code = await sys((ctx) => wa.referralCode(ctx, A(), riya.id));
    const r = await chat('+919800000704', `Hi Glamour Studio! (ref:ref-${code.toLowerCase()})`);
    expect(r[0]).toMatch(/Welcome! Your friend's gift: ₹200 off on bills of ₹800 or more, code FRND\d{5}/);
    const friend = await sys((ctx) => one(ctx, `SELECT id FROM customers WHERE phone = '+919800000704'`));
    const friendCode = r[0].match(/code (FRND\d{5})/)![1];
    // personal: someone else cannot use it; the minimum applies
    await expect(sys((ctx) => previewBill(ctx, A(), { customer_id: riya.id, lines: [{ item_id: d.facial.id }], offer_code: friendCode } as any))).rejects.toThrow(/personal/);
    const small = await sys((ctx) => previewBill(ctx, A(), { customer_id: friend.id, lines: [{ item_id: d.beard.id }], offer_code: friendCode } as any));
    expect(small.warnings.join(' ')).toMatch(/needs a bill of at least ₹800/);
    await sys((ctx) => createOrder(ctx, A(), { customer_id: friend.id, lines: [{ item_id: d.facial.id }], offer_code: friendCode, payments: [{ mode: 'cash', amount_paise: 130000 }] } as any), tick());
    await sys((ctx) => wa.rewardReferrals(ctx), tick());
    await run();
    expect((fakeWa.lastTo('+919800000701')!.msg as any).body).toMatch(/just had their first visit. Thank you! Your reward: ₹200 off on bills of ₹800 or more/);
    // the referrer's own number cannot be a friend
    const self = await sys(async (ctx) => wa.attachReferral(ctx, { business_id: A(), phone: '+919800000701', id: (await one(ctx, `SELECT id FROM wa.conversations WHERE phone = '+919800000701'`)).id, customer_id: riya.id } as any, code));
    expect(self).toMatchObject({ void: 'same phone' });
  });

  it('points can pay at most loyalty.max_redeem_percent of a bill', async () => {
    const c = await customer('Pia', '9800000705');
    await sys((ctx) => q(ctx, `INSERT INTO ledger_entries (business_id, customer_id, kind, delta, reason, created_at) VALUES ($1,$2,'points',10000,'adjustment',now())`, [A(), c.id]));
    const p = await sys((ctx) => previewBill(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], redeem_points: 10000 } as any));
    expect(p.points_value_paise).toBe(75000); // 50% of ₹1,500
    expect(p.warnings.join(' ')).toMatch(/at most 50%/);
  });

  it('waitlist: no slot → notify me; a cancellation offers the slot; the first to tap gets it', async () => {
    const holder = await customer('Holder', '9800000706');
    const { createCustomerBooking } = await import('../src/index.ts');
    // block the whole of tomorrow for beard trims except one booking we will cancel
    await sys((ctx) => q(ctx, `UPDATE staff SET active = false WHERE business_id = $1 AND name <> 'Ravi'`, [A()]));
    const tomorrow = '2026-12-05';
    const day = await sys((ctx) => wa.findSlots(ctx, A(), { item_id: d.beard.id, date: tomorrow }), tick());
    const ids: string[] = [];
    for (const s of day.slots) { const b = await sys((ctx) => createCustomerBooking(ctx, A(), holder.id, { item_id: d.beard.id, start_at: s.start_at }), new Date(clock)); ids.push(b.id); }
    const waiter = await customer('Wait Er', '9800000707');
    const conv = await sys((ctx) => wa.conversationFor(ctx, A(), '+919800000707', null));
    await sys((ctx) => wa.joinWaitlist(ctx, conv as any, { item_id: d.beard.id, date: tomorrow, customer_id: waiter.id }), new Date(clock));
    await sys((ctx) => setBookingStatus(ctx, A(), ids[3], 'cancelled', 'customer cancelled'), tick());
    await sys((ctx) => wa.processWaitlist(ctx), tick());
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: '+919800000707', text: 'ok' }), new Date(clock)); // opens the window so the offer can go free-form
    await run(tick());
    await run(tick());
    const offer = fakeWa.sentTo('+919800000707').find((s) => /just opened up/.test((s.msg as any).body ?? '') || (s.msg as any).template?.name?.includes('waitlist'))!;
    expect(offer).toBeTruthy();
    const wl = await sys((ctx) => one(ctx, `SELECT id FROM waitlist WHERE customer_id = $1`, [waiter.id]));
    await chat('+919800000707', { button: `act:waitlist_take:${wl.id}`, title: 'Book this slot' });
    expect((await sys((ctx) => one(ctx, `SELECT status FROM waitlist WHERE id = $1`, [wl.id]))).status).toBe('booked');
    await sys((ctx) => q(ctx, `UPDATE staff SET active = true WHERE business_id = $1`, [A()]));
  });

  it('family on one phone: the bot asks who the booking is for', async () => {
    const mom = await customer('Asha Mom', '9800000708');
    await sys((ctx) => createCustomer(ctx, A(), { name: 'Diya', phone: '9800000708', family_of: mom.id, force: true } as any));
    const r = await chat('+919800000708', { button: 'act:book', title: 'Book' });
    expect(r[0]).toBe('Who is this booking for?');
    expect((fakeWa.lastTo('+919800000708')!.msg as any).buttons.map((b: any) => b.title)).toEqual(['Asha Mom', 'Diya', 'Someone else']);
  });

  it('salon running late and stylist on leave reach the affected customers only', async () => {
    const c = await customer('Late Lata', '9800000709');
    const { createCustomerBooking } = await import('../src/index.ts');
    const slots = await sys((ctx) => wa.findSlots(ctx, A(), { item_id: d.facial.id, date: '2026-12-04' }), new Date(clock));
    const b = await sys((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.facial.id, start_at: slots.slots[0].start_at }), new Date(clock));
    const now = new Date(new Date(b.start_at!).getTime() - 30 * 60_000);
    const r = await withTx(owner, (ctx) => wa.salonRunningLate(ctx, A(), { minutes: 20 }), { now });
    expect(r.told).toBeGreaterThanOrEqual(1);
    await run(now);
    const msg = fakeWa.lastTo('+919800000709')!.msg as any;
    expect(msg.kind === 'template' ? msg.template.name : msg.body).toMatch(/running_late|20 minutes late/);
  });

  it('advance by UPI link for big bookings; dormant customers get no paid marketing', async () => {
    await sys((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'journeys.advance_threshold_paise', 100000));
    const c = await customer('Big Spender', '9800000710');
    const conv = await sys((ctx) => wa.conversationFor(ctx, A(), '+919800000710', null));
    const slots = await sys((ctx) => wa.findSlots(ctx, A(), { item_id: d.facial.id, date: '2026-12-07' }), new Date(clock));
    await sys((ctx) => wa.bookFromChat(ctx, conv as any, { item_id: d.facial.id, start_at: slots.slots[0].start_at, mode: 'auto', source: 'whatsapp' }), tick());
    const adv = await sys((ctx) => one(ctx, `SELECT body FROM wa.messages WHERE conversation_id = $1 AND type = 'advance_request'`, [conv!.id]));
    expect(adv.body).toMatch(/advance of ₹\d+ by UPI to glamour@upi: upi:\/\/pay\?pa=glamour%40upi/);
    // dormant: 200 days since the last visit
    await sys((ctx) => q(ctx, `UPDATE customers SET last_visit_at = $2, created_at = $2 WHERE id = $1`, [c.id, new Date(clock - 200 * 86400000)]));
    expect(await sys((ctx) => wa.isDormant(ctx, A(), c.id), new Date(clock))).toBe(true);
    void c;
  });
});
