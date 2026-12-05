import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCustomer, enqueueMessage, setFlag, updateAgencySettings, one, q, SYSTEM, withTx, wa, type Ctx } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';
import { CS, fixtureFetcher } from './fixtures/chatsync.ts';

const { ChatSyncProvider, ProviderError, fakeWa, signFakeWebhook } = wa;
const T0 = new Date('2026-12-04T06:00:00Z'); // 11:30 IST
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let w: Awaited<ReturnType<typeof makeWorld>>;

const csNumber = { id: 'n1', provider: 'chatsync' as const, phone_number_id: '1122334455', display_phone: '+919000000000', api_key_ref: 'CS_TEST_KEY', webhook_secret_ref: 'CS_TEST_HOOK', coexistence: false, mode: 'B' as const };
const env = { CS_TEST_KEY: 'cs_live_secret', CS_TEST_HOOK: 'hook-secret' } as any;

describe('ChatSync adapter (recorded responses)', () => {
  it('sends text with Bearer + Accept headers, digits-only phone, and reads wa_message_id', async () => {
    const { fetcher, calls } = fixtureFetcher({ '/whatsapp/send': CS.sendOk });
    const p = new ChatSyncProvider(fetcher, env);
    const r = await p.send(csNumber, { kind: 'text', to: '+919800000001', body: 'Hello', client_id: 'x' });
    expect(r.provider_message_id).toBe(CS.sendOk.body.wa_message_id);
    expect(calls[0].headers.authorization).toBe('Bearer cs_live_secret');
    expect(calls[0].headers.accept).toBe('application/json');
    expect(calls[0].body).toContain('phone_number=919800000001');
    expect(calls[0].body).toContain('phone_number_id=1122334455');
    expect(calls[0].body).not.toContain('apiToken');
    expect(calls[0].url).not.toContain('cs_live_secret');
  });
  it('maps HTTP-200 status "0" failures, 401, and the HTML login redirect', async () => {
    const cases: [any, string][] = [[CS.sendOutsideWindow, 'window_closed'], [CS.notAllowedEndpoint, 'auth'], [CS.unauthenticated, 'auth'], [CS.loginRedirect, 'auth'], [CS.healthyEcosystem, 'marketing_refused'], [CS.accountNotFound, 'auth']];
    for (const [fx, code] of cases) {
      const p = new ChatSyncProvider(fixtureFetcher({ '/whatsapp/send': fx }).fetcher, env);
      const err = await p.send(csNumber, { kind: 'text', to: '+919800000001', body: 'x', client_id: 'x' }).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.code).toBe(code);
    }
  });
  it('refuses a missing key without calling, and never puts the key in errors', async () => {
    const { fetcher, calls } = fixtureFetcher({});
    const err = await new ChatSyncProvider(fetcher, {} as any).send(csNumber, { kind: 'text', to: '+919800000001', body: 'x', client_id: 'x' }).catch((e) => e);
    expect(err.code).toBe('auth');
    expect(calls).toHaveLength(0);
  });
  it('limits buttons to 3 and sends them as JSON; template variables as templateVariable-name-position', async () => {
    const { fetcher, calls } = fixtureFetcher({ '/whatsapp/send/interactive-buttons': CS.buttonsOk, '/whatsapp/send/template': CS.templateSendOk });
    const p = new ChatSyncProvider(fetcher, env);
    const four = [1, 2, 3, 4].map((i) => ({ id: `b${i}`, title: `B${i}` }));
    expect((await p.send(csNumber, { kind: 'buttons', to: '+919800000001', body: 'Pick', buttons: four, client_id: 'x' }).catch((e) => e)).code).toBe('invalid_request');
    await p.send(csNumber, { kind: 'buttons', to: '+919800000001', body: 'Pick', buttons: four.slice(0, 3), client_id: 'x' });
    expect(decodeURIComponent(calls[0].body!)).toContain('"id":"b1","title":"B1"');
    await p.send(csNumber, { kind: 'template', to: '+919800000001', template: { provider_id: '184', name: 'vs_booking_reminder_v1', variables: [{ name: 'name', position: 1, value: 'Riya' }, { name: 'time', position: 2, value: '5 pm' }] }, client_id: 'y' });
    const tb = new URLSearchParams(calls[1].body!);
    expect(tb.get('template_id')).toBe('184');
    expect(tb.get('templateVariable-name-1')).toBe('Riya');
    expect(tb.get('templateVariable-time-2')).toBe('5 pm');
    const empty = await p.send(csNumber, { kind: 'template', to: '+919800000001', template: { provider_id: '184', name: 't', variables: [{ name: 'name', position: 1, value: '' }] }, client_id: 'z' }).catch((e) => e);
    expect(empty.code).toBe('invalid_request');
    const spaced = await p.send(csNumber, { kind: 'template', to: '+919800000001', template: { provider_id: '184', name: 't', variables: [{ name: 'link', position: 1, value: 'a b', button: true }] }, client_id: 'z' }).catch((e) => e);
    expect(spaced.code).toBe('invalid_request');
  });
  it('creates templates as JSON with #!var!# placeholders and keeps both ids', async () => {
    const { fetcher, calls } = fixtureFetcher({ '/whatsapp/template/create': [CS.templateCreateOk, CS.templateNameExists], '/whatsapp/template/status': [CS.templateStatusApproved, CS.templateStatusRejected] });
    const p = new ChatSyncProvider(fetcher, env);
    const c = await p.createTemplate(csNumber, { name: 'vs_booking_reminder_v1', category: 'UTILITY', language: 'en', body: 'Hi {{name}}, {{services}} at {{time}} today. See you soon.', buttons: [{ type: 'quick_reply', text: 'Confirm' }] });
    expect(c).toMatchObject({ provider_id: '184', meta_id: '129847192847192', variable_order: ['name', 'services', 'time'] });
    const sent = JSON.parse(calls[0].body!);
    expect(sent.body_text).toBe('Hi #!name!#, #!services!# at #!time!# today. See you soon.');
    expect(calls[0].headers['content-type']).toBe('application/json');
    expect((await p.createTemplate(csNumber, { name: 'vs_booking_reminder_v1', category: 'UTILITY', language: 'en', body: 'x' }).catch((e) => e)).message).toContain('already exists');
    expect(await p.templateStatus(csNumber, '129847192847192')).toEqual({ status: 'APPROVED', quality: 'UNKNOWN', rejected_reason: null });
    expect(await p.templateStatus(csNumber, '129847192847193')).toMatchObject({ status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' });
  });
  it('drops template_json (it can hold the WhatsApp access token)', async () => {
    const p = new ChatSyncProvider(fixtureFetcher({ '/whatsapp/get/template/list': CS.templateList }).fetcher, env);
    const list = await p.listTemplates(csNumber);
    expect(list[0]).toEqual({ provider_id: '48', meta_id: '437509121867805', name: 'vs_booking_reminder_v1', status: 'Approved' });
    expect(JSON.stringify(list)).not.toContain('SECRET');
  });
  it('catalog sync "not found" with status 1 and order status boolean false are failures', async () => {
    const p = new ChatSyncProvider(fixtureFetcher({ '/whatsapp/catalog/sync': [CS.catalogNotFound, CS.catalogSyncOk], '/whatsapp/catalog/order/status-change': CS.orderNotFound }).fetcher, env);
    expect((await p.catalogSync(csNumber, '999').catch((e) => e)).message).toBe('Catalog not found');
    expect(await p.catalogSync(csNumber, '1')).toMatchObject({ ok: true });
    expect((await p.updateOrderStatus(csNumber, 'X', 'Completed').catch((e) => e)).message).toBe('Order not found');
  });
  it('reads message status, account info, and pauses provider automation', async () => {
    const { fetcher, calls } = fixtureFetcher({ '/whatsapp/get/message-status': [CS.messageStatusRead, CS.messageStatusFailed], '/user/myInfo': CS.myInfo, '/whatsapp/subscriber/chat/automation-status': CS.automationPaused });
    const p = new ChatSyncProvider(fetcher, env);
    expect(await p.messageStatus(csNumber, 'wamid.1')).toEqual({ status: 'read', error: null });
    expect(await p.messageStatus(csNumber, 'wamid.2')).toEqual({ status: 'failed', error: 'Message undeliverable' });
    expect(calls[0].method).toBe('GET');
    expect(await p.accountInfo(csNumber)).toMatchObject({ subscribers_used: 812, subscribers_limit: 1000, credits_left: null, plan: 'Trial', expires_at: '2026-12-11T18:30:00.000Z', numbers: [{ phone_number_id: '1122334455' }] });
    await p.pauseAutomation(csNumber, '+919800000001');
    expect(calls[3].body).toContain('bot_status=0');
    expect(calls[3].body).toContain('ai_agent_status=0');
  });
  it('recovery poller pages by page number and parses message_content webhooks', async () => {
    const { fetcher, calls } = fixtureFetcher({ '/whatsapp/subscriber/list': CS.subscriberListPage1, '/whatsapp/get/conversation': [CS.conversation101, CS.conversationOld, CS.conversationOld, CS.conversationOld] });
    const p = new ChatSyncProvider(fetcher, env);
    const evs = await p.pollInbound(csNumber, new Date('2026-12-04T00:00:00Z'));
    expect(new URL(calls[0].url).searchParams.get('offset')).toBe('1');
    expect(new URL(calls[0].url).searchParams.get('orderBy')).toBe('1');
    expect(evs).toHaveLength(1);
    // the "BD.…" contact (no phone) is skipped; after 3 quiet conversations the walk stops (105 never fetched)
    const convCalls = calls.filter((c) => c.url.includes('/get/conversation')).map((c) => new URL(c.url).searchParams.get('phone_number'));
    expect(convCalls).toEqual(['919800000101', '919800000102', '919800000103', '919800000104']);
    expect(calls.filter((c) => c.url.includes('/subscriber/list'))).toHaveLength(1);
    expect(evs[0]).toMatchObject({ type: 'message', from: '+919800000101', name: 'Riya', message: { kind: 'text', text: 'Hi, is the salon open today?' } });
  });
  it('webhook: signature required; Meta-shaped messages, echoes and statuses are normalised', () => {
    const p = new ChatSyncProvider(fetch, env);
    const body = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: {
      messages: [{ id: 'wamid.IN1', from: '919800000001', timestamp: '1764828000', type: 'interactive', interactive: { button_reply: { id: 'act:confirm:b1', title: 'Confirm' } }, context: { id: 'wamid.OUT1' } }],
      message_echoes: [{ id: 'wamid.ECHO1', to: '919800000001', timestamp: '1764828001', type: 'text', text: { body: 'Sure, see you!' } }],
      statuses: [{ id: 'wamid.OUT1', status: 'failed', timestamp: '1764828002', errors: [{ code: 131049, title: 'healthy ecosystem' }] }],
    } }] }] });
    const crypto = require('node:crypto');
    const sig = crypto.createHmac('sha256', 'hook-secret').update(body).digest('hex');
    expect(p.verifyWebhook(csNumber, body, { 'x-chatsync-signature': sig })).toBe(true);
    expect(p.verifyWebhook(csNumber, body, { 'x-chatsync-signature': 'bad' })).toBe(false);
    expect(p.verifyWebhook({ ...csNumber, webhook_secret_ref: null }, body, { 'x-chatsync-signature': sig })).toBe(false);
    const evs = p.parseWebhook(csNumber, body);
    expect(evs.map((e) => e.type)).toEqual(['message', 'echo', 'status']);
    expect(evs[0]).toMatchObject({ message: { kind: 'button', id: 'act:confirm:b1' }, reply_to: 'wamid.OUT1' });
    expect(evs[2]).toMatchObject({ status: 'failed', error_code: 'marketing_refused' });
  });
  it('ChatSync flat webhooks (help.chatsyncs.com/docs/webhooks): URL token, incoming, status, outgoing, conversation, arrays', () => {
    const p = new ChatSyncProvider(fetch, env);
    const common = { whatsapp_bot_name: 'Glamour', whatsapp_bot_id: 419957, subscriber_id: '919800000001-419957', label_names: '', first_name: 'Riya', chat_id: '919800000001', whatsapp_bot_username: '+91 90000 00000' };
    const body = JSON.stringify({ ...common, wa_message_id: 'wamid.HBgIN1', user_message: 'Hi', custom_fields: { Phone_Number: '919800000001', custom_fields: { city: 'Mumbai' } } });
    expect(p.verifyWebhook(csNumber, body, { 'x-vs-url-token': 'hook-secret' })).toBe(true);
    expect(p.verifyWebhook(csNumber, body, { 'x-vs-url-token': 'hook-secreT' })).toBe(false);
    expect(p.verifyWebhook(csNumber, body, {})).toBe(false);
    expect(p.verifyWebhook({ ...csNumber, webhook_secret_ref: null }, body, { 'x-vs-url-token': 'hook-secret' })).toBe(false);
    expect(p.parseWebhook(csNumber, body)).toEqual([expect.objectContaining({ type: 'message', event_id: 'wamid.HBgIN1', from: '+919800000001', name: 'Riya', message: { kind: 'text', text: 'Hi' } })]);
    const status = { ...common, wa_message_id: 'wamid.HBgOUT1', webhook_type: 'message_status_change', message_status: 'failed', status_time: '2026-12-04 11:30:05', failed_reason: '(#131026) Message Undeliverable' };
    const [st] = p.parseWebhook(csNumber, JSON.stringify(status));
    expect(st).toMatchObject({ type: 'status', event_id: 'st:wamid.HBgOUT1:failed', provider_message_id: 'wamid.HBgOUT1', status: 'failed', error_code: 'not_on_whatsapp', at: '2026-12-04T06:00:05.000Z' });
    const evs = p.parseWebhook(csNumber, JSON.stringify([
      { ...common, wa_message_id: 'wamid.HBgOUT2' }, // outgoing: no text, no user_message
      { ...common, wa_message_id: '', label_names: '', event: 'conversation.resolved', action: 'resolved', action_status: '1', agent_name: 'Asha', changed_at: '2026-12-04 11:31:00' },
      { ...common, chat_id: 'BD.2035698430387918', wa_message_id: 'wamid.HBgX', user_message: 'from a contact without a phone' },
      { ...status, message_status: 'read', failed_reason: null },
    ]));
    expect(evs.map((e) => e.type)).toEqual(['echo', 'status']);
    expect(evs[0]).toMatchObject({ event_id: 'echo:wamid.HBgOUT2', to: '+919800000001', provider_message_id: 'wamid.HBgOUT2' });
    expect(evs[1]).toMatchObject({ status: 'read', error_code: null });
  });
});

