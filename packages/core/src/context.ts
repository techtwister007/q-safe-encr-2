import type pg from 'pg';
import { getAppPool } from './db/pool.ts';
import { forbidden } from './errors.ts';
import type { AgencyPermission, BusinessRole, Permission } from './permissions.ts';

export interface Actor {
  type: 'user' | 'api_key' | 'system' | 'public';
  id: string | null;
  name: string;
  platform: boolean;
  /** agencies where actor is agency admin (full agency rows) */
  agencyIds: string[];
  /** businesses the actor can touch */
  businessIds: string[];
  /** business permissions per business id */
  perms: Record<string, Permission[]>;
  /** agency permissions per agency id */
  agencyPerms: Record<string, AgencyPermission[]>;
  roles: Record<string, BusinessRole | 'agency'>;
  keyKind?: 'agent' | 'whatsapp' | 'integration';
  riskyRequiresApproval?: boolean;
  /** staff member linked to the user (for staff role) */
  staffIds?: Record<string, string | null>;
}

export interface Ctx {
  db: pg.PoolClient;
  actor: Actor;
  now: Date;
  dryRun: boolean;
  /** collected audit entries (used for dry-run diffs) */
  changes: { action: string; entity: string; entity_id: string | null; before: unknown; after: unknown; business_id: string | null }[];
  /** callbacks to run after commit */
  afterCommit: (() => Promise<void> | void)[];
}

export const SYSTEM: Actor = {
  type: 'system', id: null, name: 'system', platform: true, agencyIds: [], businessIds: [], perms: {}, agencyPerms: {}, roles: {},
};

/** Anonymous visitor of one business's public pages. `perms` lets a specific public form do exactly one thing (e.g. a booking request). */
export function publicActor(businessId: string, perms: Permission[] = []): Actor {
  return { type: 'public', id: null, name: 'public', platform: false, agencyIds: [], businessIds: [businessId], perms: { [businessId]: perms }, agencyPerms: {}, roles: {} };
}

export function actorLabel(a: Actor): string {
  if (a.type === 'api_key') return `agent:${a.name}`;
  if (a.type === 'user') return `user:${a.name}`;
  return a.type;
}

export interface TxOptions { dryRun?: boolean; now?: Date }

export class DryRunRollback extends Error {
  constructor(public result: unknown, public changes: Ctx['changes']) { super('dry run'); }
}

/** Run fn inside a transaction with row-level security settings for the actor. */
export async function withTx<T>(actor: Actor, fn: (ctx: Ctx) => Promise<T>, opts: TxOptions = {}): Promise<T> {
  const client = await getAppPool().connect();
  const ctx: Ctx = { db: client, actor, now: opts.now ?? new Date(), dryRun: !!opts.dryRun, changes: [], afterCommit: [] };
  try {
    await client.query('BEGIN');
    await applySettings(client, actor);
    const result = await fn(ctx);
    if (ctx.dryRun) {
      await client.query('ROLLBACK');
      throw new DryRunRollback(result, ctx.changes);
    }
    await client.query('COMMIT');
    for (const cb of ctx.afterCommit) {
      try { await cb(); } catch (e) { console.error('afterCommit failed', e); }
    }
    return result;
  } catch (e) {
    if (!(e instanceof DryRunRollback)) await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Dry-run helper: returns { result, changes } without committing. */
export async function dryRun<T>(actor: Actor, fn: (ctx: Ctx) => Promise<T>, opts: TxOptions = {}) {
  try {
    await withTx(actor, fn, { ...opts, dryRun: true });
    throw new Error('unreachable');
  } catch (e) {
    if (e instanceof DryRunRollback) return { dry_run: true, result: e.result as T, changes: e.changes };
    throw e;
  }
}

async function applySettings(client: pg.PoolClient, actor: Actor) {
  await client.query(
    `SELECT set_config('app.platform', $1, true), set_config('app.business_ids', $2, true), set_config('app.agency_ids', $3, true)`,
    [actor.platform ? 'on' : 'off', actor.businessIds.join(','), actor.agencyIds.join(',')],
  );
}

/** Temporarily widen scope to a business (used by public handlers after resolving business). */
export async function scopeTo(ctx: Ctx, businessId: string) {
  if (!ctx.actor.platform && !ctx.actor.businessIds.includes(businessId)) {
    ctx.actor = { ...ctx.actor, businessIds: [...ctx.actor.businessIds, businessId] };
  }
  await applySettings(ctx.db, ctx.actor);
}

export function hasPerm(ctx: Ctx, businessId: string, perm: Permission): boolean {
  const a = ctx.actor;
  if (a.type === 'system') return true;
  if (a.platform && a.type === 'user') return true;
  return !!a.perms[businessId]?.includes(perm);
}

export function requirePerm(ctx: Ctx, businessId: string, perm: Permission) {
  if (!hasPerm(ctx, businessId, perm)) throw forbidden(`Missing permission ${perm}`);
}

export function hasAgencyPerm(ctx: Ctx, agencyId: string, perm: AgencyPermission): boolean {
  const a = ctx.actor;
  if (a.type === 'system' || (a.platform && a.type === 'user')) return true;
  return !!a.agencyPerms[agencyId]?.includes(perm);
}

export function requireAgencyPerm(ctx: Ctx, agencyId: string, perm: AgencyPermission) {
  if (!hasAgencyPerm(ctx, agencyId, perm)) throw forbidden(`Missing agency permission ${perm}`);
}

/** True when the actor is an AI agent whose risky actions need human approval. */
export function needsApproval(ctx: Ctx): boolean {
  return ctx.actor.type === 'api_key' && ctx.actor.keyKind === 'agent' && ctx.actor.riskyRequiresApproval !== false;
}

export async function q<T = any>(ctx: Ctx, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await ctx.db.query(sql, params as any[]);
  return r.rows as T[];
}

export async function one<T = any>(ctx: Ctx, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await ctx.db.query(sql, params as any[]);
  return (r.rows[0] as T) ?? null;
}
