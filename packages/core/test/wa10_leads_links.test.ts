import { beforeAll, describe, expect, it } from 'vitest';
import { one, q, setupDemoSalon, tapButtons, withTx, wa, type Actor } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z'); // Fri 11:30 IST
let clock = T0.getTime();
const tick = (min = 1) => new Date((clock += min * 60_000));
let w: Awaited<ReturnType<typeof makeWorld>>;
let d: any;
let owner: Actor;
const A = () => w.a.id;
const B = () => w.b.id; // Mode A (shared number)

async function chat(phone: string, input: string | { button: string; title?: string }, bid = A()) {
  const now = tick();
  const before = fakeWa.sentTo(phone).length;
  await sys((ctx) => wa.simulateInbound(ctx, bid, typeof input === 'string' ? { phone, text: input } : { phone, button_id: input.button, button_title: input.title ?? input.button }), now);
  await wa.runEngine({ now, periodic: false });
  return fakeWa.sentTo(phone).slice(before).map((s) => ({ kind: s.msg.kind, body: (s.msg as any).body ?? '', titles: ((s.msg as any).buttons ?? []).map((b: any) => b.title), ids: ((s.msg as any).buttons ?? []).map((b: any) => b.id) }));
}
const leadOf = (phone: string, bid = A()) => sys((ctx) => one(ctx, `SELECT * FROM leads WHERE business_id = $1 AND phone = $2`, [bid, phone]));

