import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetDb, makeWorld, actorOf, sys } from './helpers.ts';
import {
  withTx, closePools, q, setupDemoSalon, createCustomer, searchCustomers, getCustomer, mergeCustomers, importCustomers, createOrder, previewBill, editOrder, cancelOrder,
  refundOrder, collectPayment, getOrder, setFlag, customerBalances, decideApproval, listApprovals, requestBooking, confirmBooking, createBooking, addAdvance, setBookingStatus,
  getBooking, calendar, suggestTimes, submitClosing, getClosing, createLead, listLeads, submitFeedback, updateComplaint, listComplaints, inbox, setConsent, customerLinks,
  localDate, addDays, zonedTime, getMenu, upsertItem, expireEntitlements, adjustBalance, linkFamily, upsertOffer, updateAgencySettings, getAgencySettings, publicActor, type Actor,
} from '../src/index.ts';

let w: Awaited<ReturnType<typeof makeWorld>>;
let d: Awaited<ReturnType<typeof setupDemoSalon>>;
let owner: Actor, rec: Actor;
const A = () => w.a.id;
const asOwner = <T>(fn: (ctx: any) => Promise<T>) => withTx(owner, fn);
const asRec = <T>(fn: (ctx: any) => Promise<T>) => withTx(rec, fn);
const messages = (type: string) => sys((ctx) => q(ctx, 'SELECT * FROM message_requests WHERE business_id = $1 AND type = $2 ORDER BY created_at', [A(), type]));

beforeAll(async () => {
  await resetDb();
  w = await makeWorld();
  owner = await actorOf(w.ownerA.user_id);
  rec = await actorOf(w.recA.user_id, A());
  d = await asOwner((ctx) => setupDemoSalon(ctx, A()));
});
afterAll(async () => { await closePools(); });

describe('catalogue & pricing setup', () => {
  it('menu is nested with variants and add-ons', async () => {
    const m = await asRec((ctx) => getMenu(ctx, A()));
    const hair = m.categories.find((c: any) => c.name === 'Hair');
    expect(hair.items.map((i: any) => i.name)).toEqual(['Haircut', 'Hair spa', 'Hair colour']);
    expect(hair.items.find((i: any) => i.name === 'Hair spa').addons[0].name).toBe('Head massage');
  });
  it('validates variant prices and receptionist cannot edit menu', async () => {
    await expect(asOwner((ctx) => upsertItem(ctx, A(), { name: 'X', price_paise: 100, variants: [{ name: 'Long' } as any] }))).rejects.toThrow(/Variant "Long" price missing/);
    await expect(asRec((ctx) => upsertItem(ctx, A(), { name: 'X', price_paise: 100 }))).rejects.toThrow(/catalogue.write/);
  });
});

describe('customers', () => {
  it('create, duplicate detection, family by shared phone, search by first/last digits and name', async () => {
    const neha = await asRec((ctx) => createCustomer(ctx, A(), { name: 'Neha Sharma', phone: '9876543210', birthday: '1995-12-06', consent: 'opted_in' }));
    await expect(asRec((ctx) => createCustomer(ctx, A(), { name: 'neha sharma', phone: '+91 98765 43210' }))).rejects.toThrow(/Looks like Neha Sharma/);
    const riya = await asRec((ctx) => createCustomer(ctx, A(), { name: 'Riya Sharma', phone: '9876543210' }));
    expect(riya.family_id).toBe(neha.family_id);
    expect((await asRec((ctx) => searchCustomers(ctx, A(), '3210'))).map((c: any) => c.name).sort()).toEqual(['Neha Sharma', 'Riya Sharma']);
    expect((await asRec((ctx) => searchCustomers(ctx, A(), '98765'))).length).toBe(2);
    expect((await asRec((ctx) => searchCustomers(ctx, A(), 'riya'))).map((c: any) => c.name)).toEqual(['Riya Sharma']);
    const r = await asRec((ctx) => searchCustomers(ctx, A(), '3210'));
    expect(r[0].badges.some((b: any) => b.key === 'birthday')).toBe(localDate(new Date()) >= '2026-11-30' && localDate(new Date()) <= '2026-12-06');
  });
  it('import CSV merges existing, skips duplicates, reports bad rows, brings balances', async () => {
    const csv = 'Name,Phone,Birthday,Prepaid Balance,Points\nNeha Sharma,9876543210,06/12/1995,,\nAman Gupta,9811111111,,1500,200\nAman Gupta,9811111111,,,\nBad Row,12345,,,\n,9822222222,,,\n';
    const res = await asOwner((ctx) => importCustomers(ctx, A(), { format: 'csv', content: csv }));
    expect(res).toMatchObject({ created: 1, updated: 1, skipped: 1 });
    expect(res.errors.length).toBe(2);
    const aman = (await asOwner((ctx) => searchCustomers(ctx, A(), '1111')))[0];
    const bal = await asOwner((ctx) => customerBalances(ctx, aman.id));
    expect(bal.prepaid_paise).toBe(150000);
    expect(bal.points).toBe(200);
  });
});

