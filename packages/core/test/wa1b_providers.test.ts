import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createCustomer, enqueueMessage, one, q, wa } from '../src/index.ts';
import { makeWorld, resetDb, sys } from './helpers.ts';
import { fixtureFetcher } from './fixtures/chatsync.ts';

const { MetaCloudProvider, ProviderError, fakeWa } = wa;
const meta = { id: 'm1', provider: 'meta', phone_number_id: '106540352242922', account: '102290129340398', display_phone: '+919000000001', api_key_ref: 'META_TOKEN', webhook_secret_ref: 'META_APP_SECRET', coexistence: false, mode: 'B' as const };
const env = { META_TOKEN: 'EAAG-test-token', META_APP_SECRET: 'app-secret' } as any;
const ok = (body: unknown) => ({ status: 200, body });
const err = (status: number, code: number, message: string) => ({ status, body: { error: { message, type: 'OAuthException', code, fbtrace_id: 'x' } } });

describe('Meta Cloud API adapter (direct, no middleman)', () => {
  it('sends text, buttons and templates as Cloud API JSON with the access token', async () => {
    const { fetcher, calls } = fixtureFetcher({ '/v21.0/106540352242922/messages': [ok({ messages: [{ id: 'wamid.A' }] }), ok({ messages: [{ id: 'wamid.B' }] }), ok({ messages: [{ id: 'wamid.C' }] })] });
    const p = new MetaCloudProvider(fetcher as any, env);
    expect((await p.send(meta, { kind: 'text', to: '+919800000001', body: 'Hi', client_id: 'x' })).provider_message_id).toBe('wamid.A');
    expect(JSON.parse(calls[0].body!)).toMatchObject({ messaging_product: 'whatsapp', to: '919800000001', type: 'text', text: { body: 'Hi' } });
    expect(calls[0].headers.authorization).toBe('Bearer EAAG-test-token');
    await p.send(meta, { kind: 'buttons', to: '+919800000001', body: 'Pick', buttons: [{ id: 'act:confirm:b1', title: 'Confirm' }], client_id: 'y' });
    expect(JSON.parse(calls[1].body!).interactive.action.buttons[0]).toEqual({ type: 'reply', reply: { id: 'act:confirm:b1', title: 'Confirm' } });
    await p.send(meta, { kind: 'template', to: '+919800000001', template: { provider_id: '1', name: 'vs_booking_reminder_v1', variables: [{ name: 'time', position: 2, value: '5 pm' }, { name: 'name', position: 1, value: 'Riya' }] }, client_id: 'z' });
    expect(JSON.parse(calls[2].body!).template).toEqual({ name: 'vs_booking_reminder_v1', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Riya' }, { type: 'text', text: '5 pm' }] }] });
  });
  it('maps Meta error codes onto the same engine error codes as ChatSync', async () => {
    const cases: [any, string][] = [[err(400, 131047, 'Re-engagement message'), 'window_closed'], [err(400, 131049, 'healthy ecosystem'), 'marketing_refused'], [err(400, 131026, 'Message undeliverable'), 'not_on_whatsapp'],
      [err(401, 190, 'Invalid OAuth access token'), 'auth'], [err(429, 130429, 'Rate limit hit'), 'rate_limited'], [err(500, 131000, 'Something went wrong'), 'temporary'], [err(400, 132001, 'Template name does not exist'), 'template_not_found']];
    for (const [fx, code] of cases) {
      const e = await new MetaCloudProvider(fixtureFetcher({ '/v21.0/106540352242922/messages': fx }).fetcher as any, env).send(meta, { kind: 'text', to: '+919800000001', body: 'x', client_id: 'x' }).catch((x) => x);
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.code).toBe(code);
    }
  });
  it('creates templates on the WABA with positional variables and examples', async () => {
    const { fetcher, calls } = fixtureFetcher({ '/v21.0/102290129340398/message_templates': ok({ id: '594425479261596', status: 'PENDING', category: 'UTILITY' }), '/v21.0/594425479261596': ok({ status: 'APPROVED', quality_score: { score: 'GREEN' }, rejected_reason: 'NONE' }) });
    const p = new MetaCloudProvider(fetcher as any, env);
    const c = await p.createTemplate(meta, { name: 'vs_booking_reminder_v1', category: 'UTILITY', language: 'en', body: 'Hi {{name}}, {{services}} at {{time}} today. See you.', buttons: [{ type: 'quick_reply', text: 'Confirm' }] });
    expect(c).toMatchObject({ provider_id: '594425479261596', variable_order: ['name', 'services', 'time'] });
    const sent = JSON.parse(calls[0].body!);
    expect(sent.components[0]).toEqual({ type: 'BODY', text: 'Hi {{1}}, {{2}} at {{3}} today. See you.', example: { body_text: [['sample name', 'sample services', 'sample time']] } });
    expect(await p.templateStatus(meta, '594425479261596')).toEqual({ status: 'APPROVED', quality: 'GREEN', rejected_reason: null });
  });
  it('verifies X-Hub-Signature-256 with the app secret and parses the standard webhook', () => {
    const p = new MetaCloudProvider(fetch as any, env);
    const body = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { messages: [{ id: 'wamid.IN', from: '919800000001', timestamp: '1764828000', type: 'text', text: { body: 'hi' } }] } }] }] });
    const sig = 'sha256=' + crypto.createHmac('sha256', 'app-secret').update(body).digest('hex');
    expect(p.verifyWebhook(meta, body, { 'x-hub-signature-256': sig })).toBe(true);
    expect(p.verifyWebhook(meta, body, { 'x-hub-signature-256': 'sha256=00' })).toBe(false);
    expect(p.parseWebhook(meta, body)[0]).toMatchObject({ type: 'message', from: '+919800000001', message: { kind: 'text', text: 'hi' } });
  });
});