describe('lead follow-up taps and tagged chat links', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld(); d = await sys((ctx) => setupDemoSalon(ctx, A())); await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    owner = await actorOf(w.ownerA.user_id); wa.setLLM(new wa.FakeLLM());
  });

  it('a follow-up with free times as buttons: one tap goes straight to "Please confirm"', async () => {
    const p = '+919800000701';
    await chat(p, 'Hi, is a facial available?');
    const lead = await leadOf(p);
    await sys((ctx) => q(ctx, 'UPDATE leads SET interested_item_id = $2 WHERE id = $1', [lead.id, d.facial.id]));
    clock += 22 * 60 * 60_000;
    await sys((ctx) => q(ctx, `UPDATE wa.lead_runs SET step = 1, next_at = $2 WHERE lead_id = $1`, [lead.id, new Date(clock)]));
    await sys((ctx) => wa.runLeadSequences(ctx), new Date(clock));
    await wa.runEngine({ now: new Date(clock), periodic: false });
    const m = fakeWa.lastTo(p)!.msg as any;
    expect(m.body).toMatch(/we still have free times for Facial on tomorrow\. Tap one to book it\./);
    expect(m.buttons).toHaveLength(3);
    expect(m.buttons[0].id).toMatch(/^act:book_slot:/);
    expect(m.buttons[2]).toMatchObject({ title: 'Other times', id: `act:book_item:${d.facial.id}` });
    const r = await chat(p, { button: m.buttons[0].id, title: m.buttons[0].title });
    expect(r[0].body).toMatch(/^Please confirm: Facial, tomorrow at /);
    expect(r[0].titles).toEqual(['Confirm', 'Change time', 'Menu']);
  });

  it('check-in taps: remind me later (then a reminder), too expensive (offer or a call), not interested (lost with reason)', async () => {
    const p1 = '+919800000702';
    await chat(p1, 'Hi, how much is keratin?');
    let r = await chat(p1, { button: 'act:lead_later', title: 'Remind me later' });
    expect(r[0]).toMatchObject({ body: 'Sure! When should we remind you?', titles: ['In 1 week', 'In 1 month', 'In 3 months'] });
    r = await chat(p1, { button: 'opt:1', title: 'In 1 month' });
    expect(r[0].body).toMatch(/^Done! We'll remind you in 1 month\./);
    let l = await leadOf(p1);
    expect(l.source_detail.remind_later).toBe(true);
    expect((await sys((ctx) => one(ctx, 'SELECT status, stop_reason FROM wa.lead_runs WHERE lead_id = $1', [l.id])))).toMatchObject({ status: 'stopped', stop_reason: 'remind_later' });
    const due = new Date(new Date(l.next_followup_at).getTime() + 60_000);
    expect(await sys((ctx) => wa.leadReminders(ctx), due)).toEqual({ reminded: 1 });
    await wa.runEngine({ now: due, periodic: false });
    expect(fakeWa.lastTo(p1)!.msg.kind).toBe('template'); // a month later the window is closed: the approved template
    l = await leadOf(p1);
    expect(l.next_followup_at).toBeNull();

    const p2 = '+919800000703';
    await chat(p2, 'Hi, bridal makeup price?');
    r = await chat(p2, { button: 'act:lead_price', title: 'Too expensive' });
    expect(r[0].body).toMatch(/^Thanks for telling us\. (Here is what we can do: .*₹|Our team will call you)/);
    expect((await leadOf(p2)).notes).toMatch(/Said it is too expensive/);

    const p3 = '+919800000704';
    await chat(p3, 'Hi');
    r = await chat(p3, { button: 'act:lead_no', title: 'Not interested' });
    expect(r[0].body).toMatch(/one tap away/);
    expect(await leadOf(p3)).toMatchObject({ status: 'lost', lost_reason: 'not interested (customer said)' });
  });

  it('tagged chat links: own number, tap pages tagged by placement, and the source reaches the lead', async () => {
    const links = await withTx(owner, (ctx) => wa.chatLinks(ctx, A()), { now: new Date(clock) });
    const web = links.links.find((x: any) => x.placement === 'website')!;
    const num = (await sys((ctx) => wa.numberForBusiness(ctx, A())))!;
    expect(web.url).toBe(`https://wa.me/${num.display_phone.replace(/\D/g, '')}?text=${encodeURIComponent('Hi! I would like to book an appointment. (ref:website)')}`);
    expect(links.links.map((x: any) => x.placement)).toEqual(expect.arrayContaining(['google', 'instagram', 'counter', 'door', 'bill']));
    // the customer sends the pre-filled text: lead source = website; the tag never confuses the bot
    const text = decodeURIComponent(web.url!.split('?text=')[1]);
    const r = await chat('+919800000705', text);
    expect(r[0].body).not.toMatch(/didn't get that/);
    expect((await leadOf('+919800000705')).source_detail).toMatchObject({ ref: 'website' });
    // NFC/QR tap page: the WhatsApp button carries the placement
    await sys((ctx) => q(ctx, `UPDATE businesses SET profile = profile || '{"whatsapp": "+919000099999"}' WHERE id = $1`, [A()]));
    const btns = await sys((ctx) => tapButtons(ctx, A(), { placement: 'Mirror 2', buttons: ['whatsapp'] }));
    expect(btns[0].href).toBe(`https://wa.me/919000099999?text=${encodeURIComponent('Hi! (ref:tap-mirror-2)')}`);
  });

  it('shared number (Mode A): a link names the salon, so a brand-new customer is routed (not dropped), becomes a lead and a call card', async () => {
    await sys((ctx) => q(ctx, `UPDATE businesses SET profile = profile - 'whatsapp' - 'phone' WHERE id = $1`, [B()]));
    const links = await sys((ctx) => wa.chatLinks(ctx, B()));
    const flyer = links.links.find((x: any) => x.placement === 'flyer')!.url!;
    const slug = (await sys((ctx) => one(ctx, 'SELECT slug, name FROM businesses WHERE id = $1', [B()])));
    const text = decodeURIComponent(flyer.split('?text=')[1]);
    expect(text).toBe(`Hi ${slug.name}! I saw your flyer. (ref:flyer@${slug.slug})`);
    const p = '+919800000706'; // knows no salon on the shared number
    await chat(p, text, B());
    const lead = await leadOf(p, B());
    expect(lead).toBeTruthy();
    expect(lead.source_detail).toMatchObject({ ref: 'flyer' });
    const card = await sys((ctx) => one(ctx, `SELECT reasons, priority FROM wa.call_tasks WHERE business_id = $1 AND phone = $2`, [B(), p]));
    expect(card).toMatchObject({ reasons: ['shared_number'], priority: 1 });
  });
});
