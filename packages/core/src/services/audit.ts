import { actorLabel, one, q, type Ctx } from '../context.ts';

export async function audit(
  ctx: Ctx,
  e: { business_id?: string | null; agency_id?: string | null; action: string; entity: string; entity_id?: string | null; before?: unknown; after?: unknown; reason?: string | null },
) {
  ctx.changes.push({ action: e.action, entity: e.entity, entity_id: e.entity_id ?? null, before: e.before ?? null, after: e.after ?? null, business_id: e.business_id ?? null });
  let agencyId = e.agency_id ?? null;
  if (!agencyId && e.business_id) {
    agencyId = (await one<{ agency_id: string }>(ctx, 'SELECT agency_id FROM businesses WHERE id = $1', [e.business_id]))?.agency_id ?? null;
  }
  await q(ctx,
    `INSERT INTO audit_log (business_id, agency_id, actor_type, actor_id, actor_name, action, entity, entity_id, before, after, reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [e.business_id ?? null, agencyId, ctx.actor.type === 'api_key' ? 'agent' : ctx.actor.type, ctx.actor.id, actorLabel(ctx.actor), e.action, e.entity,
      e.entity_id ?? null, e.before === undefined ? null : JSON.stringify(e.before), e.after === undefined ? null : JSON.stringify(e.after), e.reason ?? null]);
}

export async function listAudit(ctx: Ctx, f: { business_id?: string; agency_id?: string; entity?: string; entity_id?: string; limit?: number; before_id?: number }) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.business_id) { params.push(f.business_id); where.push(`business_id = $${params.length}`); }
  if (f.agency_id) { params.push(f.agency_id); where.push(`agency_id = $${params.length}`); }
  if (f.entity) { params.push(f.entity); where.push(`entity = $${params.length}`); }
  if (f.entity_id) { params.push(f.entity_id); where.push(`entity_id = $${params.length}`); }
  if (f.before_id) { params.push(f.before_id); where.push(`id < $${params.length}`); }
  params.push(Math.min(f.limit ?? 100, 500));
  return q(ctx, `SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT $${params.length}`, params);
}
