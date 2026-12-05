import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import ExcelJS from 'exceljs';
import { resetDb, makeWorld, actorOf } from './helpers.ts';
import {
  withTx, closePools, setupDemoSalon, createCustomer, createOrder, customerBalances, loyaltyBalance, runAutomations, setFlag, saveMedia, listMedia, mediaDir,
  importCustomers, rateLimit, cleanupRateLimits, reportPdf, qrSheetPdf, generateMonthlyReport, getReport, createSmartLink, zonedTime, q, type Actor,
} from '../src/index.ts';

let w: Awaited<ReturnType<typeof makeWorld>>;
let d: Awaited<ReturnType<typeof setupDemoSalon>>;
let owner: Actor, rec: Actor;
const A = () => w.a.id;
const at = <R>(actor: Actor, when: Date, fn: (ctx: any) => Promise<R>) => withTx(actor, fn, { now: when });

beforeAll(async () => {
  process.env.MEDIA_DIR = await mkdtemp(path.join(os.tmpdir(), 'vs-media-'));
  await resetDb();
  w = await makeWorld();
  owner = await actorOf(w.ownerA.user_id);
  rec = await actorOf(w.recA.user_id, A());
  d = await withTx(owner, (ctx) => setupDemoSalon(ctx, A()));
});
afterAll(async () => { delete process.env.MEDIA_CDN_URL; await closePools(); });

describe('media compression', () => {
  it('re-encodes photos to WebP in responsive sizes, strips metadata and is much smaller', async () => {
    // a noisy 3000×2000 PNG (~ a phone photo that compresses badly as PNG)
    const raw = Buffer.alloc(2400 * 1600 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
    const png = await sharp(raw, { raw: { width: 2400, height: 1600, channels: 3 } }).withMetadata({ exif: { IFD0: { Copyright: 'secret-gps' } } }).png({ compressionLevel: 0 }).toBuffer();
    expect(png.length).toBeGreaterThan(5 * 1024 * 1024); // over the old 5 MB limit; allowed now because we compress
    const m = await withTx(owner, (ctx) => saveMedia(ctx, A(), { filename: 'salon.png', mime: 'image/png', data: png.toString('base64') }));
    expect(m.mime).toBe('image/webp');
    expect(m.variants.map((v: any) => v.width)).toEqual([480, 960, 1920]);
    expect(m.width).toBe(1920);
    expect(m.height).toBe(1280);
    expect(m.size).toBeLessThan(png.length / 3);
    expect(m.srcset).toContain('480w');
    for (const v of m.variants) expect((await stat(path.join(mediaDir(), v.key))).size).toBe(v.size);
    const meta = await sharp(await readFile(path.join(mediaDir(), m.storage_key))).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();
  });
  it('keeps small images small, stores GIF as is, rejects junk, uses CDN URLs when configured', async () => {
    const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#c8a26b' } }).jpeg().toBuffer();
    const m = await withTx(owner, (ctx) => saveMedia(ctx, A(), { filename: 'logo.jpg', mime: 'image/jpeg', data: small }));
    expect(m.variants.length).toBe(1);
    expect(m.width).toBe(300); // never enlarged
    const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).gif().toBuffer();
    const g = await withTx(owner, (ctx) => saveMedia(ctx, A(), { filename: 'a.gif', mime: 'image/gif', data: gif }));
    expect(g.storage_key.endsWith('.gif')).toBe(true);
    await expect(withTx(owner, (ctx) => saveMedia(ctx, A(), { filename: 'x.jpg', mime: 'image/jpeg', data: Buffer.from('not an image') }))).rejects.toThrow(/readable image/);
    process.env.MEDIA_CDN_URL = 'https://cdn.example.in/media/';
    const list = await withTx(owner, (ctx) => listMedia(ctx, A()));
    expect(list[0].url.startsWith('https://cdn.example.in/media/')).toBe(true);
    delete process.env.MEDIA_CDN_URL;
  });
});

