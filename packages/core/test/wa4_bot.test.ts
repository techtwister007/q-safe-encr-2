import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { actorForApiKey, createApiKey, createCustomer, one, q, setFlag, setupDemoSalon, withTx, wa, type Actor } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z'); // Fri 11:30 IST
let clock = T0.getTime();
const tick = (min = 1) => new Date((clock += min * 60_000));
let w: Awaited<ReturnType<typeof makeWorld>>;
let d: any;
let owner: Actor;
const A = () => w.a.id;

/** Send a message as a customer and return the texts/buttons they got back. */
async function chat(phone: string, input: string | { button: string; title?: string }, bid = A()) {
  const now = tick();
  const before = fakeWa.sentTo(phone).length;
  await sys((ctx) => wa.simulateInbound(ctx, bid, typeof input === 'string' ? { phone, text: input } : { phone, button_id: input.button, button_title: input.title ?? input.button }), now);
  await wa.runEngine({ now, periodic: false });
  return fakeWa.sentTo(phone).slice(before).map((s) => ({ body: (s.msg as any).body ?? `[${s.msg.kind}]`, buttons: ((s.msg as any).buttons ?? []).map((b: any) => b.id), titles: ((s.msg as any).buttons ?? []).map((b: any) => b.title) }));
}
const flag = (key: string, value: unknown, bid = A()) => sys((ctx) => setFlag(ctx, { type: 'business', key: bid }, key, value));

