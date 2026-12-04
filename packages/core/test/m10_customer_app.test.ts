import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetDb, makeWorld, actorOf, sys } from './helpers.ts';
import {
  withTx, closePools, q, setupDemoSalon, createCustomer, createOrder, previewBill, createBooking, setFlag, upsertStaff, upsertOffer, upsertStoredValueProduct,
  zonedTime, addDays, customerActor, requestLoginOtp, verifyLoginOtp, customerFromSession, customerLogout, customerProfile, updateCustomerProfile,
  slotsForDay, availableDays, parseCart, cartToString, cartSpec, createCustomerBooking, cancelCustomerBooking, rescheduleCustomerBooking, listCustomerBookings, bookingIcs, quoteBooking,
  publicStaff, popularServices, saveMedia, validateLottie, listMessages, claimDueMessages, updateMessageStatus, rateLimit, palette, updateSiteDraft, publishSite, sitePalette,
  setSiteTemplate, publicSiteData, saveMedia as saveMediaFn, type Actor,
} from '../src/index.ts';

let w: Awaited<ReturnType<typeof makeWorld>>;
let d: Awaited<ReturnType<typeof setupDemoSalon>>;
let owner: Actor;
const A = () => w.a.id;
const asOwner = <T>(fn: (ctx: any) => Promise<T>, now?: Date) => withTx(owner, fn, { now });
const setF = (key: string, value: unknown) => sys((ctx) => setFlag(ctx, { type: 'business', key: A() }, key, value));
const asCust = <T>(fn: (ctx: any) => Promise<T>, now?: Date) => withTx(customerActor(A()), fn, { now });
// Monday 2026-12-07, 08:00 IST
const MON = '2026-12-07';
const NOW = zonedTime(MON, '08:00');
const at = (date: string, time: string) => zonedTime(date, time).toISOString();
const messages = (type: string) => sys((ctx) => q(ctx, 'SELECT * FROM message_requests WHERE business_id = $1 AND type = $2 ORDER BY created_at', [A(), type]));
let phoneN = 0;
const newPhone = () => `98${String(10000000 + ++phoneN * 7919).padStart(8, '0')}`;

async function customerWithSession(name = 'Test Customer') {
  const phone = newPhone();
  const r = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
  const v: any = await asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: (r as any).dev_code, name }), NOW);
  return { phone, id: v.customer_id as string, token: v.token as string };
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  await resetDb();
  w = await makeWorld();
  owner = await actorOf(w.ownerA.user_id);
  d = await asOwner((ctx) => setupDemoSalon(ctx, A()));
  await sys((ctx) => q(ctx, `UPDATE businesses SET profile = profile || $2::jsonb WHERE id = $1`, [A(), JSON.stringify({
    hours: { mon: { open: '10:00', close: '18:00' }, tue: 'closed', wed: { open: '10:00', close: '18:00' }, thu: { open: '10:00', close: '18:00' }, fri: { open: '10:00', close: '18:00' }, sat: { open: '10:00', close: '18:00' }, sun: { open: '10:00', close: '18:00' } },
    holidays: [{ date: '2026-12-09', name: 'Founders day' }],
  })]));
});
afterAll(async () => { await closePools(); });

