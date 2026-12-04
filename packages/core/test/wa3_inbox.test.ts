import { beforeAll, describe, expect, it } from 'vitest';
import { actorForApiKey, createApiKey, createCustomer, one, q, setFlag, withTx, wa, type Actor } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let w: Awaited<ReturnType<typeof makeWorld>>;
let owner: Actor, rec: Actor;
const A = () => w.a.id;

const say = async (phone: string, text: string, now: Date) => { await sys((ctx) => wa.simulateInbound(ctx, A(), { phone, text }), now); await wa.runEngine({ now, periodic: false }); };
const convOf = (phone: string) => sys((ctx) => one(ctx, 'SELECT * FROM wa.conversations WHERE business_id = $1 AND phone = $2', [A(), phone]));

describe('shared inbox', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld(); await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    owner = await actorOf(w.ownerA.user_id); rec = await actorOf(w.recA.user_id, w.a.id);
    await sys((ctx) => createCustomer(ctx, A(), { name: 'Pooja', phone: '9800000401', consent: 'opted_in', force: true } as any));
  });

  it('lists conversations with unread counts and shows the window timer and customer panel', async () => {
    await say('+919800000401', 'Do you do keratin?', at(0));
    const list = await withTx(rec, (ctx) => wa.listConversations(ctx, A(), {}), { now: at(1) });
    const c = list.find((x: any) => x.phone === '+919800000401')!;
    expect(c).toMatchObject({ name: 'Pooja', window_open: true });
    expect(c.unread).toBeGreaterThan(0);
    const t = await withTx(rec, (ctx) => wa.getThread(ctx, A(), c.id), { now: at(60) });
    expect(t.window).toMatchObject({ open: true, reply_mode: 'free_form' });
    expect(t.window.minutes_left).toBe(23 * 60);
    expect(t.customer).toMatchObject({ name: 'Pooja', consent: 'opted_in' });
    expect(t.messages.some((m: any) => m.direction === 'in' && m.body === 'Do you do keratin?')).toBe(true);
  });

  it('a staff reply goes free-form, pauses the bot, and clears the waiting state', async () => {
    const c = await convOf('+919800000401');
    await withTx(rec, (ctx) => wa.replyToConversation(ctx, A(), c.id, { text: 'Yes! Keratin starts at ₹3,500.' }), { now: at(2) });
    await wa.runEngine({ now: at(2), periodic: false });
    expect(fakeWa.lastTo('+919800000401')!.msg).toMatchObject({ kind: 'text', body: 'Yes! Keratin starts at ₹3,500.' });
    const after = await convOf('+919800000401');
    expect(after.awaiting_reply_since).toBeNull();
    expect(after.first_response_at).toBeTruthy();
    expect(new Date(after.bot_paused_until).getTime()).toBe(at(2).getTime() + 12 * 3600_000);
    await withTx(rec, (ctx) => wa.handBack(ctx, A(), c.id));
    expect((await convOf('+919800000401')).bot_paused_until).toBeNull();
  });

  it('after the window closes a reply must be a template', async () => {
    const c = await convOf('+919800000401');
    await expect(withTx(rec, (ctx) => wa.replyToConversation(ctx, A(), c.id, { text: 'hello?' }), { now: at(25 * 60) })).rejects.toThrow(/template/);
    await withTx(rec, (ctx) => wa.replyToConversation(ctx, A(), c.id, { template_key: 'card_link', data: { card_url: 'https://x/c' } }), { now: at(25 * 60) });
    await wa.runEngine({ now: at(25 * 60), periodic: false });
    expect(fakeWa.lastTo('+919800000401')!.msg.kind).toBe('template');
  });

  it('"someone is replying" lock stops a second person unless forced', async () => {
    await say('+919800000401', 'One more thing', at(26 * 60));
    const c = await convOf('+919800000401');
    await withTx(owner, (ctx) => wa.lockConversation(ctx, A(), c.id), { now: at(26 * 60) });
    await expect(withTx(rec, (ctx) => wa.lockConversation(ctx, A(), c.id), { now: at(26 * 60 + 1) })).rejects.toThrow(/Asha Owner is replying/);
    await expect(withTx(rec, (ctx) => wa.replyToConversation(ctx, A(), c.id, { text: 'hi' }), { now: at(26 * 60 + 1) })).rejects.toThrow(/replying/);
    const t = await withTx(rec, (ctx) => wa.getThread(ctx, A(), c.id), { now: at(26 * 60 + 1) });
    expect(t.someone_replying).toBe('Asha Owner');
    await withTx(rec, (ctx) => wa.replyToConversation(ctx, A(), c.id, { text: 'hi', force: true }), { now: at(26 * 60 + 1) });
  });

  it('assign, labels, notes; private contacts are hidden from reception', async () => {
    const c = await convOf('+919800000401');
    await withTx(owner, (ctx) => wa.updateConversation(ctx, A(), c.id, { assigned_user_id: w.recA.user_id, labels_add: ['vip-lead'] }));
    await withTx(rec, (ctx) => wa.addNote(ctx, A(), c.id, 'Wants Saturday morning'));
    const mine = await withTx(rec, (ctx) => wa.listConversations(ctx, A(), { filter: 'mine' }));
    expect(mine.map((x: any) => x.id)).toContain(c.id);
    await say('+919800000499', 'Hi it is me, your cousin', at(27 * 60));
    const p = await convOf('+919800000499');
    await expect(withTx(rec, (ctx) => wa.updateConversation(ctx, A(), p.id, { private: true }))).rejects.toThrow(/owner/);
    await withTx(owner, (ctx) => wa.updateConversation(ctx, A(), p.id, { private: true }));
    expect((await withTx(rec, (ctx) => wa.listConversations(ctx, A(), {}))).some((x: any) => x.id === p.id)).toBe(false);
    expect((await withTx(owner, (ctx) => wa.listConversations(ctx, A(), {}))).some((x: any) => x.id === p.id)).toBe(true);
    await expect(withTx(rec, (ctx) => wa.getThread(ctx, A(), p.id))).rejects.toThrow(/not found/);
  });

  it('masked phones for reception when the salon switch is on', async () => {
    await sys((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'privacy.mask_phone_for_reception', true));
    const list = await withTx(rec, (ctx) => wa.listConversations(ctx, A(), {}));
    expect(list.every((x: any) => !x.phone.includes('98000004'))).toBe(true);
    await sys((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'privacy.mask_phone_for_reception', null));
  });

  it('handover → unanswered past the limit alerts the owner once', async () => {
    await say('+919800000402', 'I want to talk to the manager', at(30 * 60));
    const c = await convOf('+919800000402');
    await sys((ctx) => wa.requestHandover(ctx, c, 'customer asked for a person'), at(30 * 60));
    await sys((ctx) => wa.alertUnanswered(ctx), at(30 * 60 + 5));
    expect(await sys((ctx) => q(ctx, `SELECT 1 FROM message_requests WHERE type = 'owner_alert' AND preview_text LIKE '%waited 15+ minutes%'`))).toHaveLength(0);
    expect((await sys((ctx) => wa.alertUnanswered(ctx), at(30 * 60 + 16))).alerted).toBe(1);
    expect((await sys((ctx) => wa.alertUnanswered(ctx), at(30 * 60 + 30))).alerted).toBe(0);
    const needs = await withTx(rec, (ctx) => wa.listConversations(ctx, A(), { filter: 'needs_reply' }));
    expect(needs.map((x: any) => x.id)).toContain(c.id);
  });

  it('agent replies are off by default and labelled when allowed; Mode A inbox is read-only', async () => {
    const key = await sys((ctx) => createApiKey(ctx, { agency_id: w.agency.id, name: 'ops', kind: 'agent', permissions: ['write'] }));
    const agent = await actorForApiKey(key.token);
    const c = await convOf('+919800000402');
    await expect(withTx(agent, (ctx) => wa.replyToConversation(ctx, A(), c.id, { text: 'Hello' }), { now: at(30 * 60 + 20) })).rejects.toThrow(/agent_replies/);
    await sys((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'whatsapp.agent_replies', true));
    const m = await withTx(agent, (ctx) => wa.replyToConversation(ctx, A(), c.id, { text: 'The manager will call you in 10 minutes.' }), { now: at(30 * 60 + 20) });
    expect(m.source).toBe('agent');
    await sys((ctx) => createCustomer(ctx, w.b.id, { name: 'Ravi', phone: '9800000403', force: true } as any));
    await sys((ctx) => wa.simulateInbound(ctx, w.b.id, { phone: '+919800000403', text: 'hi' }));
    await wa.runEngine({ periodic: false });
    const bc = await sys((ctx) => one(ctx, 'SELECT id FROM wa.conversations WHERE business_id = $1', [w.b.id]));
    const ownerB = await actorOf(w.ownerB.user_id);
    await expect(withTx(ownerB, (ctx) => wa.replyToConversation(ctx, w.b.id, bc.id, { text: 'x' }))).rejects.toThrow(/Mode A/);
  });
});
