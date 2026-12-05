/**
 * Production operations: config checks, error alerts, job locking/heartbeats and health checks.
 */
import { getAppPool, getOwnerPool } from '../db/pool.ts';

// ───────── config ─────────
export const isProduction = () => process.env.NODE_ENV === 'production';

/** Refuse to start in production with unsafe settings. Returns the list of problems (empty = ok). */
export function productionConfigProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const p: string[] = [];
  const secret = env.VS_SECRET ?? '';
  if (secret.length < 32 || /change-me|dev-secret|test/i.test(secret)) p.push('VS_SECRET must be a random value of at least 32 characters (e.g. `openssl rand -hex 32`).');
  if (!env.PUBLIC_BASE_URL?.startsWith('https://')) p.push('PUBLIC_BASE_URL must be the https:// address of the site (e.g. https://vectorscale.in).');
  if (env.SHORT_BASE_URL && !env.SHORT_BASE_URL.startsWith('https://')) p.push('SHORT_BASE_URL must start with https://');
  for (const [k, def] of [['DATABASE_URL', 'vs_owner:vs@'], ['APP_DATABASE_URL', 'vs_app:vs_app@']] as const) {
    if (!env[k]) p.push(`${k} must be set.`);
    else if (env[k]!.includes(def)) p.push(`${k} uses the default development password.`);
  }
  if (!env.APP_DB_PASSWORD || env.APP_DB_PASSWORD === 'vs_app') p.push('APP_DB_PASSWORD must be set to a strong password (it is given to the restricted vs_app role).');
  // hosts that replace the disk on every deploy would silently lose uploaded photos
  if ((env.RAILWAY_ENVIRONMENT || env.RENDER || env.FLY_APP_NAME) && !env.MEDIA_S3_BUCKET) p.push('This host does not keep files between deploys: set MEDIA_S3_* (Cloudflare R2) so uploaded photos are not lost.');
  if (/supabase\.(co|com)/.test(env.DATABASE_URL ?? '') && !env.DATABASE_SSL) p.push('Supabase requires TLS: set DATABASE_SSL=require (or verify with DATABASE_CA_CERT).');
  if (/:6543\//.test(env.DATABASE_URL ?? '') || /:6543\//.test(env.APP_DATABASE_URL ?? '')) p.push("Use Supabase's session pooler (port 5432) or the direct connection, not the transaction pooler (port 6543): background jobs need session locks.");
  return p;
}

// ───────── error alerts ─────────
const lastAlert = new Map<string, number>();
/**
 * Log an error as one JSON line and, if ALERT_WEBHOOK_URL is set (Slack/Discord/Google Chat style incoming webhook),
 * post a short alert. The same error is alerted at most once per 10 minutes.
 */
export async function reportError(err: unknown, context: Record<string, unknown> = {}, fetcher: typeof fetch = fetch) {
  const e = err instanceof Error ? err : new Error(String(err));
  const line = { level: 'error', time: new Date().toISOString(), message: e.message, stack: e.stack?.split('\n').slice(0, 6).join('\n'), ...context };
  console.error(JSON.stringify(line));
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return false;
  const sig = `${context.where ?? ''}:${e.message}`.slice(0, 200);
  const now = Date.now();
  if ((lastAlert.get(sig) ?? 0) > now - 10 * 60000) return false;
  lastAlert.set(sig, now);
  const text = `⚠️ VectorScale ${process.env.APP_ENV ?? process.env.NODE_ENV ?? ''} error${context.where ? ` in ${context.where}` : ''}: ${e.message}`;
  try {
    await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(5000) });
    return true;
  } catch { return false; }
}

// ───────── jobs ─────────
const JOB_LOCK_IDS: Record<string, number> = { automations: 7301, webhooks: 7302, cleanup: 7303 };

/**
 * Run a background job on exactly one app instance at a time (Postgres advisory lock), and record a heartbeat
 * in job_runs. Returns null when another instance holds the lock.
 */
export async function runJob<T>(name: keyof typeof JOB_LOCK_IDS | string, fn: () => Promise<T>): Promise<T | null> {
  const client = await getOwnerPool().connect();
  const lockId = JOB_LOCK_IDS[name] ?? 7399;
  try {
    const got = (await client.query('SELECT pg_try_advisory_lock($1) AS ok', [lockId])).rows[0].ok;
    if (!got) return null;
    try {
      const r = await fn();
      await client.query(`INSERT INTO job_runs (job, last_ok_at) VALUES ($1, now()) ON CONFLICT (job) DO UPDATE SET last_ok_at = now()`, [name]);
      return r;
    } catch (e) {
      await client.query(`INSERT INTO job_runs (job, last_error_at, last_error) VALUES ($1, now(), $2) ON CONFLICT (job) DO UPDATE SET last_error_at = now(), last_error = $2`, [name, String((e as Error).message).slice(0, 500)]);
      await reportError(e, { where: `job:${name}` });
      return null;
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [lockId]);
    }
  } finally {
    client.release();
  }
}

// ───────── health ─────────
/** Liveness + database reachability (for load balancers and uptime monitors). */
export async function healthCheck() {
  const t = Date.now();
  try {
    await getAppPool().query('SELECT 1');
    return { ok: true, db_ms: Date.now() - t };
  } catch (e) {
    return { ok: false, db_ms: Date.now() - t, error: 'database unreachable' };
  }
}

/**
 * Deeper check for monitoring: background jobs ran recently, messages are not stuck, webhooks not failing.
 * `ok` is false when something needs attention.
 */
export async function deepHealth(opts: { jobsEnabled: boolean; now?: Date } = { jobsEnabled: true }) {
  const now = opts.now ?? new Date();
  const base = await healthCheck();
  if (!base.ok) return { ...base, problems: ['database unreachable'] };
  const pool = getOwnerPool();
  const jobs = (await pool.query('SELECT job, last_ok_at, last_error_at, last_error FROM job_runs')).rows;
  const problems: string[] = [];
  const age = (job: string) => { const r = jobs.find((j) => j.job === job); return r?.last_ok_at ? Math.round((now.getTime() - new Date(r.last_ok_at).getTime()) / 60000) : null; };
  const autoAge = age('automations');
  if (opts.jobsEnabled && (autoAge === null || autoAge > 20)) problems.push(`automations last ran ${autoAge === null ? 'never' : `${autoAge} min ago`}`);
  const stuck = (await pool.query(`SELECT count(*)::int AS n FROM message_requests WHERE status = 'pending' AND send_after < $1::timestamptz - interval '2 hours'`, [now])).rows[0].n;
  if (stuck > 0) problems.push(`${stuck} messages waiting over 2 hours (is the WhatsApp system pulling?)`);
  const failedHooks = (await pool.query(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE status = 'failed' AND created_at > $1::timestamptz - interval '1 day'`, [now])).rows[0].n;
  if (failedHooks > 0) problems.push(`${failedHooks} webhook deliveries failed in the last day`);
  return { ok: problems.length === 0, db_ms: base.db_ms, jobs: jobs.map((j) => ({ ...j, minutes_since_ok: age(j.job) })), stuck_messages: stuck, failed_webhooks_24h: failedHooks, problems };
}
