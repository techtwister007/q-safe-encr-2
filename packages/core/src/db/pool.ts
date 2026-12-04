import pg from 'pg';

// int8 (bigint) → number; money values are paise and fit safely in JS numbers
pg.types.setTypeParser(20, (v) => Number(v));
// numeric → number
pg.types.setTypeParser(1700, (v) => Number(v));
// date → plain 'YYYY-MM-DD' string (no timezone shifting)
pg.types.setTypeParser(1082, (v) => v);

let appPool: pg.Pool | null = null;
let ownerPool: pg.Pool | null = null;

export function getAppPool(): pg.Pool {
  if (!appPool) {
    appPool = new pg.Pool({ connectionString: process.env.APP_DATABASE_URL ?? 'postgres://vs_app:vs_app@localhost:5432/vectorscale', max: 10 });
  }
  return appPool;
}

export function getOwnerPool(): pg.Pool {
  if (!ownerPool) {
    ownerPool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://vs_owner:vs@localhost:5432/vectorscale', max: 3 });
  }
  return ownerPool;
}

export async function closePools() {
  await Promise.all([appPool?.end(), ownerPool?.end()]);
  appPool = null;
  ownerPool = null;
}