describe('palette', () => {
  it('computes contrast and picks readable text', () => {
    expect(palette.contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(palette.onColor('#FFD400')).toBe('#1b1517');
    expect(palette.onColor('#C0525A')).toBe('#ffffff');
    const soft = palette.deriveTokens({ primary: '#D9777B', surface: '#FFFFFF', background: '#FDF2F2', text: '#2B2224', accent: '#C2185B' });
    expect(soft['on-primary']).toBe('#ffffff'); // large text on the soft rose
    expect(palette.contrast(soft['primary-deep'], '#ffffff')).toBeGreaterThanOrEqual(4.5); // small text on the deeper shade
  });
  it('default Blush palette passes AA', () => {
    const r = palette.checkPalette({ primary: '#C0525A', accent: '#C2185B', background: '#FDF2F2', surface: '#FFFFFF', text: '#2B2224', muted: '#766C6E' });
    expect(r.ok).toBe(true);
    const t = palette.deriveTokens({ primary: '#C0525A', surface: '#FFFFFF', background: '#FDF2F2', text: '#2B2224', accent: '#C2185B' });
    expect(palette.contrast(t['on-primary'], '#C0525A')).toBeGreaterThanOrEqual(4.5);
    expect(palette.contrast(t['primary-ink'], '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });
  it('flags unreadable text and auto-fix repairs it', () => {
    const bad = { primary: '#C0525A', background: '#FFFFFF', surface: '#FFFFFF', text: '#BBBBBB', muted: '#DDDDDD' };
    const c = palette.checkPalette(bad);
    expect(c.ok).toBe(false);
    expect(c.issues.map((i) => i.token)).toContain('muted');
    const fixed = palette.autoFixPalette(bad);
    expect(palette.checkPalette(fixed).ok).toBe(true);
    expect(fixed.primary).toBe(bad.primary);
  });
  it('a light yellow primary keeps its fill, dark button text and a readable ink colour', () => {
    const t = palette.deriveTokens({ primary: '#FFD400', surface: '#FFFFFF', background: '#FFFBEA', text: '#2B2224', accent: '#FFD400' });
    expect(t['on-primary']).toBe('#1b1517');
    expect(palette.contrast(t['primary-ink'], '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Lottie validation', () => {
  const lottie = (extra: any = {}) => ({ v: '5.7.0', fr: 30, ip: 0, op: 60, w: 200, h: 200, layers: [{ ty: 4, ks: { o: { a: 0, k: 100 } } }], ...extra });
  const buf = (o: any) => Buffer.from(JSON.stringify(o));
  it('accepts a plain animation', () => {
    expect(validateLottie(buf(lottie()))).toMatchObject({ width: 200, duration_s: 2 });
  });
  it('rejects bad files', () => {
    expect(() => validateLottie(Buffer.from('not json'))).toThrow(/valid JSON/);
    expect(() => validateLottie(buf({ hello: 1 }))).toThrow(/not a Lottie/);
    expect(() => validateLottie(buf(lottie({ layers: undefined })))).toThrow(/not a Lottie/);
    expect(() => validateLottie(Buffer.alloc(501 * 1024, 32))).toThrow(/under 500 KB/);
    expect(() => validateLottie(buf(lottie({ op: 0 })))).toThrow(/no frames/);
  });
  it('rejects expressions and outside images and fonts', () => {
    expect(() => validateLottie(buf(lottie({ layers: [{ ty: 4, ks: { o: { a: 0, k: 100, x: 'var $bm_rt = time * 100;' } } }] })))).toThrow(/expressions/);
    expect(() => validateLottie(buf(lottie({ assets: [{ id: 'i', w: 1, h: 1, u: 'https://evil.example/', p: 'a.png' }] })))).toThrow(/outside images/);
    expect(() => validateLottie(buf(lottie({ assets: [{ id: 'i', w: 1, h: 1, u: '', p: 'img.png' }] })))).toThrow(/outside images/);
    expect(() => validateLottie(buf(lottie({ fonts: { list: [{ fFamily: 'X', fPath: 'https://evil.example/f.woff' }] } })))).toThrow(/outside fonts/);
    expect(() => validateLottie(buf(lottie({ nm: '<script>alert(1)</script>' })))).toThrow(/script-like/);
  });
  it('accepts embedded images', () => {
    expect(validateLottie(buf(lottie({ assets: [{ id: 'i', w: 1, h: 1, u: '', p: 'data:image/png;base64,iVBORw0KGgo=', e: 1 }] })))).toBeTruthy();
  });
  it('upload stores a valid file and refuses a bad one', async () => {
    const ok = await asOwner((ctx) => saveMedia(ctx, A(), { filename: 'logo.json', mime: 'application/json', data: buf(lottie()) }));
    expect(ok.url).toMatch(/\.json$/);
    await expect(asOwner((ctx) => saveMedia(ctx, A(), { filename: 'bad.json', mime: 'application/json', data: buf(lottie({ ks: { x: 'bad' } })) }))).rejects.toThrow(/expressions/);
  });
  it('site splash must reference this salon\'s Lottie file', async () => {
    const lot = await asOwner((ctx) => saveMedia(ctx, A(), { filename: 'logo.json', mime: 'application/json', data: buf(lottie()) }));
    await asOwner((ctx) => setSiteTemplate(ctx, A(), 'salon-blush'));
    await asOwner((ctx) => updateSiteDraft(ctx, A(), { content: { splash: { lottie_media_id: lot.id } } }));
    const sd = await asOwner((ctx) => publishSite(ctx, A()).then(() => publicSiteData(ctx, A())));
    expect(sd.splash?.lottie_url).toBe(lot.url);
    await expect(asOwner((ctx) => updateSiteDraft(ctx, A(), { content: { splash: { lottie_media_id: '00000000-0000-4000-8000-000000000000' } } }))).rejects.toThrow(/not found/);
    const img = await asOwner((ctx) => saveMedia(ctx, A(), { filename: 'x.svg', mime: 'image/svg+xml', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') }));
    await expect(asOwner((ctx) => updateSiteDraft(ctx, A(), { content: { splash: { lottie_media_id: img.id } } }))).rejects.toThrow(/Lottie JSON/);
  });
});

describe('site palette on save and publish', () => {
  it('reports contrast problems and blocks publishing unreadable text', async () => {
    await asOwner((ctx) => updateSiteDraft(ctx, A(), { overrides: { theme: { colors: { text: '#CCCCCC', muted: '#DDDDDD' } } } }));
    const rep = await asOwner((ctx) => sitePalette(ctx, A()));
    expect(rep!.ok).toBe(false);
    expect(palette.checkPalette(rep!.fixed).ok).toBe(true);
    await expect(asOwner((ctx) => publishSite(ctx, A()))).rejects.toThrow(/hard to read/);
    await asOwner((ctx) => updateSiteDraft(ctx, A(), { overrides: { theme: { colors: { text: null, muted: null } } } }));
    expect((await asOwner((ctx) => sitePalette(ctx, A())))!.ok).toBe(true);
    await asOwner((ctx) => publishSite(ctx, A()));
  });
});

describe('customer login by WhatsApp code', () => {
  it('sends the code through the outbox as a transactional message, even at night', async () => {
    const phone = newPhone();
    const late = zonedTime(MON, '23:30');
    const r: any = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), late);
    expect(r.sent).toBe(true);
    expect(r.dev_code).toMatch(/^\d{6}$/);
    const m = (await messages('login_otp')).find((x) => x.phone === `+91${phone}`);
    expect(m.category).toBe('transactional');
    expect(m.data.code).toBe(r.dev_code);
    expect(new Date(m.send_after).getTime()).toBe(late.getTime());
  });
  it('production does not expose the code', async () => {
    process.env.NODE_ENV = 'production';
    try {
      const r: any = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone: newPhone() }), NOW);
      expect(r.dev_code).toBeUndefined();
    } finally { process.env.NODE_ENV = 'test'; }
  });
  it('new numbers must give a name; then they are created with consent and logged in', async () => {
    const phone = newPhone();
    const r: any = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
    const first: any = await asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: r.dev_code }), NOW);
    expect(first.needs_profile).toBe(true);
    const v: any = await asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: r.dev_code, name: 'Isha Kapoor', birthday: '1994-05-12', consent: true }), NOW);
    expect(v.is_new).toBe(true);
    const c = (await sys((ctx) => q(ctx, 'SELECT * FROM customers WHERE id = $1', [v.customer_id])))[0];
    expect(c).toMatchObject({ name: 'Isha Kapoor', whatsapp_consent: 'opted_in', source: 'website' });
    const me = await asCust((ctx) => customerFromSession(ctx, A(), v.token), NOW);
    expect(me?.id).toBe(v.customer_id);
    // the code is used up
    await expect(asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: r.dev_code }), NOW)).rejects.toThrow(/expired/);
  });
  it('an existing customer is found by phone and reused', async () => {
    const phone = newPhone();
    const existing = await asOwner((ctx) => createCustomer(ctx, A(), { name: 'Old Regular', phone }));
    const r: any = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
    const v: any = await asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: r.dev_code }), NOW);
    expect(v.customer_id).toBe(existing.id);
    expect(v.is_new).toBe(false);
  });
  it('wrong codes count attempts and lock the code after 5', async () => {
    const phone = newPhone();
    const r: any = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
    const wrong = r.dev_code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect(await asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: wrong, name: 'X' }), NOW)).toMatchObject({ failed: expect.stringMatching(/not right/) });
    expect(await asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: wrong, name: 'X' }), NOW)).toMatchObject({ failed: expect.stringMatching(/Too many wrong attempts/) });
    await expect(asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: r.dev_code, name: 'X' }), NOW)).rejects.toThrow(/Too many wrong attempts/);
  });
  it('the code expires after 5 minutes', async () => {
    const phone = newPhone();
    const r: any = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
    await expect(asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: r.dev_code, name: 'X' }), new Date(NOW.getTime() + 5 * 60_000 + 1000))).rejects.toThrow(/expired/);
    const ok: any = await asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: r.dev_code, name: 'X' }), new Date(NOW.getTime() + 4 * 60_000));
    expect(ok.token).toBeTruthy();
  });
  it('a new code replaces the old one; at most 3 per phone per 10 minutes', async () => {
    const phone = newPhone();
    const a: any = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
    const b: any = await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
    if (a.dev_code !== b.dev_code) expect(await asCust((ctx) => verifyLoginOtp(ctx, A(), { phone, code: a.dev_code, name: 'X' }), NOW)).toHaveProperty('failed');
    await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
    await expect(asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW)).rejects.toThrow(/Too many codes/);
  });
  it('rejects a bad number', async () => {
    await expect(asCust((ctx) => requestLoginOtp(ctx, A(), { phone: '12345' }), NOW)).rejects.toThrow(/valid mobile/);
  });
  it('sessions last 90 days, work only for their salon, and can be ended', async () => {
    const c = await customerWithSession();
    expect(await asCust((ctx) => customerFromSession(ctx, A(), c.token), new Date(NOW.getTime() + 89 * 86400000))).toBeTruthy();
    expect(await asCust((ctx) => customerFromSession(ctx, A(), c.token), new Date(NOW.getTime() + 91 * 86400000))).toBeNull();
    expect(await withTx(customerActor(w.b.id), (ctx) => customerFromSession(ctx, w.b.id, c.token), { now: NOW })).toBeNull();
    await asCust((ctx) => customerLogout(ctx, A(), c.token));
    expect(await asCust((ctx) => customerFromSession(ctx, A(), c.token), NOW)).toBeNull();
  });
  it('login codes are hidden from staff and removed once delivered', async () => {
    const phone = newPhone();
    await asCust((ctx) => requestLoginOtp(ctx, A(), { phone }), NOW);
    const asStaff = await asOwner((ctx) => listMessages(ctx, { business_id: A(), type: 'login_otp' }));
    expect(asStaff).toHaveLength(0);
    const wa = await sys((ctx) => listMessages(ctx, { business_id: A(), type: 'login_otp' }));
    expect(wa.length).toBeGreaterThan(0);
    const m = wa.find((x) => x.phone === `+91${phone}`)!;
    await sys((ctx) => updateMessageStatus(ctx, m.id, 'sent'));
    const after = (await messages('login_otp')).find((x) => x.id === m.id);
    expect(after.data).toEqual({});
  });
  it('profile: card, consent, birthday', async () => {
    const c = await customerWithSession('Profile Person');
    await asOwner((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ product_id: d.prepaid.id }], payments: [{ mode: 'upi', amount_paise: 500000 }] }));
    const p = await asCust((ctx) => customerProfile(ctx, A(), c.id), NOW);
    expect(p.card.prepaid_paise).toBe(600000);
    const u = await asCust((ctx) => updateCustomerProfile(ctx, A(), c.id, { birthday: '1990-02-03', whatsapp_consent: false, name: 'Profile P' }), NOW);
    expect(u.customer).toMatchObject({ name: 'Profile P', birthday: '1990-02-03', whatsapp_consent: 'opted_out' });
    await expect(asCust((ctx) => updateCustomerProfile(ctx, A(), c.id, { birthday: 'soon' }), NOW)).rejects.toThrow(/valid date/);
  });
});