async function newCustomer(name: string, phone: string, consent: 'opted_in' | 'unknown' = 'opted_in') {
  return asRec((ctx) => createCustomer(ctx, A(), { name, phone, consent }));
}

describe('billing', () => {
  it('simple bill: variant price, commission, points, receipt and post-visit messages', async () => {
    const c = await newCustomer('Arjun', '9800000101');
    const o = await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.haircut.id, variant_id: d.haircut.variants[0].id, staff_id: d.ravi.id }], payments: [{ mode: 'upi', amount_paise: 30000 }] }));
    expect(o.total_paise).toBe(30000);
    expect(o.lines[0].commission_paise).toBe(3000);
    expect(o.due_paise).toBe(0);
    const bal = await asRec((ctx) => customerBalances(ctx, c.id));
    expect(bal.points).toBe(150);
    const cust = await asRec((ctx) => getCustomer(ctx, A(), c.id));
    expect(cust.visits_count).toBe(1);
    expect(cust.last_staff_id).toBe(d.ravi.id);
    const receipts = (await messages('bill_receipt')).filter((m) => m.customer_id === c.id);
    expect(receipts).toHaveLength(1);
    expect(receipts[0].preview_text).toContain('Glamour Studio');
    const pv = (await messages('post_visit_feedback_review')).find((m) => m.customer_id === c.id);
    expect(new Date(pv.send_after).getTime() - new Date(pv.created_at).getTime()).toBe(120 * 60000);
    expect(pv.links.review_url).toBe('https://g.page/r/glamour/review');
  });
  it('requires variant, validates from-price range, rejects fixed price override', async () => {
    await expect(asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.haircut.id }] }))).rejects.toThrow(/Choose an option for Haircut: Men, Women/);
    await expect(asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.colour.id, price_paise: 100000 }] }))).rejects.toThrow(/between/);
    const p = await asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.colour.id, price_paise: 250000 }] }));
    expect(p.total_paise).toBe(250000);
    await expect(asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.facial.id, price_paise: 1 }] }))).rejects.toThrow(/fixed price/);
  });
  it('GST exclusive and inclusive', async () => {
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'gst.enabled', true));
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'gst.tax_inclusive', false));
    let p = await asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.facial.id }] }));
    expect(p.tax_paise).toBe(27000);
    expect(p.total_paise).toBe(177000);
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'gst.tax_inclusive', true));
    p = await asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.facial.id }] }));
    expect(p.tax_paise).toBe(22881);
    expect(p.total_paise).toBe(150000);
    const o = await asRec((ctx) => createOrder(ctx, A(), { lines: [{ item_id: d.facial.id, staff_id: d.ravi.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }));
    expect(o.gst_invoice).toBe(true);
    expect(o.tax_breakup[0]).toMatchObject({ rate_bps: 1800, cgst_paise: 11440, sgst_paise: 11441 });
    expect(o.lines[0].commission_paise).toBe(Math.round((150000 - 22881) * 0.15)); // skin override 15%
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'gst.enabled', false));
  });
  it('membership: member %, member price, monthly free benefit once', async () => {
    const c = await newCustomer('Kavya', '9800000102');
    await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ product_id: d.membership.id }], payments: [{ mode: 'cash', amount_paise: 99900 }] }));
    const o = await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [
      { item_id: d.haircut.id, variant_id: d.haircut.variants[1].id, staff_id: d.sana.id },
      { item_id: d.facial.id, staff_id: d.ravi.id },
      { item_id: d.beard.id, staff_id: d.ravi.id },
      { item_id: d.beard.id, staff_id: d.ravi.id },
    ], payments: [{ mode: 'upi', amount_paise: 40000 + 120000 + 15000 }] }));
    expect(o.lines.map((l: any) => [l.net_paise, l.benefit_free])).toEqual([[40000, false], [120000, false], [0, true], [15000, false]]);
    expect(o.member_discount_paise).toBe(10000 + 30000);
    expect(o.lines[2].commission_paise).toBe(1500); // free benefit: commission on list price
  });
  it('package sessions cover service, sold card messages, cancel restores sessions', async () => {
    const c = await newCustomer('Dev', '9800000103');
    await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ product_id: d.pkg.id }], payments: [{ mode: 'upi', amount_paise: 120000 }] }));
    expect((await messages('entitlement_purchase')).some((m) => m.customer_id === c.id)).toBe(true);
    const o = await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.haircut.id, variant_id: d.haircut.variants[0].id, staff_id: d.ravi.id }], payments: [] }));
    expect(o.total_paise).toBe(0);
    expect(o.lines[0].package_value_paise).toBe(20000);
    expect(o.lines[0].commission_paise).toBe(2000);
    let bal = await asRec((ctx) => customerBalances(ctx, c.id));
    expect(bal.entitlements[0].sessions![0].left).toBe(5);
    expect(bal.points).toBe(0); // no points on buying cards or on package sessions
    await asRec((ctx) => cancelOrder(ctx, A(), o.id, 'wrong customer'));
    bal = await asRec((ctx) => customerBalances(ctx, c.id));
    expect(bal.entitlements[0].sessions![0].left).toBe(6);
    const alerts = (await messages('owner_alert')).filter((m) => m.preview_text.includes(`#${o.number}`));
    expect(alerts).toHaveLength(1);
  });
  it('prepaid: family sharing, pay from balance, cannot overspend', async () => {
    const mom = await newCustomer('Sunita', '9800000104');
    const son = await asRec((ctx) => createCustomer(ctx, A(), { name: 'Rahul', phone: '9800000104' }));
    await asRec((ctx) => createOrder(ctx, A(), { customer_id: mom.id, lines: [{ product_id: d.prepaid.id }], payments: [{ mode: 'cash', amount_paise: 500000 }] }));
    const o = await asRec((ctx) => createOrder(ctx, A(), { customer_id: son.id, lines: [{ item_id: d.spa.id, variant_id: d.spa.variants[1].id, staff_id: d.sana.id }], payments: [{ mode: 'prepaid', amount_paise: 120000 }] }));
    expect(o.paid_paise).toBe(120000);
    expect((await asRec((ctx) => customerBalances(ctx, mom.id))).prepaid_paise).toBe(480000);
    expect((await asRec((ctx) => customerBalances(ctx, son.id))).points).toBe(0); // no points on prepaid by default
    await expect(asRec((ctx) => createOrder(ctx, A(), { customer_id: son.id, lines: [{ item_id: d.bridalMakeup.id, variant_id: d.bridalMakeup.variants[2].id }], payments: [{ mode: 'prepaid', amount_paise: 3500000 }] }))).rejects.toThrow(/Prepaid balance is only/);
  });
  it('discount above limit → pending owner approval; reason required; owner approves', async () => {
    await expect(asRec((ctx) => createOrder(ctx, A(), { lines: [{ item_id: d.facial.id }], discount: { kind: 'percent', value: 10 }, payments: [{ mode: 'cash', amount_paise: 135000 }] }))).rejects.toThrow(/reason/);
    const o = await asRec((ctx) => createOrder(ctx, A(), { lines: [{ item_id: d.facial.id }], discount: { kind: 'percent', value: 30, reason: 'Owner friend' }, payments: [{ mode: 'cash', amount_paise: 105000 }] }));
    expect(o.approval_status).toBe('pending');
    expect(o.total_paise).toBe(105000);
    const aps = await asOwner((ctx) => listApprovals(ctx, { business_id: A(), status: 'pending' }));
    const ap = aps.find((a: any) => a.payload.order_id === o.id);
    expect(ap.can_decide).toBe(true);
    await asOwner((ctx) => decideApproval(ctx, ap.id, 'approve'));
    expect((await asOwner((ctx) => getOrder(ctx, A(), o.id))).approval_status).toBe('approved');
    const own = await asOwner((ctx) => createOrder(ctx, A(), { lines: [{ item_id: d.facial.id }], discount: { kind: 'percent', value: 50, reason: 'Complaint' }, payments: [{ mode: 'cash', amount_paise: 75000 }] }));
    expect(own.approval_status).toBe('none');
  });
  it('offer code and points redemption', async () => {
    const c = await newCustomer('Isha', '9800000105');
    const o1 = await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, offer_code: 'first20', lines: [{ item_id: d.facial.id }], payments: [{ mode: 'upi', amount_paise: 120000 }] }));
    expect(o1.offer_discount_paise).toBe(30000);
    const pts = (await asRec((ctx) => customerBalances(ctx, c.id))).points;
    expect(pts).toBe(600);
    const p = await asRec((ctx) => previewBill(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.beard.id }], redeem_points: 600 }));
    expect(p.points_redeemed).toBe(600);
    expect(p.total_paise).toBe(15000 - 6000);
    await expect(asRec((ctx) => previewBill(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.beard.id }], redeem_points: 50 }))).rejects.toThrow(/Minimum 100/);
  });
  it('offers need a minimum bill and never make a service free', async () => {
    await asOwner((ctx) => upsertOffer(ctx, A(), { code: 'FREE', name: 'Free anything', kind: 'percent', value: 100 }));
    await asOwner((ctx) => upsertOffer(ctx, A(), { code: 'BIG1000', name: '₹1000 off', kind: 'flat', value: 100000 }));
    // beard trim is ₹150: below the salon-wide ₹500 minimum, so no offer applies
    const small = await asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.beard.id }], offer_code: 'FREE' }));
    expect(small.offer_discount_paise).toBe(0);
    expect(small.total_paise).toBe(15000);
    expect(small.warnings.join(' ')).toMatch(/at least ₹500/);
    // facial ₹1500: a 100% or ₹1000 offer is capped at 50% of the bill
    const pct = await asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.facial.id }], offer_code: 'FREE' }));
    expect(pct.offer_discount_paise).toBe(75000);
    expect(pct.warnings.join(' ')).toMatch(/limited to 50%/);
    const flat = await asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.facial.id }], offer_code: 'BIG1000' }));
    expect(flat.offer_discount_paise).toBe(75000);
    // the owner can change both limits
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'offers.min_order_paise', 10000));
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'offers.max_percent_of_bill', 20));
    const after = await asRec((ctx) => previewBill(ctx, A(), { lines: [{ item_id: d.beard.id }], offer_code: 'FREE' }));
    expect(after.offer_discount_paise).toBe(3000);
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'offers.min_order_paise', 50000));
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'offers.max_percent_of_bill', 50));
  });
  it('edit with reason recomputes ledger and alerts owner; pending payment then collect; refunds need owner', async () => {
    const c = await newCustomer('Manav', '9800000106');
    const o = await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id, staff_id: d.ravi.id }], payments: [{ mode: 'cash', amount_paise: 100000 }] }));
    expect(o.due_paise).toBe(50000);
    await expect(asRec((ctx) => editOrder(ctx, A(), o.id, { customer_id: c.id, lines: [], reason: '' }))).rejects.toThrow(/reason/);
    const e = await asRec((ctx) => editOrder(ctx, A(), o.id, { customer_id: c.id, lines: [{ item_id: d.beard.id, staff_id: d.sana.id }], payments: [{ mode: 'cash', amount_paise: 15000 }], reason: 'wrong service' }));
    expect(e.revision).toBe(2);
    expect(e.total_paise).toBe(15000);
    expect((await asRec((ctx) => customerBalances(ctx, c.id))).points).toBe(75);
    const o2 = await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], payments: [{ mode: 'cash', amount_paise: 50000 }] }));
    const paid = await asRec((ctx) => collectPayment(ctx, A(), o2.id, [{ mode: 'upi', amount_paise: 100000 }]));
    expect(paid.due_paise).toBe(0);
    const r = await asRec((ctx) => refundOrder(ctx, A(), o2.id, { amount_paise: 20000, mode: 'cash', reason: 'unhappy' }));
    expect(r).toMatchObject({ approval_required: true });
    const r2 = await asOwner((ctx) => refundOrder(ctx, A(), o2.id, { amount_paise: 20000, mode: 'cash', reason: 'unhappy' }));
    expect(r2.payments.some((p: any) => p.kind === 'refund')).toBe(true);
  });
  it('stamps loyalty rule and opted-out customers get no messages', async () => {
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'loyalty.rule', { type: 'stamps', every: 2, reward_paise: 10000 }));
    const c = await newCustomer('Tara', '9800000107');
    await asRec((ctx) => setConsent(ctx, A(), c.id, 'opted_out', 'counter'));
    for (let i = 0; i < 2; i++) await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.beard.id }], payments: [{ mode: 'cash', amount_paise: 15000 }] }));
    expect((await asRec((ctx) => customerBalances(ctx, c.id))).stamps).toBe(2);
    const p = await asRec((ctx) => previewBill(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], redeem_stamps: true }));
    expect(p.stamp_reward_paise).toBe(10000);
    expect((await messages('bill_receipt')).filter((m) => m.customer_id === c.id)).toHaveLength(0);
    await asOwner((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'loyalty.rule', null));
  });
  it('entitlements expire and owner-only corrections need approval for reception', async () => {
    const c = await newCustomer('Old Card', '9800000108');
    await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ product_id: d.prepaid.id }], payments: [{ mode: 'cash', amount_paise: 500000 }] }));
    const r = await asRec((ctx) => adjustBalance(ctx, A(), { customer_id: c.id, kind: 'points', delta: 100, note: 'goodwill' }));
    expect(r).toMatchObject({ approval_required: true });
    const later = new Date(Date.now() + 400 * 86400000);
    await withTx(owner, (ctx) => expireEntitlements(ctx, A()), { now: later });
    expect((await asRec((ctx) => customerBalances(ctx, c.id))).prepaid_paise).toBe(0);
  });
});