// Real ChatSync payloads captured with scripts/chatsync-capture.ts (redacted). Runs once the file exists.
const captured = new URL('./fixtures/chatsync-captured.json', import.meta.url);
describe.skipIf(!existsSync(captured))('captured ChatSync webhooks', () => {
  it('every field is known and every body is understood or deliberately ignored', () => {
    const p = new ChatSyncProvider(fetch, env);
    for (const f of JSON.parse(readFileSync(captured, 'utf8'))) {
      const raw = typeof f.body === 'string' ? f.body : JSON.stringify(f.body);
      const look = p.inspectWebhook(raw);
      expect(look.unknown_fields, `#${f.n} ${f.shape}`).toEqual([]);
      expect(p.parseWebhook(csNumber, raw).length > 0 || look.ignorable, `#${f.n} ${f.shape}`).toBe(true);
    }
  });
});

describe('engine with the fake provider', () => {
  let shared: string;
  const A = () => w.a.id; // premium → own number (Mode B)
  const B = () => w.b.id; // basic → shared number (Mode A)
  beforeAll(async () => {
    await resetDb();
    w = await makeWorld();
    const r = await sys((ctx) => wa.setupFakeWhatsApp(ctx), T0);
    shared = r.shared_number_id;
    // hold-outs are tested in wa7; here every marketing message must be attempted
    await sys((ctx) => setFlag(ctx, { type: 'platform', key: '*' }, 'whatsapp.holdout', false));
  });
  beforeEach(() => { fakeWa.sent = []; fakeWa.failures.clear(); });

  const customer = (bid: string, name: string, phone: string, consent: 'opted_in' | 'unknown' = 'opted_in') => sys((ctx) => createCustomer(ctx, bid, { name, phone, consent, force: true } as any), T0);
  const run = (now: Date) => wa.runEngine({ now, periodic: false });
  const inbound = async (bid: string, phone: string, text: string, now: Date, extra: Record<string, unknown> = {}) => {
    await sys((ctx) => wa.simulateInbound(ctx, bid, { phone, text, ...extra }), now);
    return run(now);
  };
  const outFor = (bid: string, phone: string) => sys((ctx: Ctx) => q(ctx, `SELECT m.* FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.business_id = $1 AND c.phone = $2 AND m.direction = 'out' ORDER BY m.created_at`, [bid, phone]));

  it('outbox message with the window closed goes as an approved utility template and reports back to core', async () => {
    const c = await customer(A(), 'Riya', '9800000201');
    const r = await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'booking_confirmation', data: { services: 'Haircut', when: 'Sat 5 pm', booking_id: 'bk1' } }), T0);
    expect(r.queued).toBe(true);
    const res: any = await run(at(1));
    expect(res.queue).toMatchObject({ sent_utility: 1 });
    const [m] = await outFor(A(), '+919800000201');
    expect(m).toMatchObject({ status: 'sent', category: 'utility', cost_paise: 12, template_name: 'vs_booking_confirmation_v1' });
    const sent = fakeWa.lastTo('+919800000201')!;
    expect(sent.msg.kind).toBe('template');
    expect((sent.msg as any).template.variables.map((v: any) => v.name)).toEqual(['name', 'services', 'when']);
    const core = await sys((ctx) => one(ctx, 'SELECT status FROM message_requests WHERE id = $1', [(r as any).message.id]));
    expect(core.status).toBe('sent');
  });

  it('after the customer writes, the same kind of message goes free-form with buttons (cost 0)', async () => {
    const c = await customer(A(), 'Meera', '9800000202');
    await inbound(A(), '+919800000202', 'hello', at(2));
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'booking_reminder', data: { services: 'Facial', time: '5:00 pm', booking_id: 'bk2' } }), at(3));
    await run(at(3));
    const msgs = await outFor(A(), '+919800000202');
    const rem = msgs.find((m: any) => m.type === 'booking_reminder');
    expect(rem).toMatchObject({ status: 'sent', category: 'service', cost_paise: 0, kind: 'buttons' });
    expect(rem.body.startsWith('Glamour Studio:')).toBe(false); // Mode B: no salon prefix
    const sent = fakeWa.sentTo('+919800000202').find((s) => s.msg.kind === 'buttons' && (s.msg as any).buttons[0].id.startsWith('act:confirm'))!;
    expect((sent.msg as any).buttons.map((b: any) => b.id)).toEqual(['act:confirm:bk2', 'act:reschedule:bk2', 'act:cancel:bk2']);
  });

  it('Mode A names the salon and uses the shared number and its _a templates', async () => {
    const c = await customer(B(), 'Kabir', '9800000203');
    await sys((ctx) => enqueueMessage(ctx, { business_id: B(), customer_id: c.id, type: 'booking_confirmation', data: { services: 'Beard', when: 'Sun 11 am' } }), at(4));
    await run(at(4));
    const [m] = await outFor(B(), '+919800000203');
    expect(m).toMatchObject({ status: 'sent', template_name: 'vs_booking_confirmation_v1_a', number_id: shared });
    const sent = fakeWa.lastTo('+919800000203')!;
    expect((sent.msg as any).template.variables[0]).toMatchObject({ name: 'business', value: 'Hair Hub' });
    await inbound(B(), '+919800000203', 'thanks', at(5));
    await sys((ctx) => enqueueMessage(ctx, { business_id: B(), customer_id: c.id, type: 'card_link', data: {}, links: { card_url: 'https://x/c' } }), at(6));
    await run(at(6));
    const last = (await outFor(B(), '+919800000203')).pop();
    expect(last.body.startsWith('Hair Hub:')).toBe(true);
  });

  it('a template with an empty variable is never sent (ChatSync would deliver "-")', async () => {
    const c = await customer(A(), 'Nina', '9800000204');
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'booking_confirmation', data: { services: 'Spa' } }), at(7));
    await run(at(7));
    const [m] = await outFor(A(), '+919800000204');
    expect(m).toMatchObject({ status: 'failed', error_code: 'missing_variable' });
    expect(fakeWa.sentTo('+919800000204')).toHaveLength(0);
  });

  it('STOP opts out in core within the same pass; START opts back in; band karo works too', async () => {
    const c = await customer(A(), 'Sana', '9800000205');
    await inbound(A(), '+919800000205', 'STOP', at(8));
    expect((await sys((ctx) => one(ctx, 'SELECT whatsapp_consent FROM customers WHERE id = $1', [c.id]))).whatsapp_consent).toBe('opted_out');
    expect(fakeWa.lastTo('+919800000205')!.msg).toMatchObject({ kind: 'text' });
    await inbound(A(), '+919800000205', 'start', at(9));
    expect((await sys((ctx) => one(ctx, 'SELECT whatsapp_consent FROM customers WHERE id = $1', [c.id]))).whatsapp_consent).toBe('opted_in');
    await inbound(A(), '+919800000205', 'band karo', at(10));
    expect((await sys((ctx) => one(ctx, 'SELECT whatsapp_consent FROM customers WHERE id = $1', [c.id]))).whatsapp_consent).toBe('opted_out');
  });

  it('webhook: signature checked, duplicates ignored, coexistence echo pauses the bot, statuses reach core', async () => {
    const c = await customer(A(), 'Tara', '9800000206');
    const own = (await sys((ctx) => wa.numberForBusiness(ctx, A())))!;
    const ev = [{ type: 'message', event_id: 'wamid.DUP1', from: '919800000206', at: at(11).toISOString(), message: { kind: 'text', text: 'Hi' } }];
    const body = JSON.stringify(ev);
    await expect(wa.receiveWebhook(own.id, body, { 'x-fake-signature': 'nope' }, at(11))).rejects.toThrow(/signature/);
    expect(await wa.receiveWebhook(own.id, body, { 'x-fake-signature': signFakeWebhook(body) }, at(11))).toEqual({ accepted: 1, duplicates: 0 });
    expect(await wa.receiveWebhook(own.id, body, { 'x-fake-signature': signFakeWebhook(body) }, at(11))).toEqual({ accepted: 0, duplicates: 1 });
    await run(at(11));
    const echo = JSON.stringify([{ type: 'echo', event_id: 'echo:1', to: '919800000206', at: at(12).toISOString(), body: 'Owner here, yes we are open', provider_message_id: 'wamid.E1' }]);
    await wa.receiveWebhook(own.id, echo, { 'x-fake-signature': signFakeWebhook(echo) }, at(12));
    await run(at(12));
    const conv = await sys((ctx) => one(ctx, 'SELECT * FROM wa.conversations WHERE business_id = $1 AND phone = $2', [A(), '+919800000206']));
    expect(new Date(conv.bot_paused_until).getTime()).toBe(at(12).getTime() + 12 * 3600_000);
    const msgs = await sys((ctx) => q(ctx, 'SELECT direction, source, body FROM wa.messages WHERE conversation_id = $1 ORDER BY created_at', [conv.id]));
    expect(msgs.filter((m: any) => m.direction === 'in')).toHaveLength(1);
    expect(msgs.find((m: any) => m.source === 'phone')?.body).toContain('Owner here');
    // statuses
    const r = await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'card_link', data: {}, links: { card_url: 'https://x/c' } }), at(13));
    await run(at(13));
    const out = (await outFor(A(), '+919800000206')).pop();
    const st = JSON.stringify([{ type: 'status', event_id: 'st1', provider_message_id: out.provider_message_id, status: 'read', at: at(14).toISOString() }]);
    await wa.receiveWebhook(own.id, st, { 'x-fake-signature': signFakeWebhook(st) }, at(14));
    await run(at(14));
    expect((await sys((ctx) => one(ctx, 'SELECT status FROM message_requests WHERE id = $1', [(r as any).message.id]))).status).toBe('read');
  });

  it('temporary failures retry with backoff; not-on-WhatsApp fails at once and marks the phone', async () => {
    const c = await customer(A(), 'Uma', '9800000207');
    fakeWa.failNext('+919800000207', 'temporary', 'temporary');
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'card_link', data: {}, links: { card_url: 'u' } }), at(15));
    await run(at(15));
    let [m] = await outFor(A(), '+919800000207');
    expect(m).toMatchObject({ status: 'queued', attempts: 1, error_code: 'temporary' });
    await run(at(16)); // 1 min later: second failure
    await run(at(17)); // too early (5 min backoff)
    [m] = await outFor(A(), '+919800000207');
    expect(m.attempts).toBe(2);
    await run(at(22));
    [m] = await outFor(A(), '+919800000207');
    expect(m.status).toBe('sent');
    const d = await customer(A(), 'Vani', '9800000208');
    fakeWa.failNext('+919800000208', 'not_on_whatsapp');
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: d.id, type: 'card_link', data: {}, links: { card_url: 'u' } }), at(23));
    await run(at(23));
    expect((await outFor(A(), '+919800000208'))[0]).toMatchObject({ status: 'failed', error_code: 'not_on_whatsapp' });
    expect((await sys((ctx) => one(ctx, 'SELECT not_on_whatsapp FROM wa.conversations WHERE business_id = $1 AND phone = $2', [A(), '+919800000208']))).not_on_whatsapp).toBe(true);
  });

  it('a broken provider account (expired plan, revoked key, number not connected) holds messages back and alerts ops', async () => {
    const c = await customer(A(), 'Ira', '9800000231');
    fakeWa.failNext('+919800000231', 'auth');
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'card_link', data: {}, links: { card_url: 'u' } }), at(30));
    await run(at(30));
    let [m] = await outFor(A(), '+919800000231');
    expect(m).toMatchObject({ status: 'queued', attempts: 1, error_code: 'auth' });
    const ops = await sys((ctx) => wa.opsQueue(ctx, w.agency.id), at(30));
    expect(ops.find((i: any) => i.kind === 'provider_account')).toMatchObject({ priority: 1, business_id: A() });
    await run(at(31)); // fixed: the retry goes through
    [m] = await outFor(A(), '+919800000231');
    expect(m.status).toBe('sent');
  });

  it('marketing refused by Meta is recorded, not retried', async () => {
    const c = await customer(A(), 'Wafa', '9800000209');
    fakeWa.failNext('+919800000209', 'marketing_refused');
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'campaign', campaign_id: null, data: { message: 'Diwali glow 20% off on bills over ₹1,500' }, links: { book_url: 'https://x/b' } }), at(30));
    await run(at(30));
    const [m] = await outFor(A(), '+919800000209');
    expect(m).toMatchObject({ status: 'failed', error_code: 'marketing_refused', attempts: 1 });
  });

  it('Mode A routing: reply context, then recent outbound, otherwise ask which salon', async () => {
    // a third Mode A salon that also knows this phone
    const third = await sys(async (ctx) => (await import('../src/index.ts')).createBusiness(ctx, { agency_id: w.agency.id, name: 'Zen Spa', plan: 'basic' }), T0);
    await customer(B(), 'Lata', '9800000210');
    await customer(third.id, 'Lata', '9800000210');
    await sys((ctx) => wa.simulateInbound(ctx, B(), { phone: '+919800000210', text: 'Is Sunday open?' }), at(40));
    await run(at(40));
    const ask = fakeWa.lastTo('+919800000210')!;
    expect((ask.msg as any).body).toContain('Which one is this about?');
    expect((ask.msg as any).buttons.map((b: any) => b.title)).toEqual(['Hair Hub', 'Zen Spa']); // a tap, not "reply with the number"
    await sys((ctx) => wa.simulateInbound(ctx, B(), { phone: '+919800000210', button_id: `route:${third.id}`, button_title: 'Zen Spa' }), at(41));
    await run(at(41));
    const zenConv = await sys((ctx) => one(ctx, 'SELECT * FROM wa.conversations WHERE business_id = $1 AND phone = $2', [third.id, '+919800000210']));
    const lastIn = await sys((ctx) => one(ctx, `SELECT body FROM wa.messages WHERE conversation_id = $1 AND direction = 'in' ORDER BY created_at DESC LIMIT 1`, [zenConv.id]));
    expect(lastIn.body).toBe('Is Sunday open?');
  });

  it('quality red stops marketing; yellow halves marketing throughput', async () => {
    const own = (await sys((ctx) => wa.numberForBusiness(ctx, A())))!;
    await sys((ctx) => updateAgencySettings(ctx, w.agency.id, { alert_phone: '9811111111' }));
    await sys((ctx) => wa.setNumberQuality(ctx, own.id, 'RED'), at(50));
    const c = await customer(A(), 'Xena', '9800000211');
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'campaign', data: { message: 'Hello' }, links: { book_url: 'u' } }), at(50));
    await run(at(50));
    expect((await outFor(A(), '+919800000211'))[0]).toMatchObject({ status: 'failed', error_code: 'quality_red' });
    const alert = await sys((ctx) => one(ctx, `SELECT * FROM message_requests WHERE recipient = 'agency' AND preview_text LIKE '%quality is RED%'`));
    expect(alert).toBeTruthy();
    await sys((ctx) => wa.setNumberQuality(ctx, own.id, 'YELLOW'), at(51));
    const n = await sys((ctx) => wa.getNumber(ctx, own.id));
    expect(wa.marketingPerMinute(n, at(51))).toBe(Math.floor(n.per_minute / 2));
    await sys((ctx) => wa.setNumberQuality(ctx, own.id, 'GREEN'), at(52));
  });

  it('ChatSync number end to end: URL token, button tap sent as text is matched back, own sends are not echoes', async () => {
    const own = (await sys((ctx) => wa.numberForBusiness(ctx, A())))!;
    const cs = new ChatSyncProvider(fetch, env);
    // sends go to the fake; webhooks are read the ChatSync way (the fake still opens its window on a customer message)
    class CsOverFake extends wa.FakeProvider {
      verifyWebhook = cs.verifyWebhook.bind(cs);
      parseWebhook = (n: any, raw: string) => { const evs = cs.parseWebhook(n, raw); for (const e of evs) if (e.type === 'message') fakeWa.noteInbound(n.id, e.from, new Date(e.at)); return evs; };
    }
    wa.setProviderOverride((n) => (n.provider === 'chatsync' ? new CsOverFake() : null));
    await sys((ctx) => q(ctx, `UPDATE wa.numbers SET provider = 'chatsync', webhook_secret_ref = 'CS_TEST_HOOK' WHERE id = $1`, [own.id]));
    process.env.CS_TEST_HOOK = 'hook-secret';
    try {
      const phone = '+919800000299';
      const flat = (o: Record<string, unknown>) => JSON.stringify({ whatsapp_bot_id: 419957, subscriber_id: `919800000299-419957`, first_name: 'Kavya', chat_id: '919800000299', status_time: '2026-12-04 12:30:00', ...o });
      const send = async (body: string, now: Date) => { await wa.receiveWebhook(own.id, body, { 'x-vs-url-token': 'hook-secret' }, now); await run(now); };
      await expect(wa.receiveWebhook(own.id, flat({ wa_message_id: 'wamid.K0', user_message: 'hi' }), {}, at(60))).rejects.toThrow(/signature/);
      await send(flat({ wa_message_id: 'wamid.K1', user_message: 'hi' }), at(60));
      const outs = await outFor(A(), phone);
      const withButtons = [...outs].reverse().find((m: any) => m.payload?.render?.kind === 'buttons');
      expect(withButtons, 'the bot greets with buttons').toBeTruthy();
      const btn = withButtons.payload.render.buttons[0];
      // ChatSync reports our own send as an "outgoing message": not an echo, the bot is not paused
      await send(flat({ wa_message_id: withButtons.provider_message_id }), at(61));
      let conv = await sys((ctx) => one(ctx, 'SELECT * FROM wa.conversations WHERE business_id = $1 AND phone = $2', [A(), phone]));
      expect(conv.bot_paused_until).toBeNull();
      // the tap arrives as plain text (the title): matched back to the button id
      await send(flat({ wa_message_id: 'wamid.K2', user_message: btn.title }), at(62));
      const tap = await sys((ctx) => one(ctx, `SELECT kind, payload FROM wa.messages WHERE provider_message_id = 'wamid.K2'`));
      expect(tap.kind).toBe('button');
      expect(tap.payload.message).toEqual({ kind: 'button', id: btn.id, title: btn.title });
      // status for our message
      await send(flat({ wa_message_id: withButtons.provider_message_id, webhook_type: 'message_status_change', message_status: 'read', status_time: '2026-12-04 12:33:00' }), at(63));
      expect((await sys((ctx) => one(ctx, 'SELECT status FROM wa.messages WHERE id = $1', [withButtons.id]))).status).toBe('read');
      // a message sent from the ChatSync inbox or the phone (unknown id) pauses the bot
      await send(flat({ wa_message_id: 'wamid.FROMPHONE' }), at(64));
      conv = await sys((ctx) => one(ctx, 'SELECT * FROM wa.conversations WHERE business_id = $1 AND phone = $2', [A(), phone]));
      expect(conv.bot_paused_until).not.toBeNull();
    } finally {
      await sys((ctx) => q(ctx, `UPDATE wa.numbers SET provider = 'fake', webhook_secret_ref = NULL WHERE id = $1`, [own.id]));
      wa.setProviderOverride(null);
    }
  });

  it('webhook bodies we cannot fully read are kept raw (never lost), capture mode keeps everything, ops queue flags them', async () => {
    const own = (await sys((ctx) => wa.numberForBusiness(ctx, A())))!;
    const cs = new ChatSyncProvider(fetch, env);
    class CsOverFake extends wa.FakeProvider { verifyWebhook = cs.verifyWebhook.bind(cs); parseWebhook = cs.parseWebhook.bind(cs); inspectWebhook = cs.inspectWebhook.bind(cs); }
    wa.setProviderOverride((n) => (n.provider === 'chatsync' ? new CsOverFake() : null));
    await sys((ctx) => q(ctx, `UPDATE wa.numbers SET provider = 'chatsync', webhook_secret_ref = 'CS_TEST_HOOK' WHERE id = $1`, [own.id]));
    process.env.CS_TEST_HOOK = 'hook-secret';
    const hdr = { 'x-vs-url-token': 'hook-secret', 'content-type': 'application/json' };
    const base = { whatsapp_bot_id: 419957, subscriber_id: '919800000298-419957', first_name: 'Meera', chat_id: '919800000298' };
    try {
      // an image as ChatSync might send it: unknown fields → kept, and the text part still goes through
      const img = JSON.stringify({ ...base, wa_message_id: 'wamid.IMG1', user_message: '', message_type: 'image', media_url: 'https://cdn.example/x.jpg' });
      expect(await wa.receiveWebhook(own.id, img, hdr, at(70))).toMatchObject({ accepted: 1, captured: 'new_fields' });
      // unparseable: acknowledged (no retry storm) and kept
      expect(await wa.receiveWebhook(own.id, 'not json', hdr, at(70))).toEqual({ accepted: 0, duplicates: 0, captured: 'bad_payload' });
      // nothing recognised
      expect(await wa.receiveWebhook(own.id, '[1, 2]', hdr, at(70))).toMatchObject({ accepted: 0, captured: 'unrecognised' });
      // a conversation status change is known and deliberately ignored: not kept
      const conv = JSON.stringify({ ...base, wa_message_id: '', event: 'conversation.resolved', action: 'resolved', action_status: '1', agent_name: 'Asha', changed_at: '2026-12-04 12:40:00' });
      expect(await wa.receiveWebhook(own.id, conv, hdr, at(70))).toEqual({ accepted: 0, duplicates: 0 });
      // a plain, fully known message: not kept unless capture mode is on
      expect(await wa.receiveWebhook(own.id, JSON.stringify({ ...base, wa_message_id: 'wamid.T1', user_message: 'hello' }), hdr, at(70))).toEqual({ accepted: 1, duplicates: 0 });
      const owner = await actorOf(w.agencyUser.id); // number settings belong to the agency (flags.write)
      await withTx(owner, (ctx) => wa.setWebhookCapture(ctx, own.id, 30), { now: at(71) });
      expect(await wa.receiveWebhook(own.id, JSON.stringify({ ...base, wa_message_id: 'wamid.T2', user_message: 'hello again' }), hdr, at(72))).toMatchObject({ accepted: 1, captured: 'capture' });
      expect(await wa.receiveWebhook(own.id, JSON.stringify({ ...base, wa_message_id: 'wamid.T3', user_message: 'later' }), hdr, at(72 + 31))).toEqual({ accepted: 1, duplicates: 0 });
      await run(at(104));
      const caps = await withTx(owner, (ctx) => wa.listWebhookCaptures(ctx, own.id), { now: at(104) });
      expect(caps.map((c: any) => c.reason)).toEqual(['capture', 'unrecognised', 'bad_payload', 'new_fields']);
      expect(caps[3]).toMatchObject({ unknown_fields: ['media_url', 'message_type'], body: { media_url: 'https://cdn.example/x.jpg' }, parsed: [expect.objectContaining({ type: 'message' })] });
      // raw bodies hold customer data: not for salon staff (owner included)
      const rec = await actorOf(w.ownerA.user_id);
      await expect(withTx(rec, (ctx) => wa.listWebhookCaptures(ctx, own.id), { now: at(104) })).rejects.toThrow(/permission/);
      const ops = await sys((ctx) => wa.opsQueue(ctx, w.agency.id), at(104));
      expect(ops.find((i: any) => i.kind === 'webhook_unrecognised')?.summary).toMatch(/3 chatsync webhook bodies .*\(new fields: media_url, message_type\)/);
      expect(await sys((ctx) => wa.pruneWebhookCaptures(ctx), at(104 + 15 * 1440))).toEqual({ pruned: 4 });
    } finally {
      await sys((ctx) => q(ctx, `UPDATE wa.numbers SET provider = 'fake', webhook_secret_ref = NULL, capture_until = NULL WHERE id = $1`, [own.id]));
      wa.setProviderOverride(null);
    }
  });

  it('cost is logged per message from the price table', async () => {
    const rows = await sys((ctx) => q(ctx, `SELECT category, sum(cost_paise)::int AS paise, count(*)::int AS n FROM wa.messages WHERE status IN ('sent','delivered','read') GROUP BY 1`));
    const by = Object.fromEntries(rows.map((r: any) => [r.category, r]));
    expect(by.service.paise).toBe(0);
    expect(by.utility.paise).toBe(by.utility.n * 12);
  });
});
