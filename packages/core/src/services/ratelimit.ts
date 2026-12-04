import { q, withTx, SYSTEM } from '../context.ts';

/**
 * Fixed-window rate limit stored in Postgres, so every app instance shares the same counters.
 * Returns true when the call is allowed.
 */
export async function rateLimit(key: string, max: number, windowMs: number, now = new Date()): Promise<boolean> {
  const rows = await withTx(SYSTEM, (ctx) => q<{ n: number }>(ctx, `
    INSERT INTO rate_limits (key, n, reset_at) VALUES ($1, 1, $2::timestamptz + ($3 || ' milliseconds')::interval)
    ON CONFLICT (key) DO UPDATE SET
      n = CASE WHEN rate_limits.reset_at <= $2 THEN 1 ELSE rate_limits.n + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at <= $2 THEN excluded.reset_at ELSE rate_limits.reset_at END
    RETURNING n`, [key.slice(0, 300), now, String(windowMs)]));
  return rows[0].n <= max;
}

/** Remove expired counters (run from the background jobs). */
export async function cleanupRateLimits(now = new Date()) {
  return withTx(SYSTEM, async (ctx) => (await q(ctx, 'DELETE FROM rate_limits WHERE reset_at < $1 RETURNING 1', [now])).length);
}