describe('bookings', () => {
  const tomorrow = () => addDays(localDate(new Date()), 1);
  it('request → confirm → clash warning → advance → arrive → bill completes with advance', async () => {
    const req = await sys((ctx) => requestBooking(ctx, A(), { name: 'Pooja', phone: '9800000201', items: [{ item_id: d.bridalMakeup.id, variant_id: d.bridalMakeup.variants[1].id }], date: tomorrow(), time_of_day: 'morning', source: 'website', event_date: addDays(tomorrow(), 30), persons: [{ name: 'Pooja sister', items: [{ item_id: d.facial.id }] }] }));
    expect(req.status).toBe('requested');
    expect(req.lines).toHaveLength(2);
    const sugg = await asRec((ctx) => suggestTimes(ctx, A(), req.id));
    expect(sugg.length).toBeGreaterThan(0);
    const start = zonedTime(tomorrow(), '11:00').toISOString();
    const conf = await asRec((ctx) => confirmBooking(ctx, A(), req.id, { start_at: start, staff_id: d.meera.id }));
    expect(conf.status).toBe('confirmed');
    expect((await messages('booking_confirmation')).some((m) => m.data.booking_id === req.id)).toBe(true);
    const other = await newCustomer('Clash', '9800000202');
    const b2 = await asRec((ctx) => createBooking(ctx, A(), { customer_id: other.id, start_at: zonedTime(tomorrow(), '12:00').toISOString(), lines: [{ item_id: d.facial.id, staff_id: d.meera.id }] }));
    expect(b2.warnings[0]).toMatch(/Meera already booked/);
    await asRec((ctx) => addAdvance(ctx, A(), req.id, { amount_paise: 500000, mode: 'upi' }));
    await asRec((ctx) => setBookingStatus(ctx, A(), req.id, 'arrived'));
    const bk = await asRec((ctx) => getBooking(ctx, A(), req.id));
    const o = await asRec((ctx) => createOrder(ctx, A(), { booking_id: req.id, lines: bk.lines.map((l: any) => ({ item_id: l.item_id, variant_id: l.variant_id, staff_id: l.staff_id })), payments: [{ mode: 'upi', amount_paise: 2500000 + 150000 - 500000 }] }));
    expect(o.paid_paise).toBe(2650000);
    expect(o.payments.map((p: any) => p.kind).sort()).toEqual(['advance', 'payment']);
    expect((await asRec((ctx) => getBooking(ctx, A(), req.id))).status).toBe('completed');
    const cal = await asRec((ctx) => calendar(ctx, A(), tomorrow()));
    expect(cal.by_staff.find((s: any) => s.staff_name === 'Meera')!.items.length).toBeGreaterThan(0);
  });
  it('no-show increments count; cancel needs reason', async () => {
    const c = await newCustomer('Noshow', '9800000203');
    const b = await asRec((ctx) => createBooking(ctx, A(), { customer_id: c.id, start_at: zonedTime(tomorrow(), '15:00').toISOString(), lines: [{ item_id: d.beard.id }] }));
    await asRec((ctx) => setBookingStatus(ctx, A(), b.id, 'no_show'));
    expect((await asRec((ctx) => getCustomer(ctx, A(), c.id))).no_show_count).toBe(1);
    await expect(asRec((ctx) => setBookingStatus(ctx, A(), b.id, 'cancelled'))).rejects.toThrow(/reason/);
  });
});

