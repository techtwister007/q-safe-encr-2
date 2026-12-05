import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getOwnerPool, closePools } from './pool.ts';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function migrate({ reset = false } = {}) {
  const pool = getOwnerPool();
  const appPassword = process.env.APP_DB_PASSWORD ?? 'vs_app';
  await pool.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'vs_app') THEN
      CREATE ROLE vs_app LOGIN PASSWORD '${appPassword.replace(/'/g, "''")}' NOBYPASSRLS;
    END IF; END $$;`);
  if (reset) {
    // a reset drops every table; never let it touch a hosted database by accident
    const url = process.env.DATABASE_URL ?? '';
    if (/supabase\.(co|com)|pooler\.supabase|rds\.amazonaws\.com|neon\.tech/.test(url) && process.env.ALLOW_HOSTED_RESET !== 'yes') {
      throw new Error('Refusing to reset a hosted database (DATABASE_URL points to a cloud provider). Reset only local databases.');
    }
    await pool.query('DROP SCHEMA IF EXISTS wa CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  }
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    } finally {
      client.release();
    }
  }
  await pool.query(`GRANT USAGE ON SCHEMA public TO vs_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO vs_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vs_app;
    REVOKE ALL ON schema_migrations FROM vs_app;`);
  // Supabase: its Data API roles (anon, authenticated) get access to new tables by default. This app never uses the
  // Data API, so close that door on every run (it does nothing on plain Postgres, where these roles don't exist).
  await pool.query(`DO $$ DECLARE r text; s text; BEGIN
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
        FOREACH s IN ARRAY ARRAY['public', 'wa'] LOOP
          IF EXISTS (SELECT FROM pg_namespace WHERE nspname = s) THEN
            EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I', s, r);
            EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM %I', s, r);
            EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA %I FROM %I', s, r);
            EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON TABLES FROM %I', s, r);
            EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON SEQUENCES FROM %I', s, r);
            EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I REVOKE ALL ON FUNCTIONS FROM %I', s, r);
          END IF;
        END LOOP;
      END IF;
    END LOOP; END $$;`);
  // WhatsApp engine schema (same grants, same row-level security)
  await pool.query(`DO $$ BEGIN IF EXISTS (SELECT FROM pg_namespace WHERE nspname = 'wa') THEN
    GRANT USAGE ON SCHEMA wa TO vs_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA wa TO vs_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA wa TO vs_app;
  END IF; END $$;`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  migrate({ reset: process.argv.includes('--reset') })
    .then(() => { console.log('migrations applied'); return closePools(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
