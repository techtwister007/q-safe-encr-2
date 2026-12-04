import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetDb, makeWorld, actorOf, sys } from './helpers.ts';
import { withTx, q, closePools, resolveFlags, setFlag, login, actorForSession, pinLogin, createApiKey, actorForApiKey, dryRun, revokeApiKey, listAudit, requestApproval, decideApproval, registerApprovalExecutor, normalizePhone, rupees, zonedTime, localDate, dayRange, parseCsv, signToken, verifyToken } from '../src/index.ts';

let w: Awaited<ReturnType<typeof makeWorld>>;

beforeAll(async () => { await resetDb(); w = await makeWorld(); });
afterAll(async () => { await closePools(); });

describe('tenant isolation (row-level security)', () => {
  it('owner of A cannot read B rows even with raw SQL', async () => {
    const ownerA = await actorOf(w.ownerA.user_id);
    const rows = await withTx(ownerA, (ctx) => q(ctx, 'SELECT id, name FROM businesses'));
    expect(rows.map((r) => r.name)).toEqual(['Glamour Studio']);
    const locs = await withTx(ownerA, (ctx) => q(ctx, 'SELECT business_id FROM locations'));
    expect(new Set(locs.map((l) => l.business_id))).toEqual(new Set([w.a.id]));
  });
  it('cannot insert rows into another business', async () => {
    const ownerA = await actorOf(w.ownerA.user_id);
    await expect(withTx(ownerA, (ctx) => q(ctx, `INSERT INTO customers (business_id, name) VALUES ($1, 'x')`, [w.b.id]))).rejects.toThrow(/row-level security/);
  });
  it('no settings → sees nothing', async () => {
    const anon = { type: 'public', id: null, name: 'x', platform: false, agencyIds: [], businessIds: [], perms: {}, agencyPerms: {}, roles: {} } as any;
    const rows = await withTx(anon, (ctx) => q(ctx, 'SELECT id FROM businesses'));
    expect(rows).toHaveLength(0);
  });
  it('agency admin sees all agency businesses', async () => {
    const am = await actorOf(w.agencyUser.id);
    const rows = await withTx(am, (ctx) => q(ctx, 'SELECT name FROM businesses ORDER BY name'));
    expect(rows.map((r) => r.name)).toEqual(['Glamour Studio', 'Hair Hub']);
  });
});

describe('feature flags', () => {
  it('resolves default → plan → group → business', async () => {
    let f = await sys((ctx) => resolveFlags(ctx, w.a.id));
    expect(f['site.branded_app']).toEqual({ value: true, source: 'plan' });
    expect(f['gst.enabled'].value).toBe(false);
    const am = await actorOf(w.agencyUser.id);
    await withTx(am, (ctx) => setFlag(ctx, { type: 'group', key: 'indore', agency_id: w.agency.id }, 'gst.enabled', true));
    f = await sys((ctx) => resolveFlags(ctx, w.a.id));
    expect(f['gst.enabled']).toEqual({ value: true, source: 'group:indore' });
    const fb = await sys((ctx) => resolveFlags(ctx, w.b.id));
    expect(fb['gst.enabled'].value).toBe(false);
    const owner = await actorOf(w.ownerA.user_id);
    await withTx(owner, (ctx) => setFlag(ctx, { type: 'business', key: w.a.id }, 'gst.enabled', false));
    f = await sys((ctx) => resolveFlags(ctx, w.a.id));
    expect(f['gst.enabled']).toEqual({ value: false, source: 'business' });
  });
  it('owner cannot change agency-only flags; validates types', async () => {
    const owner = await actorOf(w.ownerA.user_id);
    await expect(withTx(owner, (ctx) => setFlag(ctx, { type: 'business', key: w.a.id }, 'site.footer_credit', false))).rejects.toThrow(/Only VectorScale/);
    await expect(withTx(owner, (ctx) => setFlag(ctx, { type: 'business', key: w.a.id }, 'gst.enabled', 'yes'))).rejects.toThrow(/boolean/);
    const rec = await actorOf(w.recA.user_id);
    await expect(withTx(rec, (ctx) => setFlag(ctx, { type: 'business', key: w.a.id }, 'gst.enabled', true))).rejects.toThrow();
  });
});

