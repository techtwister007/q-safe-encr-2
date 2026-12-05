import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resetDb, makeWorld, actorOf, sys } from './helpers.ts';
import {
  withTx, closePools, q, setupDemoSalon, getSite, updateSiteDraft, publishSite, rollbackSite, siteForRender, setSiteTemplate, updateSiteTemplate, publicSiteData,
  createSmartLink, listSmartLinks, linkByCode, recordLinkEvent, tapButtons, qrCode, requestCardLink, createCustomer, addDomain, verifyDomain, businessForHost, siteBase,
  saveMedia, agencyHealth, onboardingChecklist, previewBulk, applyBulk, rollbackBulk, resolveFlags, getTemplate, exportBusinessData, exportCustomersCsv, networkSummary,
  createApiKey, actorForApiKey, listApprovals, decideApproval, setFlag, publicActor, SYSTEM, type Actor,
} from '../src/index.ts';

let w: Awaited<ReturnType<typeof makeWorld>>;
let owner: Actor, ownerB: Actor, rec: Actor, agency: Actor, admin: Actor;
const A = () => w.a.id, B = () => w.b.id;

beforeAll(async () => {
  process.env.MEDIA_DIR = path.join(os.tmpdir(), 'vs-media-test');
  await resetDb();
  w = await makeWorld();
  owner = await actorOf(w.ownerA.user_id);
  ownerB = await actorOf(w.ownerB.user_id);
  rec = await actorOf(w.recA.user_id, A());
  agency = await actorOf(w.agencyUser.id);
  admin = await actorOf(w.admin.id);
  await withTx(owner, (ctx) => setupDemoSalon(ctx, A()));
});
afterAll(async () => { await closePools(); });

