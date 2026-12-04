import { actorLabel, hasAgencyPerm, hasPerm, one, q, type Ctx } from '../context.ts';
import { badRequest, forbidden, notFound } from '../errors.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';

type Executor = (ctx: Ctx, payload: any, approval: any) => Promise<unknown>;
const executors = new Map<string, Executor>();
const onReject = new Map<string, Executor>();

/** Modules register what happens when an approval of a given type is approved/rejected. */
export function registerApprovalExecutor(type: string, fn: Executor, rejectFn?: Executor) {
  executors.set(type, fn);
  if (rejectFn) onReject.set(type, rejectFn);
}

export async function requestApproval(ctx: Ctx, input: { business_id?: string | null; agency_id?: string; type: string; summary: string; payload: unknown; approver_level?: 'owner' | 'agency' }) {
  let agencyId = input.agency_id;
  if (!agencyId && input.business_id) agencyId = (await one(ctx, 'SELECT agency_id FROM businesses WHERE id = $1', [input.business_id]))?.agency_id;
  if (!agencyId) throw badRequest('agency_id required');
  const row = await one(ctx, `INSERT INTO approvals (agency_id, business_id, type, summary, payload, approver_level, requested_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [agencyId, input.business_id ?? null, input.type, input.summary, JSON.stringify(input.payload ?? {}), input.approver_level ?? 'owner',
      JSON.stringify({ type: ctx.actor.type, id: ctx.actor.id, name: actorLabel(ctx.actor) })]);
  await emit(ctx, input.business_id ?? null, 'approval.requested', row.id, { type: input.type, summary: input.summary }, agencyId);
  await audit(ctx, { business_id: input.business_id ?? null, agency_id: agencyId, action: 'approval.request', entity: 'approval', entity_id: row.id, after: { type: input.type, summary: input.summary } });
  return row;
}

function canDecide(ctx: Ctx, a: any): boolean {
  if (ctx.actor.type === 'api_key') return false; // agents never approve
  if (a.approver_level === 'agency') return hasAgencyPerm(ctx, a.agency_id, 'agency.write') || (!!a.business_id && ctx.actor.roles[a.business_id] === 'agency') || ctx.actor.platform;
  if (a.business_id) return hasPerm(ctx, a.business_id, 'approvals.decide');
  return hasAgencyPerm(ctx, a.agency_id, 'agency.write');
}

export async function listApprovals(ctx: Ctx, f: { business_id?: string; agency_id?: string; status?: string }) {
  const params: unknown[] = [];
  const where: string[] = [];
  if (f.business_id) { params.push(f.business_id); where.push(`business_id = $${params.length}`); }
  if (f.agency_id) { params.push(f.agency_id); where.push(`agency_id = $${params.length}`); }
  if (f.status) { params.push(f.status); where.push(`status = $${params.length}`); }
  const rows = await q(ctx, `SELECT * FROM approvals ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 200`, params);
  return rows.map((r: any) => ({ ...r, can_decide: canDecide(ctx, r) }));
}

export async function decideApproval(ctx: Ctx, id: string, decision: 'approve' | 'reject', note?: string) {
  const a = await one(ctx, 'SELECT * FROM approvals WHERE id = $1 FOR UPDATE', [id]);
  if (!a) throw notFound('Approval');
  if (a.status !== 'pending') throw badRequest(`Approval already ${a.status}`);
  if (!canDecide(ctx, a)) throw forbidden('You cannot decide this approval');
  const decidedBy = JSON.stringify({ type: ctx.actor.type, id: ctx.actor.id, name: actorLabel(ctx.actor), note: note ?? null });
  if (decision === 'reject') {
    const fn = onReject.get(a.type);
    if (fn) await fn(ctx, a.payload, a);
    await q(ctx, `UPDATE approvals SET status = 'rejected', decided_by = $2, decided_at = $3 WHERE id = $1`, [id, decidedBy, ctx.now]);
    await audit(ctx, { business_id: a.business_id, agency_id: a.agency_id, action: 'approval.reject', entity: 'approval', entity_id: id, reason: note });
    await emit(ctx, a.business_id, 'approval.rejected', id, { type: a.type }, a.agency_id);
    return { ...a, status: 'rejected' };
  }
  const exec = executors.get(a.type);
  let result: unknown = null;
  let status = 'approved';
  if (exec) {
    // execute with the approver's authority
    result = await exec(ctx, a.payload, a);
    status = 'executed';
  }
  await q(ctx, `UPDATE approvals SET status = $2, decided_by = $3, decided_at = $4, result = $5 WHERE id = $1`, [id, status, decidedBy, ctx.now, JSON.stringify(result ?? null)]);
  await audit(ctx, { business_id: a.business_id, agency_id: a.agency_id, action: 'approval.approve', entity: 'approval', entity_id: id, reason: note });
  await emit(ctx, a.business_id, 'approval.approved', id, { type: a.type }, a.agency_id);
  return { ...a, status, result };
}