describe('auth', () => {
  it('password login, PIN login, sessions', async () => {
    const { token } = await login('owner@glamour.test', 'pass1234');
    const actor = await actorForSession(token);
    expect(actor.roles[w.a.id]).toBe('owner');
    await expect(login('owner@glamour.test', 'nope')).rejects.toThrow(/Wrong/);
    const pin = await pinLogin(w.a.id, w.recA.id, '2222');
    const pa = await actorForSession(pin.token);
    expect(pa.businessIds).toEqual([w.a.id]);
    expect(pa.perms[w.a.id]).toContain('billing.write');
    expect(pa.perms[w.a.id]).not.toContain('billing.refund');
    await expect(pinLogin(w.a.id, w.recA.id, '9999')).rejects.toThrow(/PIN/);
  });
  it('API keys: scoped, revocable', async () => {
    const am = await actorOf(w.agencyUser.id);
    const key = await withTx(am, (ctx) => createApiKey(ctx, { agency_id: w.agency.id, business_id: w.a.id, name: 'claude', permissions: ['read'] }));
    const ka = await actorForApiKey(key.token);
    expect(ka.businessIds).toEqual([w.a.id]);
    expect(ka.perms[w.a.id]).toContain('customers.read');
    expect(ka.perms[w.a.id]).not.toContain('customers.write');
    await withTx(am, (ctx) => revokeApiKey(ctx, w.agency.id, key.id));
    await expect(actorForApiKey(key.token)).rejects.toThrow(/revoked/);
  });
});

describe('dry run, audit and approvals', () => {
  it('dry run returns changes and does not commit', async () => {
    const owner = await actorOf(w.ownerA.user_id);
    const r = await dryRun(owner, (ctx) => setFlag(ctx, { type: 'business', key: w.a.id }, 'loyalty.enabled', false));
    expect(r.changes[0].action).toBe('flag.set');
    const f = await sys((ctx) => resolveFlags(ctx, w.a.id));
    expect(f['loyalty.enabled'].value).toBe(true);
  });
  it('audit log records actor', async () => {
    const owner = await actorOf(w.ownerA.user_id);
    const rows = await withTx(owner, (ctx) => listAudit(ctx, { business_id: w.a.id }));
    expect(rows.some((r) => r.action === 'flag.set' && r.actor_name === 'user:Asha Owner')).toBe(true);
  });
  it('approval executes registered action on approve; agents cannot decide', async () => {
    let ran = 0;
    registerApprovalExecutor('test.thing', async () => { ran++; return { ok: true }; });
    const rec = await actorOf(w.recA.user_id);
    const ap = await withTx(rec, (ctx) => requestApproval(ctx, { business_id: w.a.id, type: 'test.thing', summary: 'do it', payload: {} }));
    await expect(withTx(rec, (ctx) => decideApproval(ctx, ap.id, 'approve'))).rejects.toThrow(/cannot decide/);
    const owner = await actorOf(w.ownerA.user_id);
    const res = await withTx(owner, (ctx) => decideApproval(ctx, ap.id, 'approve'));
    expect(res.status).toBe('executed');
    expect(ran).toBe(1);
  });
});

describe('utilities', () => {
  it('phones, money, time zones, csv, tokens', () => {
    expect(normalizePhone('98765 43210')).toBe('+919876543210');
    expect(normalizePhone('+91-98765-43210')).toBe('+919876543210');
    expect(normalizePhone('09876543210')).toBe('+919876543210');
    expect(normalizePhone('12345')).toBeNull();
    expect(rupees(12345600)).toBe('₹1,23,456');
    expect(rupees(150)).toBe('₹1.50');
    expect(zonedTime('2026-12-04', '10:30').toISOString()).toBe('2026-12-04T05:00:00.000Z');
    expect(localDate(new Date('2026-12-03T20:00:00Z'))).toBe('2026-12-04');
    expect(dayRange('2026-12-04').start.toISOString()).toBe('2026-12-03T18:30:00.000Z');
    expect(parseCsv('Name,Phone\n"Sharma, Neha",9876543210\n')).toEqual([{ name: 'Sharma, Neha', phone: '9876543210' }]);
    const t = signToken({ c: 'x' });
    expect(verifyToken<any>(t)?.c).toBe('x');
    expect(verifyToken(t + 'x')).toBeNull();
  });
});