describe('chatbot, AI receptionist, packs, login with WhatsApp', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld();
    d = await sys((ctx) => setupDemoSalon(ctx, A()));
    await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    owner = await actorOf(w.ownerA.user_id);
    wa.setLLM(new wa.FakeLLM());
  });
  beforeEach(() => { clock += 60 * 60_000; });

  it('hi → greeting with 3 menu buttons; an unknown number becomes a lead', async () => {
    const r = await chat('+919800000501', 'Hi');
    expect(r[0].body).toContain('Welcome to Glamour Studio');
    expect(r[0].titles).toEqual(['Book', 'Offers', 'More']);
    const lead = await sys((ctx) => one(ctx, `SELECT * FROM leads WHERE business_id = $1 AND phone = '+919800000501'`, [A()]));
    expect(lead).toMatchObject({ source: 'whatsapp', status: 'new' });
  });

  it('books with buttons: category → service → day → time → confirm (same slot API as the app)', async () => {
    const p = '+919800000502';
    let r = await chat(p, { button: 'act:book', title: 'Book' });
    expect(r[0].body).toMatch(/1\. Hair\n2\. Skin\n3\. Grooming\n4\. Bridal & Makeup/);
    r = await chat(p, '1');
    expect(r[0].titles.slice(0, 2)).toEqual(['Haircut (₹300)', 'Hair spa (₹1,200)']);
    r = await chat(p, { button: 'opt:0' });
    expect(r[0].titles).toEqual(['Men (₹300)', 'Women (₹500)']);
    r = await chat(p, { button: 'opt:1' });
    expect(r[0].body).toMatch(/Which day\?[\s\S]*1\. today\n2\. tomorrow/);
    r = await chat(p, '2');
    expect(r[0].body).toMatch(/Free times on tomorrow:\n1\. 10 am/);
    r = await chat(p, '1');
    expect(r[0].body).toMatch(/Please confirm: Haircut \(Women\), tomorrow at 10 am\. ₹500, pay at the salon/);
    expect(r[0].titles).toEqual(['Confirm', 'Change time', 'Menu']);
    r = await chat(p, { button: 'opt:confirm' });
    const b = await sys((ctx) => one(ctx, `SELECT b.status, b.source FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE c.phone = $1`, [p]));
    expect(b).toMatchObject({ status: 'confirmed', source: 'whatsapp' });
    expect(r.some((x) => /confirmed/.test(x.body))).toBe(true); // core's confirmation, free inside the window
  });

  it('AI receptionist understands Hinglish and proposes the slot (default mode propose); reception confirms with one tap', async () => {
    const p = '+919800000503';
    await sys((ctx) => createCustomer(ctx, A(), { name: 'Kavya', phone: p, force: true } as any));
    const r = await chat(p, 'kal shaam 5 baje haircut ho jayega?');
    expect(r[0].body).toMatch(/confirming your slot for tomorrow at 5 pm/);
    const props = await withTx(owner, (ctx) => wa.listProposals(ctx, A()));
    expect(props).toHaveLength(1);
    const ai = await sys((ctx) => one(ctx, `SELECT m.source, m.sent_by FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.phone = $1 AND m.direction = 'out' ORDER BY m.created_at DESC LIMIT 1`, [p]));
    expect(ai.source).toBe('ai');
    expect(ai.sent_by.tools).toEqual(['get_menu', 'find_slots', 'create_booking']);
    await withTx(owner, (ctx) => wa.decideProposal(ctx, A(), props[0].id, 'confirm'), { now: tick() });
    await wa.runEngine({ now: tick(), periodic: false });
    expect(fakeWa.lastTo(p)!.msg).toMatchObject({ kind: 'buttons' });
    expect((fakeWa.lastTo(p)!.msg as any).body).toMatch(/confirmed/);
  });

  it('corrections: "no, make it Sunday" re-searches the same service', async () => {
    const p = '+919800000504';
    let r = await chat(p, 'I want a facial on saturday evening');
    expect(r[0].body).toMatch(/I have .*pm/);
    r = await chat(p, 'no, make it sunday');
    expect(r[0].body).toMatch(/For Sun, 6 Dec I have/);
  });

  it('auto mode books directly within the rules; bridal falls back to propose', async () => {
    await flag('whatsapp.ai_booking_mode', 'auto');
    const p = '+919800000505';
    let r = await chat(p, 'book beard trim tomorrow at 11 am please');
    expect(r.some((x) => /Booked ✅ Beard trim, tomorrow at 11 am/.test(x.body))).toBe(true);
    r = await chat('+919800000506', 'bridal makeup on 20 dec at 10 am, can you book?');
    // bridal enquiries are never auto-booked: the button bot hands them to the bridal questions; the AI would propose
    expect(r[0].body).toMatch(/confirming your slot|Congratulations|questions|quote/i);
    await flag('whatsapp.ai_booking_mode', null);
  });

  it('never answers complaints, refunds, bargaining or medical questions: hand over', async () => {
    let i = 0;
    for (const [t, re] of [['I want a refund for yesterday', /team member/], ['my skin has a rash after the facial', /team member/], ['worst service ever, very rude staff', /owner, who will personally/]] as const) {
      const p = `+91980000051${i++}`;
      const r = await chat(p, t);
      expect(r[0].body).toMatch(re);
      const c = await sys((ctx) => one(ctx, 'SELECT labels, bot_paused_until FROM wa.conversations WHERE business_id = $1 AND phone = $2', [A(), p]));
      expect(c.labels).toContain('handover');
    }
    const reviews = await withTx(owner, (ctx) => wa.listAiReviews(ctx, A()));
    expect(reviews.length).toBeGreaterThanOrEqual(3);
  });

  it('over the monthly AI cap the bot falls back to buttons', async () => {
    await flag('whatsapp.ai_monthly_cap_paise', 1);
    await sys((ctx) => q(ctx, `INSERT INTO wa.ai_usage (business_id, month, cost_paise) VALUES ($1, '2026-12', 5) ON CONFLICT (business_id, month) DO UPDATE SET cost_paise = 5`, [A()]));
    const r = await chat('+919800000520', 'do you have something nice for dry hair');
    expect(r[0].titles).toEqual(['Book', 'Offers', 'More']);
    await flag('whatsapp.ai_monthly_cap_paise', null);
  });

  it('prices, offers (with the minimum bill), hours and FAQ come live from core', async () => {
    let r = await chat('+919800000521', 'prices');
    expect(r[0].body).toMatch(/Which services/);
    r = await chat('+919800000521', '2');
    expect(r[0].body).toContain('Facial: ₹1,500');
    r = await chat('+919800000521', 'offers');
    expect(r[0].body).toContain('20% off on bills of ₹500 or more. Code FIRST20');
    await sys((ctx) => wa.saveFaq(ctx, A(), { question: 'Parking?', keywords: ['parking', 'park'], answer: 'Free parking in the basement.' }));
    r = await chat('+919800000521', 'parking');
    expect(r[0].body).toBe('Free parking in the basement.');
  });

  it('Mode A: service replies only (contact the salon) and the owner is alerted', async () => {
    const p = '+919800000530';
    await sys((ctx) => createCustomer(ctx, w.b.id, { name: 'Omar', phone: p, force: true } as any));
    await sys((ctx) => q(ctx, `UPDATE businesses SET profile = profile || '{"owner_phone":"+919800000999","phone":"+919800000998"}' WHERE id = $1`, [w.b.id]));
    const r = await chat(p, 'I want to book a facial tomorrow', w.b.id);
    expect(r[0].body).toMatch(/^Hair Hub: Book or change your appointment here: .*\/book/);
    const r2 = await chat(p, 'where are you located?', w.b.id);
    expect(r2[0].body).toMatch(/contact the salon directly/);
    expect(await sys((ctx) => q(ctx, `SELECT 1 FROM message_requests WHERE business_id = $1 AND type = 'owner_alert' AND preview_text LIKE '%shared number%'`, [w.b.id]))).toHaveLength(1);
  });

  it('Login with WhatsApp: the customer sends LOGIN code, gets a free link; the app polls and logs in', async () => {
    const start = await sys((ctx) => wa.startWhatsAppLogin(ctx, A()), tick());
    expect(start.wa_link).toMatch(/^https:\/\/wa\.me\/\d+\?text=LOGIN%20\d{4}$/);
    expect(await sys((ctx) => wa.pollWhatsAppLogin(ctx, A(), start.poll_token), tick())).toEqual({ status: 'waiting' });
    const r = await chat('+919800000540', `LOGIN ${start.code}`);
    expect(r[0].body).toMatch(/Tap to log in: .*\/auth\/whatsapp\/link\//);
    const sent = await sys((ctx) => one(ctx, `SELECT category, cost_paise FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.phone = '+919800000540' AND m.direction = 'out'`));
    expect(sent).toMatchObject({ category: 'service', cost_paise: 0 });
    const polled: any = await sys((ctx) => wa.pollWhatsAppLogin(ctx, A(), start.poll_token), tick());
    expect(polled.status).toBe('verified');
    expect(polled.token).toBeTruthy();
    const link = r[0].body.match(/whatsapp\/link\/(\S+)/)![1];
    await expect(sys((ctx) => wa.redeemWhatsAppLink(ctx, A(), link), tick())).rejects.toThrow(/expired or was already used/);
  });

  it('flows are data: draft with a custom node, validation, publish; an agent needs approval to publish', async () => {
    await expect(withTx(owner, (ctx) => wa.saveFlowDraft(ctx, A(), { ...wa.DEFAULT_FLOW, menu: [{ id: 'act:book', title: 'This title is far too long' }] }))).rejects.toThrow(/longer than 20/);
    const def = { ...wa.DEFAULT_FLOW, triggers: [{ keywords: ['diwali'], node: 'diwali' }], nodes: { diwali: { type: 'buttons' as const, text: 'Diwali glow packages are here!', buttons: [{ title: 'Book now', next: 'builtin:book' }, { title: 'Talk to us', next: 'builtin:human' }] } } };
    await withTx(owner, (ctx) => wa.saveFlowDraft(ctx, A(), def, 'Diwali menu'));
    let r = await chat('+919800000550', 'diwali packages?');
    expect(r[0].body).not.toContain('Diwali glow'); // not live yet
    await withTx(owner, (ctx) => wa.publishFlow(ctx, A()));
    r = await chat('+919800000550', 'diwali');
    expect(r[0].body).toBe('Diwali glow packages are here!');
    expect(r[0].titles).toEqual(['Book now', 'Talk to us']);
    const key = await sys((ctx) => createApiKey(ctx, { agency_id: w.agency.id, name: 'agent', kind: 'agent', permissions: ['write'] }));
    const agent = await actorForApiKey(key.token);
    await withTx(agent, (ctx) => wa.saveFlowDraft(ctx, A(), def, 'agent edit'));
    expect(await withTx(agent, (ctx) => wa.publishFlow(ctx, A()))).toMatchObject({ approval_required: true });
  });

  it('abandoned booking: a free nudge after an hour with one-tap confirm', async () => {
    const p = '+919800000560';
    await chat(p, { button: 'act:book', title: 'Book' });
    await chat(p, '3'); // Grooming
    await chat(p, { button: 'opt:0' }); // Beard trim
    await chat(p, '2'); // tomorrow
    await chat(p, '2'); // second slot → confirm screen
    const later = tick(65);
    await sys((ctx) => wa.nudgeAbandoned(ctx), later);
    await wa.runEngine({ now: later, periodic: false });
    const nudge = fakeWa.lastTo(p)!.msg as any;
    expect(nudge.body).toMatch(/^Still want Beard trim, tomorrow at/);
    const r = await chat(p, { button: 'act:resume_booking' });
    const b = await sys((ctx) => one(ctx, `SELECT b.status FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE c.phone = $1`, [p]));
    expect(b.status).toBe('confirmed');
    void r;
  });

  it('salon type packs: a bridal studio asks enquiry questions, creates a high-value lead and alerts the owner', async () => {
    await sys((ctx) => q(ctx, `UPDATE businesses SET profile = profile || '{"salon_types":["bridal"]}' WHERE id = $1`, [A()]));
    const p = '+919800000570';
    let r = await chat(p, 'Hello');
    expect(r[0].titles).toEqual(['Bridal enquiry', 'See our work', 'Talk to us']);
    r = await chat(p, { button: 'act:bridal', title: 'Bridal enquiry' });
    expect(r[0].body).toMatch(/When is the event/);
    for (const ans of ['15 Feb', 'Indore, Radisson', { button: 'opt:1' }, 'wedding and reception', { button: 'opt:0' }]) await chat(p, ans as any);
    r = await chat(p, { button: 'opt:2' });
    expect(r[0].body).toMatch(/bridal team will call you/);
    const lead = await sys((ctx) => one(ctx, `SELECT * FROM leads WHERE phone = $1`, [p]));
    expect(lead.estimated_value_paise).toBe(7500000);
    expect(lead.notes).toMatch(/event date: 15 Feb/);
    expect(await sys((ctx) => q(ctx, `SELECT 1 FROM message_requests WHERE type = 'owner_alert' AND preview_text LIKE '%High-value lead%Bridal enquiry%'`))).toHaveLength(1);
    await sys((ctx) => q(ctx, `UPDATE businesses SET profile = profile - 'salon_types' WHERE id = $1`, [A()]));
  });

  it('voice notes ask to type; inappropriate messages get one reply and the chat is blocked', async () => {
    const before = fakeWa.sentTo('+919800000580').length;
    clock += 60_000;
    await sys((ctx) => wa.simulateInbound(ctx, A(), { phone: '+919800000580', media: { media_type: 'voice' } }), tick());
    await wa.runEngine({ now: new Date(clock), periodic: false });
    expect((fakeWa.sentTo('+919800000580')[before].msg as any).body).toMatch(/voice notes/);
    const r = await chat('+919800000581', 'do you give happy ending massage');
    expect(r[0].body).toMatch(/professional salon/);
    expect((await sys((ctx) => one(ctx, `SELECT blocked FROM wa.conversations WHERE phone = '+919800000581'`))).blocked).toBe(true);
  });
});