describe('closing, leads, feedback, inbox', () => {
  it('closing compares counted cash to expected; difference needs a note', async () => {
    const today = localDate(new Date());
    const exp = await asRec((ctx) => getClosing(ctx, A(), today));
    expect(exp.expected.by_mode.cash).toBeGreaterThan(0);
    await expect(asRec((ctx) => submitClosing(ctx, A(), { counted_cash_paise: exp.expected.by_mode.cash - 20000 }))).rejects.toThrow(/note/);
    const c = await asRec((ctx) => submitClosing(ctx, A(), { counted_cash_paise: exp.expected.by_mode.cash - 20000, note: 'change given' }));
    expect(c.difference_paise).toBe(-20000);
    await expect(asRec((ctx) => submitClosing(ctx, A(), { counted_cash_paise: 0 }))).rejects.toThrow(/already closed/);
  });
  it('lead becomes visited (won, with revenue) when the number gets a bill', async () => {
    const l = await asRec((ctx) => createLead(ctx, A(), { name: 'Lead One', phone: '9800000301', source: 'instagram', interested_item_id: d.colour.id }));
    expect(l.status).toBe('new');
    const c = await newCustomer('Lead One', '9800000301');
    await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.beard.id }], payments: [{ mode: 'cash', amount_paise: 15000 }] }));
    const leads = await asRec((ctx) => listLeads(ctx, A()));
    expect(leads.find((x: any) => x.id === l.id)).toMatchObject({ status: 'visited', revenue_paise: 15000 });
  });
  it('low rating opens complaint and alerts owner; resolving notifies customer', async () => {
    const c = await newCustomer('Unhappy', '9800000302');
    const o = await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id, staff_id: d.sana.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }));
    const links = await sys((ctx) => customerLinks(ctx, A(), c.id, { order_id: o.id }));
    const token = links.feedback_url.split('/f/')[1];
    await sys((ctx) => submitFeedback(ctx, token, { rating: 2, comment: 'Facial left redness' }));
    await expect(sys((ctx) => submitFeedback(ctx, token, { rating: 5 }))).rejects.toThrow(/already/);
    const ks = await asOwner((ctx) => listComplaints(ctx, A(), { status: 'open' }));
    const k = ks.find((x: any) => x.customer_id === c.id);
    expect(k.staff_name).toBe('Sana');
    expect((await messages('owner_alert')).some((m) => m.preview_text.includes('Facial left redness'))).toBe(true);
    await expect(asOwner((ctx) => updateComplaint(ctx, A(), k.id, { status: 'resolved' }))).rejects.toThrow(/resolve/);
    await asOwner((ctx) => updateComplaint(ctx, A(), k.id, { status: 'resolved', resolution_note: 'Free soothing treatment booked' }));
    expect((await messages('complaint_update')).some((m) => m.customer_id === c.id)).toBe(true);
  });
  it('low rating also alerts the VectorScale team on the agency alert number', async () => {
    const am = await actorOf(w.agencyUser.id);
    await expect(withTx(am, (ctx) => updateAgencySettings(ctx, w.agency.id, { alert_phone: 'abc' }))).rejects.toThrow(/valid mobile/);
    await withTx(am, (ctx) => updateAgencySettings(ctx, w.agency.id, { alert_phone: '98000 77777' }));
    expect((await withTx(am, (ctx) => getAgencySettings(ctx, w.agency.id))).alert_phone).toMatch(/9800077777$/);
    await expect(withTx(owner, (ctx) => updateAgencySettings(ctx, w.agency.id, { alert_phone: '9800077778' }))).rejects.toThrow();
    const c = await newCustomer('Unhappy Two', '9800000303');
    const o = await asRec((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }));
    const token = (await sys((ctx) => customerLinks(ctx, A(), c.id, { order_id: o.id }))).feedback_url.split('/f/')[1];
    // the real feedback page runs as the public actor, which cannot read the agencies table
    await withTx(publicActor(A()), (ctx) => submitFeedback(ctx, token, { rating: 1, comment: 'Rude staff' }));
    const alerts = (await messages('owner_alert')).filter((m) => m.preview_text.includes('Rude staff'));
    expect(alerts.map((m) => m.recipient).sort()).toEqual(['agency', 'owner']);
    expect(alerts.find((m) => m.recipient === 'agency').phone).toMatch(/9800077777$/);
    expect(alerts.find((m) => m.recipient === 'agency').preview_text).toContain('Glamour Studio');
  });
  it('inbox gathers follow-ups', async () => {
    await sys((ctx) => requestBooking(ctx, A(), { name: 'Inbox Req', phone: '9800000401', items: [{ item_id: d.facial.id }], date: addDays(localDate(new Date()), 2), time_of_day: 'evening' }));
    const ib = await asRec((ctx) => inbox(ctx, A()));
    expect(ib.booking_requests.some((r: any) => r.name === 'Inbox Req')).toBe(true);
    expect(ib.count).toBeGreaterThan(0);
  });
  it('merge moves history', async () => {
    const x = await newCustomer('Dup A', '9800000501');
    const y = await asRec((ctx) => createCustomer(ctx, A(), { name: 'Dup A', phone: '9800000502' }));
    await asRec((ctx) => createOrder(ctx, A(), { customer_id: y.id, lines: [{ item_id: d.beard.id }], payments: [{ mode: 'cash', amount_paise: 15000 }] }));
    const m = await asOwner((ctx) => mergeCustomers(ctx, A(), x.id, y.id));
    expect(m.visits_count).toBe(1);
    await expect(asRec((ctx) => mergeCustomers(ctx, A(), x.id, y.id))).rejects.toThrow();
  });
});