describe('slots', () => {
  const day = (date: string, extra: any = {}, now = NOW) => asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.haircut.id, date, ...extra }), now);
  const times = (r: any) => r.slots.map((s: any) => s.time);

  it('follows the business hours, service length and slot step', async () => {
    const r = await day(MON);
    expect(r.state).toBe('open');
    expect(times(r)[0]).toBe('10:00');
    expect(times(r).at(-1)).toBe('17:30'); // 30 min service ends at 18:00
    expect(r.slots).toHaveLength(16);
    const colour = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.colour.id, date: MON }), NOW);
    expect(times(colour).at(-1)).toBe('16:30'); // 90 min
  });
  it('uses variant and add-on durations', async () => {
    const women = d.haircut.variants.find((v: any) => v.name === 'Women');
    const r = await day(MON, { variant_id: women.id }); // 45 min
    expect(times(r).at(-1)).toBe('17:00');
    const spa = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.spa.id, variant_id: d.spa.variants[1].id, addon_ids: [d.spa.addons[0].id], date: MON }), NOW);
    expect(spa.duration_min).toBe(75); // 60 + 15
    expect(times(spa).at(-1)).toBe('16:30'); // 75 min before 18:00 on a 30 min grid
  });
  it('closed days, holidays, past days and days beyond the horizon have no slots', async () => {
    expect((await day('2026-12-08')).state).toBe('closed');
    const h = await day('2026-12-09');
    expect(h).toMatchObject({ state: 'holiday', label: 'Founders day' });
    expect((await day('2026-12-06')).state).toBe('past');
    expect((await day('2027-01-07')).state).toBe('too_far');
    expect((await day('2027-01-07')).slots).toHaveLength(0);
    expect((await day('2027-01-06')).state).toBe('open'); // exactly 30 days ahead
  });
  it('respects lead time (booking.min_notice_minutes)', async () => {
    const r = await day(MON, {}, zonedTime(MON, '10:10'));
    expect(times(r)[0]).toBe('11:30'); // 10:10 + 60 min = 11:10 → next slot
    const none = await day(MON, {}, zonedTime(MON, '17:30'));
    expect(none.state).toBe('full');
  });
  it('flags change slot step, notice and horizon', async () => {
    await setF('booking.slot_minutes', 60);
    await setF('booking.min_notice_minutes', 0);
    await setF('booking.max_days_ahead', 3);
    const r = await day(MON);
    expect(times(r)[0]).toBe('10:00'); expect(times(r)[1]).toBe('11:00');
    expect((await day(addDays(MON, 4))).state).toBe('too_far');
    expect((await day(addDays(MON, 3))).state).toBe('open');
    for (const [k, v] of [['booking.slot_minutes', 30], ['booking.min_notice_minutes', 60], ['booking.max_days_ahead', 30]] as const) await setF(k, v);
  });
  it('existing bookings block their stylist; any stylist shows the free ones', async () => {
    const c = await asOwner((ctx) => createCustomer(ctx, A(), { name: 'Blocker', phone: newPhone() }));
    const book = (staff: string | null, time: string, status: 'confirmed' | 'requested' = 'confirmed') => asOwner((ctx) => createBooking(ctx, A(), { customer_id: c.id, status, start_at: at(MON, time), lines: [{ item_id: d.haircut.id, staff_id: staff, start_at: at(MON, time), duration_min: 30 }] }));
    await book(d.ravi.id, '11:00');
    const ravi = await day(MON, { staff_id: d.ravi.id });
    expect(times(ravi)).not.toContain('11:00');
    expect(times(ravi)).toContain('10:30');
    expect(times(ravi)).toContain('11:30');
    const any = await day(MON);
    expect(times(any)).toContain('11:00');
    expect(any.slots.find((s: any) => s.time === '11:00')!.staff_ids).toEqual(expect.not.arrayContaining([d.ravi.id]));
    // overlap by partial length: a 90 minute service from 10:00 would run into Ravi's 11:00
    const colourRavi = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.colour.id, staff_id: d.ravi.id, date: MON }), NOW);
    expect(times(colourRavi)).not.toContain('10:00');
    expect(times(colourRavi)).not.toContain('10:30');
    expect(times(colourRavi)).toContain('12:00');
    // book the others too: nothing left at 11:00
    await book(d.sana.id, '11:00'); await book(d.meera.id, '11:00');
    expect(times(await day(MON))).not.toContain('11:00');
    // a request that has a time also blocks (stylist Ravi at 14:00)
    await book(d.ravi.id, '14:00', 'requested');
    expect(times(await day(MON, { staff_id: d.ravi.id }))).not.toContain('14:00');
    // cancelled bookings free the time
    const b2 = await book(d.sana.id, '15:00');
    expect(times(await day(MON, { staff_id: d.sana.id }))).not.toContain('15:00');
    await sys((ctx) => q(ctx, `UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [b2.id]));
    expect(times(await day(MON, { staff_id: d.sana.id }))).toContain('15:00');
  });
  it('a counter booking without a stylist uses up one of the free people', async () => {
    const c = await asOwner((ctx) => createCustomer(ctx, A(), { name: 'Walkin', phone: newPhone() }));
    await asOwner((ctx) => createBooking(ctx, A(), { customer_id: c.id, start_at: at(MON, '16:00'), lines: [{ item_id: d.haircut.id, start_at: at(MON, '16:00'), duration_min: 30 }] }));
    await asOwner((ctx) => createBooking(ctx, A(), { customer_id: c.id, start_at: at(MON, '16:00'), lines: [{ item_id: d.haircut.id, start_at: at(MON, '16:00'), duration_min: 30 }] }));
    await asOwner((ctx) => createBooking(ctx, A(), { customer_id: c.id, start_at: at(MON, '16:00'), lines: [{ item_id: d.haircut.id, start_at: at(MON, '16:00'), duration_min: 30 }] }));
    expect(times(await day(MON))).not.toContain('16:00'); // 3 stylists, 3 unassigned
  });
  it('staff who do not offer the service are not offered', async () => {
    const ana = await asOwner((ctx) => upsertStaff(ctx, A(), { name: 'Ana', level: 'senior' }));
    await asOwner((ctx) => q(ctx, 'UPDATE staff SET service_ids = $2 WHERE id = $1', [ana.id, [d.facial.id]]));
    await expect(day(MON, { staff_id: ana.id })).rejects.toThrow(/does not do this service/);
    const facialAna = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.facial.id, staff_id: ana.id, date: MON }), NOW);
    expect(facialAna.slots.length).toBeGreaterThan(0);
    const list = await asCust((ctx) => publicStaff(ctx, A(), { item_id: d.haircut.id }), NOW);
    expect(list.map((s) => s.name)).not.toContain('Ana');
    expect((await asCust((ctx) => publicStaff(ctx, A(), { item_id: d.facial.id }), NOW)).map((s) => s.name)).toContain('Ana');
    await asOwner((ctx) => upsertStaff(ctx, A(), { id: ana.id, name: 'Ana', active: false }));
  });
  it('the calendar marks which days have room', async () => {
    const m = await asCust((ctx) => availableDays(ctx, A(), { item_id: d.haircut.id, month: '2026-12' }), NOW);
    const by = Object.fromEntries(m.days.map((x) => [x.date, x]));
    expect(by['2026-12-06'].state).toBe('past');
    expect(by['2026-12-07'].state).toBe('open');
    expect(by['2026-12-08'].state).toBe('closed');
    expect(by['2026-12-09'].state).toBe('holiday');
    expect(by['2026-12-10'].slots).toBeGreaterThan(0);
    expect(by['2027-01-01']).toBeUndefined();
    expect(m.today).toBe(MON);
  });
});

describe('booking, cancelling, rescheduling', () => {
  it('books a confirmed slot, assigns a stylist, sends the confirmation, and blocks the time', async () => {
    const c = await customerWithSession('Booker');
    const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.facial.id, start_at: at('2026-12-10', '12:00'), staff_id: d.meera.id }), NOW);
    expect(b).toMatchObject({ status: 'confirmed', staff: 'Meera', time: '12:00', date: '2026-12-10', duration_min: 60, upcoming: true, can_cancel: true });
    const stored = (await sys((ctx) => q(ctx, 'SELECT * FROM bookings WHERE id = $1', [b.id])))[0];
    expect(stored.source).toBe('app');
    expect(stored.meta.payment_method).toBe('pay_at_salon');
    const conf = (await messages('booking_confirmation')).filter((m) => m.data.booking_id === b.id);
    expect(conf).toHaveLength(1);
    const r = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.facial.id, staff_id: d.meera.id, date: '2026-12-10' }), NOW);
    expect(r.slots.map((s) => s.time)).not.toContain('12:00');
    expect(r.slots.map((s) => s.time)).not.toContain('11:30'); // facial is 60 min, would run into 12:00
  });
  it('any stylist: picks one who is free', async () => {
    const c = await customerWithSession();
    const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-10', '13:00') }), NOW);
    expect(b.staff).toBeTruthy();
  });
  it('refuses times outside the slots, closed days and past times', async () => {
    const c = await customerWithSession();
    await expect(asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-10', '09:00') }), NOW)).rejects.toThrow(/just taken/);
    await expect(asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-08', '12:00') }), NOW)).rejects.toThrow(/closed/);
    await expect(asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-09', '12:00') }), NOW)).rejects.toThrow(/Founders day/);
    await expect(asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at(MON, '08:30') }), NOW)).rejects.toThrow();
    await expect(asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at(MON, '10:07') }), NOW)).rejects.toThrow(/just taken/);
  });
  it('is safe against double booking under concurrency', async () => {
    const customers = await Promise.all([1, 2, 3, 4, 5, 6].map(() => customerWithSession()));
    const start = at('2026-12-11', '11:00');
    const results = await Promise.allSettled(customers.map((c) => asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.haircut.id, variant_id: d.haircut.variants[0].id, staff_id: d.ravi.id, start_at: start }), NOW)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rows = await sys((ctx) => q(ctx, `SELECT count(*)::int AS n FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE l.staff_id = $1 AND l.start_at = $2 AND b.status = 'confirmed'`, [d.ravi.id, start]));
    expect(rows[0].n).toBe(1);
  });
  it('any-stylist bookings never exceed the number of stylists', async () => {
    const customers = await Promise.all(Array.from({ length: 8 }, () => customerWithSession()));
    const start = at('2026-12-11', '15:00');
    const results = await Promise.allSettled(customers.map((c) => asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.haircut.id, variant_id: d.haircut.variants[0].id, start_at: start }), NOW)));
    const ok = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    expect(ok.length).toBe(3); // Ravi, Sana, Meera
    expect(new Set(ok.map((r) => r.value.staff)).size).toBe(3);
  });
  it('the same customer cannot hold two overlapping appointments', async () => {
    const c = await customerWithSession();
    await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.facial.id, start_at: at('2026-12-12', '10:00'), staff_id: d.ravi.id }), NOW);
    await expect(asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-12', '10:30'), staff_id: d.sana.id }), NOW)).rejects.toThrow(/already have an appointment/);
  });
  it('online_auto_confirm off: the booking waits as a request but still holds the time', async () => {
    await setF('booking.online_auto_confirm', false);
    try {
      const c = await customerWithSession();
      const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-12', '16:00'), staff_id: d.ravi.id }), NOW);
      expect(b.status).toBe('requested');
      expect(b.is_request).toBe(true);
      const r = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.beard.id, staff_id: d.ravi.id, date: '2026-12-12' }), NOW);
      expect(r.slots.map((s) => s.time)).not.toContain('16:00');
      const conf = (await messages('booking_confirmation')).filter((m) => m.data.booking_id === b.id);
      expect(conf).toHaveLength(0);
    } finally { await setF('booking.online_auto_confirm', true); }
  });
  it('online payment is refused while payments.online is off, accepted when on', async () => {
    const c = await customerWithSession();
    await expect(asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-13', '12:00'), payment_method: 'online' }), NOW)).rejects.toThrow(/Pay at salon/);
    await setF('payments.online', true);
    try {
      const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-13', '12:00'), payment_method: 'online' }), NOW);
      expect(b.payment_method).toBe('online');
    } finally { await setF('payments.online', false); }
  });
  it('cancel: allowed until cancel_hours_before, owner only, frees the slot, messages the customer', async () => {
    const c = await customerWithSession(), other = await customerWithSession();
    const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-14', '12:00'), staff_id: d.meera.id }), NOW);
    await expect(asCust((ctx) => cancelCustomerBooking(ctx, A(), other.id, b.id), NOW)).rejects.toThrow(/not found/i);
    // 2 hours before: too late (policy is 3 hours)
    await expect(asCust((ctx) => cancelCustomerBooking(ctx, A(), c.id, b.id), zonedTime('2026-12-14', '10:00'))).rejects.toThrow(/up to 3 hours/);
    const done = await asCust((ctx) => cancelCustomerBooking(ctx, A(), c.id, b.id), zonedTime('2026-12-14', '08:30'));
    expect(done.status).toBe('cancelled');
    expect(done.can_cancel).toBe(false);
    const r = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.beard.id, staff_id: d.meera.id, date: '2026-12-14' }), zonedTime('2026-12-14', '08:30'));
    expect(r.slots.map((s) => s.time)).toContain('12:00');
    expect((await messages('booking_cancelled')).some((m) => m.data.booking_id === b.id)).toBe(true);
    await expect(asCust((ctx) => cancelCustomerBooking(ctx, A(), c.id, b.id), NOW)).rejects.toThrow(/cannot be cancelled/);
  });
  it('the cancel window follows the flag', async () => {
    await setF('booking.cancel_hours_before', 24);
    try {
      const c = await customerWithSession();
      const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.beard.id, start_at: at('2026-12-14', '15:00'), staff_id: d.meera.id }), NOW);
      expect(b.policy_hours).toBe(24);
      await expect(asCust((ctx) => cancelCustomerBooking(ctx, A(), c.id, b.id), zonedTime('2026-12-13', '16:00'))).rejects.toThrow(/24 hours/);
    } finally { await setF('booking.cancel_hours_before', 3); }
  });
  it('reschedule: moves the appointment, keeps the stylist when free, checks the new slot and the policy', async () => {
    const c = await customerWithSession();
    const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.facial.id, start_at: at('2026-12-17', '12:00'), staff_id: d.meera.id }), NOW);
    const moved = await asCust((ctx) => rescheduleCustomerBooking(ctx, A(), c.id, b.id, { start_at: at('2026-12-18', '14:00') }), NOW);
    expect(moved).toMatchObject({ date: '2026-12-18', time: '14:00', staff: 'Meera', status: 'confirmed', duration_min: 60 });
    const old = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.facial.id, staff_id: d.meera.id, date: '2026-12-17' }), NOW);
    expect(old.slots.map((s) => s.time)).toContain('12:00');
    await expect(asCust((ctx) => rescheduleCustomerBooking(ctx, A(), c.id, b.id, { start_at: at('2026-12-18', '20:00') }), NOW)).rejects.toThrow(/just taken/);
    await expect(asCust((ctx) => rescheduleCustomerBooking(ctx, A(), c.id, b.id, { start_at: at('2026-12-19', '12:00') }), zonedTime('2026-12-18', '12:00'))).rejects.toThrow(/up to 3 hours/);
    // can move within an overlapping window of the same appointment (own booking is ignored)
    const nudged = await asCust((ctx) => rescheduleCustomerBooking(ctx, A(), c.id, b.id, { start_at: at('2026-12-18', '14:30') }), NOW);
    expect(nudged.time).toBe('14:30');
  });
  it('lists upcoming and past appointments and produces a calendar file', async () => {
    const c = await customerWithSession();
    const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { item_id: d.haircut.id, variant_id: d.haircut.variants[0].id, start_at: at('2026-12-17', '11:00'), staff_id: d.sana.id }), NOW);
    await asOwner((ctx) => createBooking(ctx, A(), { customer_id: c.id, start_at: at('2026-11-01', '11:00'), lines: [{ item_id: d.facial.id, start_at: at('2026-11-01', '11:00'), duration_min: 60 }] }));
    const list = await asCust((ctx) => listCustomerBookings(ctx, A(), c.id), NOW);
    expect(list.upcoming.map((x) => x.id)).toEqual([b.id]);
    expect(list.past).toHaveLength(1);
    expect(list.upcoming[0].services).toBe('Haircut (Men)');
    const ics = await asCust((ctx) => bookingIcs(ctx, A(), c.id, b.id), NOW);
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('SUMMARY:Haircut (Men) at Glamour Studio');
    expect(ics).toMatch(/DTSTART:20261217T053000Z/); // 11:00 IST
    expect(ics).toMatch(/DTEND:20261217T060000Z/);
  });
  it('price quote uses the pricing engine: variants, add-ons, offers, members, GST', async () => {
    const c = await customerWithSession();
    const q1 = await asCust((ctx) => quoteBooking(ctx, A(), c.id, { item_id: d.spa.id, variant_id: d.spa.variants[1].id, addon_ids: [d.spa.addons[0].id] }), NOW);
    expect(q1.subtotal_paise).toBe(120000 + 15000);
    expect(q1.total_paise).toBe(135000);
    const q2 = await asCust((ctx) => quoteBooking(ctx, A(), c.id, { item_id: d.facial.id, offer_code: 'FIRST20' }), NOW);
    expect(q2.offer_discount_paise).toBe(30000);
    expect(q2.total_paise).toBe(120000);
    await expect(asCust((ctx) => quoteBooking(ctx, A(), c.id, { item_id: d.facial.id, offer_code: 'NOPE' }), NOW)).rejects.toThrow();
    await asOwner((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ product_id: d.membership.id }], payments: [{ mode: 'upi', amount_paise: 99900 }] }));
    const q3 = await asCust((ctx) => quoteBooking(ctx, A(), c.id, { item_id: d.facial.id }), NOW);
    expect(q3.member_discount_paise).toBe(30000);
    expect(q3.total_paise).toBe(120000);
    expect(q3.is_member).toBe(true);
    await setF('gst.enabled', true);
    const q4 = await asCust((ctx) => quoteBooking(ctx, A(), null, { item_id: d.facial.id }), NOW);
    expect(q4.gst_enabled).toBe(true);
    expect(q4.gst_included).toBe(true);
    expect(q4.gst_paise).toBeGreaterThan(0);
    await setF('gst.enabled', false);
  });
});

describe('stylist ratings and popular services', () => {
  it('shows a rating only after 3 ratings', async () => {
    const c = await asOwner((ctx) => createCustomer(ctx, A(), { name: 'Rater', phone: newPhone() }));
    const rate = async (staffId: string, rating: number) => {
      const lines = [{ item_id: d.beard.id, staff_id: staffId }];
      const p = await asOwner((ctx) => previewBill(ctx, A(), { customer_id: c.id, lines }));
      const o = await asOwner((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines, payments: [{ mode: 'cash', amount_paise: p.total_paise }] }));
      await sys((ctx) => q(ctx, 'INSERT INTO feedback (business_id, order_id, customer_id, rating) VALUES ($1,$2,$3,$4)', [A(), o.id, c.id, rating]));
    };
    const find = async () => (await asCust((ctx) => publicStaff(ctx, A()), NOW)).find((s) => s.name === 'Sana')!;
    await rate(d.sana.id, 5); await rate(d.sana.id, 4);
    expect((await find()).rating).toBeNull();
    await rate(d.sana.id, 4);
    expect((await find()).rating).toEqual({ average: 4.3, count: 3 });
    expect((await asCust((ctx) => publicStaff(ctx, A()), NOW)).find((s) => s.name === 'Meera')!.rating).toBeNull();
  });
  it('popular services come from completed bills, then menu order', async () => {
    const ids = await asCust((ctx) => popularServices(ctx, A(), 6), NOW);
    expect(ids[0]).toBe(d.beard.id); // billed 3 times above
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(5);
  });
});

describe('public data', () => {
  it('staff and services carry photos and ratings for the app; legacy fields remain', async () => {
    await asOwner((ctx) => q(ctx, `UPDATE staff SET photo_url = '/static/demo/staff-1.svg', specialities = ARRAY['Colour','Bridal'] WHERE id = $1`, [d.meera.id]));
    const sd = await asCust((ctx) => publicSiteData(ctx, A()), NOW);
    const meera = sd.staff.find((s: any) => s.name === 'Meera');
    expect(meera).toMatchObject({ photo_url: '/static/demo/staff-1.svg', specialities: ['Colour', 'Bridal'], role_label: 'Creative director' });
    expect(sd.popular.length).toBeGreaterThan(0);
  });
});
describe('several services in one booking', () => {
  const D = '2026-12-21'; // a Monday inside the booking window
  it('cart text round-trips and ignores junk', () => {
    const a = '63f939aa-6f56-414d-889b-e298f2e0cb2d', b = '52724724-6bcc-4075-8049-036d3f17a38c', v = 'a3a6f2d2-1e02-476b-943c-4c26455b1f5f', x = 'd1baba33-c8ea-4b08-b61d-ede3baa10886';
    const lines = parseCart(`${a},${b}:${v}:${x}+${x},not-an-id,${a}:bad`);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toEqual({ item_id: b, variant_id: v, addon_ids: [x, x] });
    expect(cartToString([{ item_id: a }, { item_id: b, variant_id: v, addon_ids: [x] }])).toBe(`${a},${b}:${v}:${x}`);
  });
  it('slots use the total length of all services', async () => {
    const r = await asCust((ctx) => slotsForDay(ctx, A(), { items: [{ item_id: d.facial.id }, { item_id: d.beard.id }], date: D }), NOW);
    expect(r.duration_min).toBe(75);
    expect(r.slots.at(-1)!.time).toBe('16:30'); // 75 minutes before 18:00 on a 30 minute grid
  });
  it('rules: no duplicates, at most 6, and the stylist must do every service', async () => {
    await expect(asCust((ctx) => cartSpec(ctx, A(), { items: [{ item_id: d.facial.id }, { item_id: d.facial.id }] }), NOW)).rejects.toThrow(/once/);
    await expect(asCust((ctx) => cartSpec(ctx, A(), { items: [] }), NOW)).rejects.toThrow(/at least one/);
    const only = await asOwner((ctx) => upsertStaff(ctx, A(), { name: 'Facial only', level: 'senior' }));
    await asOwner((ctx) => q(ctx, 'UPDATE staff SET service_ids = $2 WHERE id = $1', [only.id, [d.facial.id]]));
    await expect(asCust((ctx) => slotsForDay(ctx, A(), { items: [{ item_id: d.facial.id }, { item_id: d.beard.id }], staff_id: only.id, date: D }), NOW)).rejects.toThrow(/all of these/);
    const any = await asCust((ctx) => slotsForDay(ctx, A(), { items: [{ item_id: d.facial.id }, { item_id: d.beard.id }], date: D }), NOW);
    expect(any.slots[0].staff_ids).not.toContain(only.id);
    await asOwner((ctx) => upsertStaff(ctx, A(), { id: only.id, name: 'Facial only', active: false }));
  });
  it('books all services one after another with one stylist, one price quote and one confirmation', async () => {
    const c = await customerWithSession('Multi Booker');
    const items = [{ item_id: d.facial.id }, { item_id: d.beard.id }];
    const q1 = await asCust((ctx) => quoteBooking(ctx, A(), c.id, { items }), NOW);
    expect(q1.subtotal_paise).toBe(150000 + 15000);
    const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { items, start_at: at(D, '11:00'), staff_id: d.meera.id }), NOW);
    expect(b).toMatchObject({ services: 'Facial, Beard trim', staff: 'Meera', time: '11:00', duration_min: 75, total_paise: 165000 });
    expect(b.cart.map((x) => x.item_id)).toEqual([d.facial.id, d.beard.id]);
    const lines = await sys((ctx) => q(ctx, 'SELECT l.item_id, l.start_at, l.duration_min, l.staff_id FROM booking_lines l WHERE l.booking_id = $1 ORDER BY l.start_at', [b.id]));
    expect(lines).toHaveLength(2);
    expect(new Date(lines[1].start_at).getTime() - new Date(lines[0].start_at).getTime()).toBe(60 * 60000);
    expect(new Set(lines.map((l) => l.staff_id)).size).toBe(1);
    expect((await messages('booking_confirmation')).filter((m) => m.data.booking_id === b.id)).toHaveLength(1);
    // Meera is busy for the whole 75 minutes
    const r = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.beard.id, staff_id: d.meera.id, date: D }), NOW);
    const times = r.slots.map((x) => x.time);
    expect(times).not.toContain('11:00'); expect(times).not.toContain('12:00'); expect(times).toContain('12:30'); expect(times).toContain('10:30');
    // legacy single-service callers still work next to carts
    const single = await customerWithSession();
    const s1 = await asCust((ctx) => createCustomerBooking(ctx, A(), single.id, { item_id: d.beard.id, start_at: at(D, '15:00'), staff_id: d.ravi.id }), NOW);
    expect(s1.services).toBe('Beard trim');
  });
  it('reschedule moves every service and cancel releases them all', async () => {
    const c = await customerWithSession();
    const items = [{ item_id: d.facial.id }, { item_id: d.beard.id }];
    const b = await asCust((ctx) => createCustomerBooking(ctx, A(), c.id, { items, start_at: at(D, '13:00'), staff_id: d.sana.id }), NOW);
    const m = await asCust((ctx) => rescheduleCustomerBooking(ctx, A(), c.id, b.id, { start_at: at('2026-12-23', '14:00') }), NOW);
    expect(m).toMatchObject({ date: '2026-12-23', time: '14:00', duration_min: 75, services: 'Facial, Beard trim' });
    const lines = await sys((ctx) => q(ctx, 'SELECT start_at FROM booking_lines WHERE booking_id = $1 ORDER BY start_at', [b.id]));
    expect(new Date(lines[1].start_at).getTime() - new Date(lines[0].start_at).getTime()).toBe(60 * 60000);
    await asCust((ctx) => cancelCustomerBooking(ctx, A(), c.id, b.id), NOW);
    const r = await asCust((ctx) => slotsForDay(ctx, A(), { item_id: d.facial.id, staff_id: d.sana.id, date: '2026-12-23' }), NOW);
    expect(r.slots.map((x) => x.time)).toContain('14:00');
  });
});
void rateLimit; void claimDueMessages; void upsertOffer; void upsertStoredValueProduct; void saveMediaFn;