describe('site engine', () => {
  it('draft → publish → template edit propagates unless overridden → rollback', async () => {
    let s = await withTx(owner, (ctx) => getSite(ctx, A()));
    expect(s.template.key).toBe('salon-luxe');
    expect(s.published_version).toBe(0);
    expect(await withTx(SYSTEM, (ctx) => siteForRender(ctx, A()))).toBeNull();
    s = await withTx(owner, (ctx) => updateSiteDraft(ctx, A(), { overrides: { theme: { colors: { primary: '#123456' } }, sections: { faq: { enabled: false }, hero: { props: { cta: 'Book your glow' } } } }, content: { about: 'Best salon in Indore' } }));
    expect(s.resolved.theme.colors.primary).toBe('#123456');
    expect(s.resolved.overridden).toEqual(expect.arrayContaining(['theme.colors.primary', 'sections.faq.enabled', 'sections.hero.props.cta']));
    expect(s.has_unpublished_changes).toBe(true);
    expect((await withTx(owner, (ctx) => publishSite(ctx, A(), 'first'))).version).toBe(1);
    // central template change: accent + new section text reaches the site, primary stays overridden
    await withTx(admin, (ctx) => updateSiteTemplate(ctx, 'salon-luxe', { patch: { theme: { colors: { primary: '#000000', accent: '#ff0000' } } } }));
    const r = await withTx(SYSTEM, (ctx) => siteForRender(ctx, A()));
    expect(r!.theme.colors).toMatchObject({ primary: '#123456', accent: '#ff0000' });
    expect(r!.sections.find((x: any) => x.id === 'faq').enabled).toBe(false);
    await expect(withTx(owner, (ctx) => updateSiteTemplate(ctx, 'salon-luxe', { patch: {} }))).rejects.toThrow(/platform admins/);
    await withTx(owner, (ctx) => updateSiteDraft(ctx, A(), { overrides: { theme: { colors: { primary: null } } } as any }));
    await withTx(owner, (ctx) => publishSite(ctx, A()));
    expect((await withTx(SYSTEM, (ctx) => siteForRender(ctx, A())))!.theme.colors.primary).toBe('#000000');
    await withTx(owner, (ctx) => rollbackSite(ctx, A(), 1));
    const after = await withTx(owner, (ctx) => getSite(ctx, A()));
    expect(after.published_version).toBe(3);
    expect(after.resolved.theme.colors.primary).toBe('#123456');
  });
  it('custom code needs plan; scripts rejected; bad colours rejected', async () => {
    await expect(withTx(ownerB, (ctx) => updateSiteDraft(ctx, B(), { custom_css: 'body{color:red}' }))).rejects.toThrow(/not enabled/);
    await expect(withTx(owner, (ctx) => updateSiteDraft(ctx, A(), { custom_home_html: '<img src=x onerror=alert(1)>' }))).rejects.toThrow(/scripts/);
    await expect(withTx(owner, (ctx) => updateSiteDraft(ctx, A(), { overrides: { theme: { colors: { primary: 'red;}' } } } }))).rejects.toThrow(/hex/);
    await withTx(owner, (ctx) => updateSiteDraft(ctx, A(), { custom_css: '.hero{letter-spacing:2px}' }));
    await expect(withTx(rec, (ctx) => updateSiteDraft(ctx, A(), { content: { about: 'x' } }))).rejects.toThrow(/site.write/);
  });
  it('two salons on the same template look different; template switch', async () => {
    await withTx(ownerB, (ctx) => setSiteTemplate(ctx, B(), 'salon-bold'));
    await withTx(ownerB, (ctx) => publishSite(ctx, B()));
    const a = await withTx(SYSTEM, (ctx) => siteForRender(ctx, A()));
    const b = await withTx(SYSTEM, (ctx) => siteForRender(ctx, B()));
    expect(a!.theme.colors.primary).not.toBe(b!.theme.colors.primary);
    expect(b!.sections[1].id).toBe('services');
  });
  it('public site data shows menu, cards and offers but no internal fields', async () => {
    const data = await withTx(publicActor(A()), (ctx) => publicSiteData(ctx, A()));
    expect(data.menu.find((c: any) => c.name === 'Hair').items.some((i: any) => i.name === 'Haircut')).toBe(true);
    expect(data.products.length).toBe(3);
    expect(data.offers.map((o: any) => o.code)).toContain('FIRST20');
    expect(JSON.stringify(data.menu)).not.toContain('commission');
    await expect(withTx(publicActor(A()), (ctx) => publicSiteData(ctx, B()))).rejects.toThrow(/not found/i);
  });
});

describe('smart links, QR, card link', () => {
  it('create link, record opens/clicks, buttons resolve, QR renders', async () => {
    const l = await withTx(owner, (ctx) => createSmartLink(ctx, A(), { placement: 'counter', label: 'Counter NFC' }));
    expect(l.url).toMatch(/\/t\/[a-zA-Z0-9]{6}$/);
    await expect(withTx(owner, (ctx) => createSmartLink(ctx, A(), { placement: 'mirror', code: l.code }))).rejects.toThrow(/taken/);
    const found = await withTx(SYSTEM, (ctx) => linkByCode(ctx, l.code));
    await withTx(publicActor(A()), (ctx) => recordLinkEvent(ctx, found, 'open', { source: 'nfc' }));
    await withTx(publicActor(A()), (ctx) => recordLinkEvent(ctx, found, 'click', { button: 'review', source: 'nfc' }));
    const list = await withTx(owner, (ctx) => listSmartLinks(ctx, A()));
    expect(list[0]).toMatchObject({ opens: 1, clicks: 1 });
    const btns = await withTx(publicActor(A()), (ctx) => tapButtons(ctx, A(), found));
    expect(btns.map((b) => b.key)).toEqual(['review', 'instagram', 'card', 'pay', 'book', 'whatsapp', 'contact', 'prices']);
    expect(btns.find((b) => b.key === 'pay')!.href).toContain('upi://pay?pa=glamour%40upi');
    const svg = await qrCode(l.url);
    expect(String(svg)).toContain('<svg');
    expect(((await qrCode(l.url, 'png')) as Buffer).subarray(1, 4).toString()).toBe('PNG');
  });
  it('card link request sends to WhatsApp only for known customers, same answer either way', async () => {
    await withTx(rec, (ctx) => createCustomer(ctx, A(), { name: 'Card Holder', phone: '9822000001' }));
    const r1 = await withTx(publicActor(A()), (ctx) => requestCardLink(ctx, A(), '9822000001'));
    const r2 = await withTx(publicActor(A()), (ctx) => requestCardLink(ctx, A(), '9822000002'));
    expect(r1).toEqual(r2);
    await withTx(publicActor(A()), (ctx) => requestCardLink(ctx, A(), '9822000001')); // rate-limited
    const m = await sys((ctx) => q(ctx, `SELECT * FROM message_requests WHERE type = 'card_link'`));
    expect(m).toHaveLength(1);
  });
});

