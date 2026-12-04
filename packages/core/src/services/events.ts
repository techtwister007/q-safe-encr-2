import { actorLabel, one, q, type Ctx } from '../context.ts';

/** Record a domain event and queue webhook deliveries for subscribed endpoints. */
export async function emit(ctx: Ctx, businessId: string | null, type: string, entityId: string | null, payload: Record<string, unknown> = {}, agencyIdHint: string | null = null) {
  let agencyId: string | null = agencyIdHint;
  if (businessId) agencyId = (await one<{ agency_id: string }>(ctx, 'SELECT agency_id FROM businesses WHERE id = $1', [businessId]))?.agency_id ?? null;
  const ev = await one<{ id: number; created_at: string }>(ctx,
    `INSERT INTO events (business_id, agency_id, type, entity_id, payload, actor, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, created_at`,
    [businessId, agencyId, type, entityId, JSON.stringify(payload), JSON.stringify({ type: ctx.actor.type, name: actorLabel(ctx.actor) }), ctx.now]);
  if (agencyId) {
    const endpoints = await q<{ id: string; events: string[] }>(ctx,
      `SELECT id, events FROM webhook_endpoints WHERE agency_id = $1 AND active AND (business_id IS NULL OR business_id = $2)`, [agencyId, businessId]);
    for (const ep of endpoints) {
      if (!ep.events.includes('*') && !ep.events.includes(type) && !ep.events.some((e) => e.endsWith('.*') && type.startsWith(e.slice(0, -1)))) continue;
      await q(ctx, `INSERT INTO webhook_deliveries (endpoint_id, agency_id, business_id, event_type, payload, next_attempt_at) VALUES ($1,$2,$3,$4,$5,$6)`,
        [ep.id, agencyId, businessId, type, JSON.stringify({ id: ev!.id, type, business_id: businessId, entity_id: entityId, data: payload, created_at: ctx.now.toISOString() }), ctx.now]);
    }
  }
  return ev;
}

export async function listEvents(ctx: Ctx, businessId: string, f: { type?: string; since_id?: number; limit?: number }) {
  const params: unknown[] = [businessId];
  let where = 'business_id = $1';
  if (f.type) { params.push(f.type); where += ` AND type = $${params.length}`; }
  if (f.since_id) { params.push(f.since_id); where += ` AND id > $${params.length}`; }
  params.push(Math.min(f.limit ?? 100, 500));
  return q(ctx, `SELECT * FROM events WHERE ${where} ORDER BY id ASC LIMIT $${params.length}`, params);
}