describe('Excel import', () => {
  it('imports customers from .xlsx with dates, numeric phones and balances', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Customers');
    ws.addRow(['Name', 'Mobile Number', 'Birthday', 'Prepaid Balance', 'Points']);
    ws.addRow(['Excel Esha', 9811999001, new Date(Date.UTC(1995, 4, 17)), 1500, 200]);
    ws.addRow(['Excel Esha', 9811999001, null, null, null]); // duplicate row in the file
    ws.addRow(['', 9811999002]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await withTx(owner, (ctx) => importCustomers(ctx, A(), { format: 'xlsx', content: buf.toString('base64'), consent: 'opted_in' }));
    expect(r).toMatchObject({ created: 1, skipped: 1 });
    expect(r.errors).toEqual([{ row: 3, error: 'Missing name' }]);
    const [c] = await withTx(owner, (ctx) => q(ctx, `SELECT id, to_char(birthday, 'YYYY-MM-DD') AS birthday FROM customers WHERE business_id = $1 AND name = 'Excel Esha'`, [A()]));
    expect(c.birthday).toBe('1995-05-17');
    const bal = await withTx(owner, (ctx) => customerBalances(ctx, c.id));
    expect(bal.prepaid_paise).toBe(150000);
    expect(bal.points).toBe(200);
    await expect(withTx(owner, (ctx) => importCustomers(ctx, A(), { format: 'xlsx', content: Buffer.from('nope').toString('base64') }))).rejects.toThrow(/Excel/);
  });
});

describe('shared rate limiter', () => {
  it('counts across calls via Postgres and resets after the window', async () => {
    const t0 = new Date('2030-01-01T00:00:00Z');
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await rateLimit('test:ip', 3, 60000, t0));
    expect(results).toEqual([true, true, true, false]);
    expect(await rateLimit('test:other', 3, 60000, t0)).toBe(true);
    expect(await rateLimit('test:ip', 3, 60000, new Date(t0.getTime() + 61000))).toBe(true);
    expect(await cleanupRateLimits(new Date(t0.getTime() + 10 * 60000))).toBeGreaterThanOrEqual(2);
  });
});

describe('loyalty points expiry', () => {
  it('expires unused points first-in-first-out after expiry_days, once', async () => {
    await withTx(owner, (ctx) => setFlag(ctx, { type: 'business', key: A() }, 'loyalty.rule', { type: 'percent', earn_bps: 1000, point_value_paise: 100, min_redeem_points: 1, expiry_days: 90 }));
    const c = await at(rec, zonedTime('2027-03-01', '10:00'), (ctx) => createCustomer(ctx, A(), { name: 'Points Pooja', phone: '9811888001' }));
    // day 0: ₹1,500 facial → 150 points (10% back, 1 point = ₹1)
    await at(rec, zonedTime('2027-03-01', '11:00'), (ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }));
    // day 30: redeem 50 (uses the oldest points), earn more
    await at(rec, zonedTime('2027-03-31', '11:00'), (ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], redeem_points: 50, payments: [{ mode: 'cash', amount_paise: 145000 }] }));
    const before = await at(rec, zonedTime('2027-03-31', '12:00'), (ctx) => loyaltyBalance(ctx, c.id));
    expect(before.points).toBe(100 + 145);
    const soon = await at(rec, zonedTime('2027-05-10', '12:00'), (ctx) => customerBalances(ctx, c.id));
    expect(soon.points_expiring_30d).toBe(100);
    expect(soon.points_value_paise).toBe(245 * 100);
    // day 91: the 100 remaining points from day 0 expire; day-30 points stay
    const r1 = await runAutomations({ now: zonedTime('2027-05-31', '10:00'), businessIds: [A()] });
    expect((r1[A()] as any).points_expired).toBe(100 + 200); // Pooja's 100 + the 200 imported from Excel months earlier
    const r2 = await runAutomations({ now: zonedTime('2027-05-31', '11:00'), businessIds: [A()] });
    expect((r2[A()] as any).points_expired ?? 0).toBe(0);
    expect((await at(rec, zonedTime('2027-06-01', '10:00'), (ctx) => loyaltyBalance(ctx, c.id))).points).toBe(145);
    await withTx(owner, (ctx) => setFlag(ctx, { type: 'business', key: A() }, 'loyalty.rule', null));
  });
});