describe('domains & media', () => {
  it('custom domain: plan gate, TXT verification, site base switches', async () => {
    await expect(withTx(ownerB, (ctx) => addDomain(ctx, B(), 'hairhub.in'))).rejects.toThrow(/not enabled/);
    const d = await withTx(owner, (ctx) => addDomain(ctx, A(), 'https://www.GlamourStudio.in/'));
    expect(d.host).toBe('www.glamourstudio.in');
    const bad = await withTx(owner, (ctx) => verifyDomain(ctx, A(), d.id, async () => [['nope']]));
    expect(bad.verified).toBe(false);
    const ok = await withTx(owner, (ctx) => verifyDomain(ctx, A(), d.id, async (h) => (h === '_vectorscale.www.glamourstudio.in' ? [[d.verification_token]] : [])));
    expect(ok.verified).toBe(true);
    expect((await withTx(SYSTEM, (ctx) => businessForHost(ctx, 'www.glamourstudio.in:443')))!.id).toBe(A());
    expect(await withTx(SYSTEM, (ctx) => siteBase(ctx, A()))).toBe('https://www.glamourstudio.in');
  });
  it('media upload validates type and size', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const m = await withTx(owner, (ctx) => saveMedia(ctx, A(), { filename: 'a.png', mime: 'image/png', data: png.toString('base64') }));
    expect(m.url).toMatch(/^\/media\/.+-\d+\.webp$/); // photos are re-encoded as WebP
    await expect(withTx(owner, (ctx) => saveMedia(ctx, A(), { filename: 'a.exe', mime: 'application/x-msdownload', data: 'AAAA' }))).rejects.toThrow(/Only JPEG/);
  });
});

