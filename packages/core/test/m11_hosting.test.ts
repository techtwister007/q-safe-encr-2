import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { resetDb, makeWorld, actorOf, sys } from './helpers.ts';
import { withTx, closePools, saveMedia, getObject, storageKind, sslConfig, migrate, getOwnerPool, q, type Actor } from '../src/index.ts';

// A tiny stand-in for Cloudflare R2 / S3: stores PUTs in memory, serves GETs, records the auth header.
const objects = new Map<string, { body: Buffer; type: string }>();
const auths: string[] = [];
let server: http.Server;
let owner: Actor;
let w: Awaited<ReturnType<typeof makeWorld>>;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    auths.push(String(req.headers.authorization ?? ''));
    const key = decodeURIComponent(req.url!);
    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => { objects.set(key, { body: Buffer.concat(chunks), type: String(req.headers['content-type']) }); res.end(); });
      return;
    }
    const o = objects.get(key);
    if (!o) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', o.type); res.end(o.body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  await resetDb();
  w = await makeWorld();
  owner = await actorOf(w.ownerA.user_id);
});
afterAll(async () => {
  for (const k of ['MEDIA_S3_BUCKET', 'MEDIA_S3_ENDPOINT', 'MEDIA_S3_ACCESS_KEY_ID', 'MEDIA_S3_SECRET_ACCESS_KEY']) delete process.env[k];
  server.close();
  await closePools();
});

describe('media on Cloudflare R2 (S3-compatible)', () => {
  it('uploads every size to the bucket with signed requests and reads them back', async () => {
    process.env.MEDIA_S3_ENDPOINT = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.MEDIA_S3_BUCKET = 'vs-media';
    process.env.MEDIA_S3_ACCESS_KEY_ID = 'test-key';
    process.env.MEDIA_S3_SECRET_ACCESS_KEY = 'test-secret';
    expect(storageKind()).toBe('s3');
    const jpg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#d9777b' } }).jpeg().toBuffer();
    const m = await withTx(owner, (ctx) => saveMedia(ctx, w.a.id, { filename: 'salon.jpg', mime: 'image/jpeg', data: jpg.toString('base64') }));
    expect(m.variants.length).toBeGreaterThan(1);
    for (const v of m.variants) {
      const o = objects.get(`/vs-media/${v.key}`);
      expect(o?.type).toBe('image/webp');
      expect((await getObject(v.key))?.length).toBe(o!.body.length);
    }
    expect(auths.every((a) => a.startsWith('AWS4-HMAC-SHA256 Credential=test-key/'))).toBe(true);
    expect(await getObject(`${w.a.id}/00000000-0000-0000-0000-000000000000.webp`)).toBeNull();
  });
});

describe('Supabase readiness', () => {
  it('TLS settings for hosted databases', () => {
    expect(sslConfig({})).toBeUndefined();
    expect(sslConfig({ DATABASE_SSL: 'require' })).toEqual({ rejectUnauthorized: false });
    const pem = '-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----';
    expect(sslConfig({ DATABASE_SSL: 'verify', DATABASE_CA_CERT: pem })).toEqual({ rejectUnauthorized: true, ca: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----' });
    expect(() => sslConfig({ DATABASE_SSL: 'verify' })).toThrow(/DATABASE_CA_CERT/);
    expect(() => sslConfig({ DATABASE_SSL: 'maybe' })).toThrow(/off, require or verify/);
  });

  it("closes Supabase's Data API roles out of every table", async () => {
    // imitate a Supabase project: roles anon/authenticated that receive rights on new tables by default
    const pool = getOwnerPool();
    await pool.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$;`);
    await pool.query('GRANT anon TO current_user');
    await pool.query('GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated');
    expect((await pool.query(`SELECT has_table_privilege('anon', 'public.customers', 'SELECT') AS ok`)).rows[0].ok).toBe(true);
    await migrate();
    const rows = (await pool.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee IN ('anon', 'authenticated') AND table_schema IN ('public', 'wa')`)).rows[0];
    expect(rows.n).toBe(0);
    const c = await pool.connect();
    try {
      await c.query('SET ROLE anon');
      await expect(c.query('SELECT * FROM public.customers LIMIT 1')).rejects.toThrow(/permission denied/);
    } finally { await c.query('RESET ROLE'); c.release(); }
    // the app itself still works
    expect((await sys((ctx) => q(ctx, 'SELECT count(*)::int AS n FROM businesses')))[0].n).toBeGreaterThan(0);
  });

  it('refuses to reset a hosted database', async () => {
    const before = process.env.DATABASE_URL;
    process.env.DATABASE_URL = 'postgres://postgres.abcd:x@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres';
    try { await expect(migrate({ reset: true })).rejects.toThrow(/Refusing to reset a hosted database/); }
    finally { if (before === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = before; }
  });
});