describe('PDF exports', () => {
  it('monthly report and QR artwork are valid PDFs', async () => {
    await withTx(owner, (ctx) => generateMonthlyReport(ctx, A(), '2027-03'));
    const r = await withTx(owner, (ctx) => getReport(ctx, A(), '2027-03'));
    const pdf = await reportPdf(r, 'Salon A');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
    const l = await withTx(owner, (ctx) => createSmartLink(ctx, A(), { placement: 'counter', label: 'Counter' }));
    const q = await qrSheetPdf('Salon A', [l, l]);
    expect(q.subarray(0, 5).toString()).toBe('%PDF-');
    expect((q.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(3); // 2 placements + NFC guide
  });
});

describe('operations', () => {
  it('production config check, error alerts, single-run job lock, deep health', async () => {
    const { productionConfigProblems, reportError, runJob, deepHealth } = await import('../src/index.ts');
    expect(productionConfigProblems({ NODE_ENV: 'development' })).toEqual([]);
    const bad = productionConfigProblems({ NODE_ENV: 'production', VS_SECRET: 'dev-secret-change-me', PUBLIC_BASE_URL: 'http://x' });
    expect(bad.length).toBeGreaterThanOrEqual(4);
    expect(productionConfigProblems({ NODE_ENV: 'production', VS_SECRET: 'a'.repeat(64), PUBLIC_BASE_URL: 'https://vectorscale.in', DATABASE_URL: 'postgres://vs_owner:Strong1@db/vectorscale', APP_DATABASE_URL: 'postgres://vs_app:Strong2@db/vectorscale', APP_DB_PASSWORD: 'Strong2' })).toEqual([]);

    const good = { NODE_ENV: 'production', VS_SECRET: 'a'.repeat(64), PUBLIC_BASE_URL: 'https://vectorscale.in', APP_DB_PASSWORD: 'Strong2',
      DATABASE_URL: 'postgresql://postgres.ref:P@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres', APP_DATABASE_URL: 'postgresql://vs_app.ref:Strong2@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres' };
    const railway = productionConfigProblems({ ...good, RAILWAY_ENVIRONMENT: 'production' }).join(' ');
    expect(railway).toMatch(/MEDIA_S3/);
    expect(railway).toMatch(/DATABASE_SSL/);
    expect(productionConfigProblems({ ...good, RAILWAY_ENVIRONMENT: 'production', DATABASE_SSL: 'require', MEDIA_S3_BUCKET: 'vs' })).toEqual([]);
    expect(productionConfigProblems({ ...good, DATABASE_SSL: 'require', DATABASE_URL: good.DATABASE_URL.replace(':5432', ':6543') }).join(' ')).toMatch(/session pooler/);

    const sent: any[] = [];
    process.env.ALERT_WEBHOOK_URL = 'https://hooks.example/alert';
    const fake = (async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return new Response('ok'); }) as any;
    const errSpy = console.error; console.error = () => {};
    expect(await reportError(new Error('boom'), { where: 'test' }, fake)).toBe(true);
    expect(await reportError(new Error('boom'), { where: 'test' }, fake)).toBe(false); // de-duplicated
    console.error = errSpy;
    delete process.env.ALERT_WEBHOOK_URL;
    expect(sent[0].text).toContain('boom');

    let release!: () => void;
    const slow = runJob('automations', () => new Promise<string>((r) => { release = () => r('first'); }));
    await new Promise((r) => setTimeout(r, 100));
    expect(await runJob('automations', async () => 'second')).toBeNull(); // another "instance" holds the lock
    release();
    expect(await slow).toBe('first');
    const h = await deepHealth({ jobsEnabled: true });
    expect(h.jobs!.find((j: any) => j.job === 'automations')).toBeTruthy();
  });
});
