import { beforeAll, describe, expect, it } from 'vitest';
import { actorForApiKey, createApiKey, createCustomer, decideApproval, enqueueMessage, one, q, withTx, wa } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
let w: Awaited<ReturnType<typeof makeWorld>>;
const A = () => w.a.id;

describe('templates: versions, overrides, lint, status, bulk submit', () => {
  beforeAll(async () => { await resetDb(); w = await makeWorld(); await sys((ctx) => wa.setupFakeWhatsApp(ctx)); });

  const sendConfirmation = async (phone: string) => {
    const c = await sys((ctx) => createCustomer(ctx, A(), { name: 'T', phone, consent: 'opted_in', force: true } as any));
    await sys((ctx) => enqueueMessage(ctx, { business_id: A(), customer_id: c.id, type: 'booking_confirmation', data: { services: 'Cut', when: 'Sat 5 pm' } }));
    await wa.runEngine({ periodic: false });
    return sys((ctx) => one(ctx, `SELECT m.template_name, m.status FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.phone = $1 ORDER BY m.created_at DESC LIMIT 1`, [`+91${phone}`]));
  };

  it('a new version keeps the old one sending until it is approved', async () => {
    const v2 = await sys((ctx) => wa.saveTemplateVersion(ctx, { key: 'booking_confirmation', variant: 'B', body: 'Hi {{name}}, your {{services}} is booked for {{when}}. See you soon.' }));
    expect(v2.name).toBe('vs_booking_confirmation_v2');
    const n = (await sys((ctx) => wa.numberForBusiness(ctx, A())))!;
    await sys((ctx) => wa.submitTemplatesForNumber(ctx, n.id, { keys: ['booking_confirmation'] }));
    fakeWa.autoApprove = false;
    expect((await sendConfirmation('9800000301')).template_name).toBe('vs_booking_confirmation_v1');
    fakeWa.autoApprove = true;
    await wa.syncTemplateStatuses({ now: new Date(Date.now() + 3600_000) });
    expect((await sendConfirmation('9800000302')).template_name).toBe('vs_booking_confirmation_v2');
  });

  it('a salon wording override wins on that salon only; Mode A cannot override', async () => {
    const o = await sys((ctx) => wa.saveTemplateVersion(ctx, { business_id: A(), key: 'booking_confirmation', variant: 'B', body: 'Namaste {{name}}! {{services}} is confirmed for {{when}}. Team Glamour.' }));
    expect(o.name).toMatch(/^vs_booking_confirmation_v3_[0-9a-f]{6}$/);
    await sys((ctx) => wa.submitTemplatesForBusiness(ctx, A()));
    await wa.syncTemplateStatuses({ now: new Date(Date.now() + 7200_000) });
    expect((await sendConfirmation('9800000303')).template_name).toBe(o.name);
    await expect(sys((ctx) => wa.saveTemplateVersion(ctx, { business_id: w.b.id, key: 'booking_confirmation', variant: 'A', body: 'x {{name}} y' }))).rejects.toThrow(/Mode B/);
  });

  it('lint catches marketing words in utility wording and variables at the start or end', () => {
    expect(wa.lintTemplate({ body: 'Get 20% off your next visit, {{name}}', category: 'UTILITY' }).join(' ')).toMatch(/marketing words.*end with a variable|marketing words/);
    expect(wa.lintTemplate({ body: '{{name}} your bill is ready. Thanks.', category: 'UTILITY' }).join(' ')).toMatch(/start with a variable/);
    expect(wa.lintTemplate({ body: 'Your bill is ready, {{name}}. Thank you.', category: 'UTILITY' })).toEqual([]);
    expect(wa.suggestCompliantWording('Special offer for {{name}}', 'INVALID_FORMAT', 'UTILITY').suggestion).toBe('update for {{name}} Thank you.');
  });

  it('rejections arrive in status sync and as template.status_changed events', async () => {
    fakeWa.rejectWords = ['guaranteed'];
    await sys((ctx) => wa.saveTemplateVersion(ctx, { key: 'campaign', variant: 'B', body: 'Guaranteed glow, {{name}}! {{message}} Book: {{book_url}} Thanks.', force: true }));
    await sys((ctx) => wa.submitTemplatesForBusiness(ctx, A(), { keys: ['campaign'] }));
    await wa.syncTemplateStatuses({ now: new Date(Date.now() + 3 * 3600_000) });
    const board = await sys((ctx) => wa.templateStatusBoard(ctx, { business_id: A() }));
    expect(board.find((r: any) => r.name === 'vs_campaign_v2')).toMatchObject({ status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' });
    const ev = await sys((ctx) => one(ctx, `SELECT payload FROM events WHERE type = 'template.status_changed' AND payload->>'status' = 'REJECTED'`));
    expect(ev.payload.name).toBe('vs_campaign_v2');
    fakeWa.rejectWords = [];
  });

  it('bulk submit: humans act directly; an agent key over the multi-salon policy needs approval', async () => {
    const human = await actorOf(w.agencyUser.id);
    await sys((ctx) => wa.saveTemplateVersion(ctx, { key: 'card_link', variant: 'B', body: 'Here is your card with points and balance: {{card_url}} Thank you.', force: true }));
    const r = await withTx(human, (ctx) => wa.bulkSubmitTemplates(ctx, w.agency.id, { keys: ['card_link'] }));
    expect(r).toMatchObject({ numbers: 1, submitted: 1 });
    const key = await sys((ctx) => createApiKey(ctx, { agency_id: w.agency.id, name: 'ops-agent', kind: 'agent', permissions: ['write'] }));
    const agent = await actorForApiKey(key.token);
    // tighten the policy: template submissions need approval
    await withTx(human, (ctx) => wa.setPolicy(ctx, w.agency.id, 'template.submit', 'approval'));
    await expect(withTx(agent, (ctx) => wa.setPolicy(ctx, w.agency.id, 'template.submit', 'direct'))).rejects.toThrow(/human/);
    const pending = await withTx(agent, (ctx) => wa.bulkSubmitTemplates(ctx, w.agency.id, { keys: ['card_link'] }));
    expect(pending).toMatchObject({ approval_required: true });
    const admin = await actorOf(w.admin.id);
    const done = await withTx(admin, (ctx) => decideApproval(ctx, (pending as any).approval_id, 'approve'));
    expect(done.status).toBe('executed');
  });
});
