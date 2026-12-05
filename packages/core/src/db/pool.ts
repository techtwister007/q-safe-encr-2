import fs from 'node:fs';
import pg from 'pg';

// int8 (bigint) → number; money values are paise and fit safely in JS numbers
pg.types.setTypeParser(20, (v) => Number(v));
// numeric → number
pg.types.setTypeParser(1700, (v) => Number(v));
// date → plain 'YYYY-MM-DD' string (no timezone shifting)
pg.types.setTypeParser(1082, (v) => v);

/**
 * TLS for hosted databases (Supabase, RDS, Neon…). DATABASE_SSL:
 * - unset or `off`: no TLS (local Postgres, Docker);
 * - `require`: encrypted, certificate not checked (simplest for Supabase);
 * - `verify`: encrypted and the server certificate checked against DATABASE_CA_CERT (PEM text, or a path to the
 *   .crt file; Supabase: Project Settings → Database → SSL certificate).
 * Leave `sslmode` out of the URLs when DATABASE_SSL is set; it is removed so the two settings cannot disagree.
 */
export function sslConfig(env: NodeJS.ProcessEnv = process.env): pg.PoolConfig['ssl'] {
  const mode = (env.DATABASE_SSL ?? 'off').toLowerCase();
  if (mode === 'off' || mode === '') return undefined;
  if (mode === 'require') return { rejectUnauthorized: false };
  if (mode === 'verify') {
    const ca = env.DATABASE_CA_CERT ?? '';
    if (!ca) throw new Error('DATABASE_SSL=verify needs DATABASE_CA_CERT (the PEM text or a path to the certificate file)');
    return { rejectUnauthorized: true, ca: ca.includes('BEGIN CERTIFICATE') ? ca.replace(/\\n/g, '\n') : fs.readFileSync(ca, 'utf8') };
  }
  throw new Error(`DATABASE_SSL must be off, require or verify (got "${mode}")`);
}

function poolConfig(url: string, max: number): pg.PoolConfig {
  const ssl = sslConfig();
  if (!ssl) return { connectionString: url, max };
  const u = new URL(url);
  for (const k of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl']) u.searchParams.delete(k);
  return { connectionString: u.toString(), max, ssl };
}

let appPool: pg.Pool | null = null;
let ownerPool: pg.Pool | null = null;

export function getAppPool(): pg.Pool {
  if (!appPool) {
    appPool = new pg.Pool(poolConfig(process.env.APP_DATABASE_URL ?? 'postgres://vs_app:vs_app@localhost:5432/vectorscale', Number(process.env.DB_POOL_MAX ?? 10)));
  }
  return appPool;
}

export function getOwnerPool(): pg.Pool {
  if (!ownerPool) {
    ownerPool = new pg.Pool(poolConfig(process.env.DATABASE_URL ?? 'postgres://vs_owner:vs@localhost:5432/vectorscale', 3));
  }
  return ownerPool;
}

export async function closePools() {
  await Promise.all([appPool?.end(), ownerPool?.end()]);
  appPool = null;
  ownerPool = null;
}
