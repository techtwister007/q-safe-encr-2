import { beforeAll, describe, expect, it } from 'vitest';
import { one, setBookingStatus, setupDemoSalon, wa } from '../src/index.ts';
import { makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z'); // Fri 11:30 IST
let clock = T0.getTime();
const tick = (min = 1) => new Date((clock += min * 60_000));
let w: Awaited<ReturnType<typeof makeWorld>>;
const A = () => w.a.id;

async function chat(phone: string, input: string | { button: string; title?: string }) {
  const now = tick();
  const before = fakeWa.sentTo(phone).length;
  await sys((ctx) => wa.simulateInbound(ctx, A(), typeof input === 'string' ? { phone, text: input, name: 'Isha Rao' } : { phone, button_id: input.button, button_title: input.title ?? input.button, name: 'Isha Rao' }), now);
  await wa.runEngine({ now, periodic: false });
  return fakeWa.sentTo(phone).slice(before).map((s) => ({ body: (s.msg as any).body ?? '', titles: ((s.msg as any).buttons ?? []).map((b: any) => b.title), ids: ((s.msg as any).buttons ?? []).map((b: any) => b.id) }));
}
async function bookInChat(phone: string) {
  for (const b of ['act:book', 'opt:0', 'opt:0', 'opt:1', 'opt:0', 'opt:0']) await chat(phone, { button: b });
  const r = await chat(phone, { button: 'opt:confirm' });
  const bk = await sys((ctx) => one(ctx, `SELECT b.* FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE c.phone = $1 ORDER BY b.created_at DESC LIMIT 1`, [phone]));
  return { r, bk };
}

describe('around the visit: confirmation, on my way / running late, no-show', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld();
    await sys((ctx) => setupDemoSalon(ctx, A()));
    await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    wa.setLLM(new wa.FakeLLM());
  });

  it('the booking confirmation reads like a receipt: map, add to calendar, booking code, Reschedule / Cancel', async () => {
    const { r, bk } = await bookInChat('+919800000801');
    const conf = r.find((x) => /confirmed/.test(x.body))!;
    expect(conf.body).toMatch(/^Hi Isha/);
    expect(conf.body).toContain('🗓️ Add to calendar: https://calendar.google.com/calendar/render?action=TEMPLATE&text=Haircut%20at%20Glamour%20Studio&dates=');
    expect(conf.body).toContain(`Booking code: ${wa.bookingCode(bk.id)}`);
    expect(conf.body).toMatch(/📍 .*\nMap: https:\/\/maps\.google\.com/);
    expect(conf.titles).toEqual(['Reschedule', 'Cancel']);
  });

  it('Confirm on the reminder → On my way / Running late (how late, with a call card at 30+)', async () => {
    const p = '+919800000802';
    const { bk } = await bookInChat(p);
    let r = await chat(p, { button: `act:confirm:${bk.id}`, title: 'Confirm' });
    expect(r[0].body).toMatch(/^Thank you for confirming! See you at \d/);
    expect(r[0].titles).toEqual(['On my way', 'Running late']);
    expect(r[0].ids).toEqual([`act:on_my_way:${bk.id}`, `act:late:${bk.id}`]);
    r = await chat(p, { button: `act:late:${bk.id}`, title: 'Running late' });
    expect(r[0]).toMatchObject({ body: 'No problem. About how late will you be?', titles: ['~10 min', '~20 min', '30 min or more'] });
    r = await chat(p, { button: r[0].ids[2], title: '30 min or more' });
    expect(r[0].body).toMatch(/may clash with the next customer/);
    expect(r[0].ids[0]).toBe(`act:reschedule:${bk.id}`);
    const meta = await sys((ctx) => one(ctx, 'SELECT meta FROM bookings WHERE id = $1', [bk.id]));
    expect(meta.meta).toMatchObject({ running_late_min: 30 });
    expect(meta.meta.customer_confirmed_at).toBeTruthy();
    const card = await sys((ctx) => one(ctx, `SELECT reasons, priority FROM wa.call_tasks WHERE business_id = $1 AND phone = $2`, [A(), p]));
    expect(card).toMatchObject({ reasons: ['running_late'], priority: 1 });
    r = await chat(p, { button: `act:on_my_way:${bk.id}`, title: 'On my way' });
    expect(r[0].body).toMatch(/^Great, see you soon!\n📍 Directions: https:/);
  });

  it('no-show: one friendly "we missed you" with Rebook / Call me back, a call card a day later, Rebook goes back into booking', async () => {
    const p = '+919800000803';
    const { bk } = await bookInChat(p);
    const after = new Date(new Date(bk.start_at).getTime() + 30 * 60_000);
    clock = after.getTime();
    await sys((ctx) => setBookingStatus(ctx, A(), bk.id, 'no_show'), after);
    expect(await sys((ctx) => wa.noShowFollowups(ctx), after)).toEqual({ sent: 1 });
    expect(await sys((ctx) => wa.noShowFollowups(ctx), after)).toEqual({ sent: 0 }); // once
    await wa.runEngine({ now: after, periodic: false });
    const m = fakeWa.lastTo(p)!.msg as any;
    expect(m.body).toMatch(/^Hi Isha, we missed you today at .* for Haircut\. Hope everything is okay! Want to pick a new time\?$/);
    expect(m.buttons.map((b: any) => b.title)).toEqual(['Rebook', 'Call me back']);
    const card = await sys((ctx) => one(ctx, `SELECT reasons, due_at FROM wa.call_tasks WHERE business_id = $1 AND phone = $2`, [A(), p]));
    expect(card.reasons).toEqual(['no_show']);
    expect(new Date(card.due_at).getTime()).toBeGreaterThanOrEqual(after.getTime() + 24 * 3600_000 - 1000);
    const r = await chat(p, { button: m.buttons[0].id, title: 'Rebook' });
    expect(r[0].body).toBe('Which one?'); // Haircut has variants: straight into its options
  });
});