describe('switching provider without downtime', () => {
  let w: Awaited<ReturnType<typeof makeWorld>>;
  beforeAll(async () => { await resetDb(); w = await makeWorld(); await sys((ctx) => wa.setupFakeWhatsApp(ctx)); });

  it('lists providers and refuses unknown ones', async () => {
    expect(wa.providerNames()).toEqual(expect.arrayContaining(['fake', 'chatsync', 'meta']));
    await expect(sys((ctx) => wa.registerNumber(ctx, { business_id: w.a.id, mode: 'B', provider: 'nope', display_phone: '9000000077', phone_number_id: 'x' }))).rejects.toThrow(/Unknown provider/);
    await expect(sys((ctx) => wa.registerNumber(ctx, { business_id: w.a.id, mode: 'B', provider: 'meta', display_phone: '9000000077', phone_number_id: 'x' }))).rejects.toThrow(/WABA/);
  });

  it('a pending number on another provider gets templates, then activation moves sending to it', async () => {
    const old = (await sys((ctx) => wa.numberForBusiness(ctx, w.a.id)))!;
    // a second adapter registered at runtime stands in for "WATI" (any provider implementing the interface)
    wa.registerProvider('wati', new wa.FakeProvider());
    const next = await sys((ctx) => wa.registerNumber(ctx, { business_id: w.a.id, mode: 'B', provider: 'wati', display_phone: '9000000088', phone_number_id: 'wati-1', status: 'pending' }));
    await expect(sys((ctx) => wa.activateNumber(ctx, next.id))).rejects.toThrow(/approved/);
    await sys((ctx) => wa.approveAllOnFake(ctx, next.id));
    const r = await sys((ctx) => wa.activateNumber(ctx, next.id));
    expect(r.disconnected).toEqual([{ id: old.id, provider: 'fake' }]);
    expect((await sys((ctx) => wa.numberForBusiness(ctx, w.a.id)))!.id).toBe(next.id);
    // the next message goes out on the new number with the same template library
    const c = await sys((ctx) => createCustomer(ctx, w.a.id, { name: 'Zoya', phone: '9800000901', consent: 'opted_in', force: true } as any));
    await sys((ctx) => enqueueMessage(ctx, { business_id: w.a.id, customer_id: c.id, type: 'booking_confirmation', data: { services: 'Haircut', when: 'Sat 5 pm' } }));
    await wa.runEngine({ periodic: false });
    const m = await sys((ctx) => one(ctx, `SELECT m.number_id, m.status, m.template_name FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.phone = '+919800000901'`));
    expect(m).toMatchObject({ number_id: next.id, status: 'sent', template_name: 'vs_booking_confirmation_v1' });
    expect(fakeWa.lastTo('+919800000901')!.number_id).toBe(next.id);
  });
});