describe('control centre', () => {
  it('health table and onboarding', async () => {
    const h = await withTx(agency, (ctx) => agencyHealth(ctx, w.agency.id));
    expect(h.map((r: any) => r.name)).toEqual(['Glamour Studio', 'Hair Hub']);
    expect(h[1].alerts).toContain('No bills yet');
    const ob = await withTx(owner, (ctx) => onboardingChecklist(ctx, A()));
    expect(ob.steps.find((s) => s.key === 'menu')!.done).toBe(true);
    expect(ob.steps.find((s) => s.key === 'site_published')!.done).toBe(true);
    await expect(withTx(owner, (ctx) => agencyHealth(ctx, w.agency.id))).rejects.toThrow();
  });
  it('bulk flag: preview changes nothing, apply, rollback restores', async () => {
    const filter = { tags: ['indore', 'bhopal'] };
    const change = { kind: 'flag' as const, key: 'booking.reminder_hours', value: 5 };
    const p = await withTx(agency, (ctx) => previewBulk(ctx, w.agency.id, filter, change));
    expect(p).toMatchObject({ targets: 2, will_change: 2, errors: 0 });
    expect((await withTx(SYSTEM, (ctx) => resolveFlags(ctx, A())))['booking.reminder_hours'].value).toBe(3);
    const r = await withTx(agency, (ctx) => applyBulk(ctx, w.agency.id, filter, change));
    expect(r.applied).toBe(2);
    expect((await withTx(SYSTEM, (ctx) => resolveFlags(ctx, B())))['booking.reminder_hours']).toMatchObject({ value: 5, source: 'business' });
    await withTx(agency, (ctx) => rollbackBulk(ctx, w.agency.id, r.id));
    expect((await withTx(SYSTEM, (ctx) => resolveFlags(ctx, B())))['booking.reminder_hours'].value).toBe(3);
    await expect(withTx(agency, (ctx) => rollbackBulk(ctx, w.agency.id, r.id))).rejects.toThrow(/Already/);
  });
  it('bulk site section + message template, per-business failure isolated', async () => {
    const r = await withTx(agency, (ctx) => applyBulk(ctx, w.agency.id, {}, { kind: 'site', patch: { overrides: { sections: { instagram: { enabled: false } } } }, publish: true }));
    expect(r.applied).toBe(2);
    expect((await withTx(SYSTEM, (ctx) => siteForRender(ctx, B())))!.sections.find((s: any) => s.id === 'instagram').enabled).toBe(false);
    const css = await withTx(agency, (ctx) => applyBulk(ctx, w.agency.id, {}, { kind: 'site', patch: { custom_css: 'a{}' } }));
    expect(css).toMatchObject({ applied: 1, failed: 1 }); // basic plan cannot use custom CSS
    await withTx(agency, (ctx) => rollbackBulk(ctx, w.agency.id, r.id));
    expect((await withTx(SYSTEM, (ctx) => siteForRender(ctx, B())))!.sections.find((s: any) => s.id === 'instagram').enabled).toBe(true);
    const t = await withTx(agency, (ctx) => applyBulk(ctx, w.agency.id, { business_ids: [B()] }, { kind: 'message_template', key: 'birthday_wish', body: '{{business}}: Happy birthday {{name}}! 🎂' }));
    expect(t.applied).toBe(1);
    expect((await withTx(SYSTEM, (ctx) => getTemplate(ctx, B(), 'birthday_wish')))!.body).toContain('🎂');
  });
  it('AI agent key: bulk apply becomes an approval executed by a human', async () => {
    const k = await withTx(agency, (ctx) => createApiKey(ctx, { agency_id: w.agency.id, name: 'claude', kind: 'agent', permissions: ['write'] }));
    const bot = await actorForApiKey(k.token);
    const r: any = await withTx(bot!, (ctx) => applyBulk(ctx, w.agency.id, { business_ids: [A()] }, { kind: 'flag', key: 'leads.stale_hours', value: 2 }));
    expect(r.approval_required).toBe(true);
    expect((await withTx(SYSTEM, (ctx) => resolveFlags(ctx, A())))['leads.stale_hours'].value).toBe(4);
    await expect(withTx(bot!, (ctx) => decideApproval(ctx, r.approval_id, 'approve'))).rejects.toThrow();
    await withTx(agency, (ctx) => decideApproval(ctx, r.approval_id, 'approve'));
    expect((await withTx(SYSTEM, (ctx) => resolveFlags(ctx, A())))['leads.stale_hours'].value).toBe(2);
  });
  it('export and network summary', async () => {
    const ex = await withTx(owner, (ctx) => exportBusinessData(ctx, A()));
    expect(ex.customers.length).toBe(1);
    expect(ex.catalogue_items.length).toBeGreaterThan(5);
    const csv = await withTx(owner, (ctx) => exportCustomersCsv(ctx, A()));
    expect(csv.split('\n')[0]).toContain('name,phone');
    await expect(withTx(rec, (ctx) => exportBusinessData(ctx, A()))).rejects.toThrow(/data.export/);
    const n = await withTx(agency, (ctx) => networkSummary(ctx, w.agency.id));
    expect(n.businesses).toBe(2);
  });
});
