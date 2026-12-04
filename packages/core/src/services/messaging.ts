import { hasPerm, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { localDate, localTime, normalizePhone, renderTemplate, zonedTime, addDays } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';

export interface EnqueueInput {
  business_id: string;
  customer_id?: string | null;
  recipient?: 'customer' | 'owner' | 'agency';
  phone?: string | null;
  name?: string | null;
  type: string;
  template_key?: string;
  data?: Record<string, unknown>;
  links?: Record<string, string>;
  send_after?: Date;
  dedupe_key?: string;
  campaign_id?: string | null;
  /** force category (otherwise from template) */
  category?: 'transactional' | 'promotional';
}

export type EnqueueResult = { queued: true; message: any } | { queued: false; reason: string };

export async function getTemplate(ctx: Ctx, businessId: string, key: string) {
  const b = await one<{ vertical: string }>(ctx, 'SELECT vertical FROM businesses WHERE id = $1', [businessId]);
  return one<{ key: string; category: 'transactional' | 'promotional'; body: string }>(ctx,
    `SELECT key, category, body FROM message_templates WHERE key = $1 AND (business_id = $2 OR business_id IS NULL) AND vertical IN ($3, '*')
     ORDER BY (business_id IS NOT NULL) DESC, (vertical <> '*') DESC LIMIT 1`, [key, businessId, b?.vertical ?? '*']);
}

function inQuiet(time: string, quiet: { start: string; end: string }): boolean {
  const { start, end } = quiet;
  return start > end ? time >= start || time < end : time >= start && time < end;
}

/**
 * Create a message request for VectorScale's WhatsApp system. Enforces consent, paused businesses,
 * quiet hours and the daily promotional cap. Never sends anything itself.
 */
export async function enqueueMessage(ctx: Ctx, input: EnqueueInput): Promise<EnqueueResult> {
  const b = await one<{ id: string; name: string; status: string; timezone: string; profile: any }>(ctx, 'SELECT id, name, status, timezone, profile FROM businesses WHERE id = $1', [input.business_id]);
  if (!b) throw notFound('Business');
  if (b.status === 'paused') return { queued: false, reason: 'business_paused' };
  const key = input.template_key ?? input.type;
  const tpl = await getTemplate(ctx, b.id, key);
  if (!tpl) throw badRequest(`Unknown message template ${key}`);
  const category = input.category ?? tpl.category;
  const recipient = input.recipient ?? 'customer';
  let phone = normalizePhone(input.phone ?? null);
  let name = input.name ?? null;
  if (recipient === 'customer' && input.customer_id) {
    const c = await one<{ phone: string | null; name: string; whatsapp_consent: string; merged_into: string | null }>(ctx, 'SELECT phone, name, whatsapp_consent, merged_into FROM customers WHERE id = $1', [input.customer_id]);
    if (!c) throw notFound('Customer');
    if (c.whatsapp_consent === 'opted_out') return { queued: false, reason: 'opted_out' };
    if (category === 'promotional' && c.whatsapp_consent !== 'opted_in') return { queued: false, reason: 'no_marketing_consent' };
    phone = phone ?? c.phone;
    name = name ?? c.name;
  }
  if (recipient === 'owner') phone = phone ?? normalizePhone(b.profile?.owner_phone);
  if (recipient === 'agency') phone = phone ?? normalizePhone((await one<{ p: string | null }>(ctx, 'SELECT vs_agency_alert_phone($1) AS p', [b.id]))?.p ?? null);
  if (!phone) return { queued: false, reason: 'no_phone' };
  if (input.dedupe_key) {
    const exists = await one(ctx, 'SELECT id FROM message_requests WHERE business_id = $1 AND dedupe_key = $2', [b.id, input.dedupe_key]);
    if (exists) return { queued: false, reason: 'duplicate' };
  }
  const f = await flags(ctx, b.id);
  let sendAfter = input.send_after ?? ctx.now;
  if (category === 'promotional') {
    const quiet = f['messaging.quiet_hours'] as { start: string; end: string };
    const t = localTime(sendAfter, b.timezone);
    if (inQuiet(t, quiet)) {
      let day = localDate(sendAfter, b.timezone);
      if (t >= quiet.start && quiet.start > quiet.end) day = addDays(day, 1);
      sendAfter = zonedTime(day, quiet.end, b.timezone);
    }
    // daily cap: count promotional requests scheduled for that local day
    const cap = f['messaging.promo_daily_cap'] as number;
    for (let i = 0; i < 30; i++) {
      const day = localDate(sendAfter, b.timezone);
      const start = zonedTime(day, '00:00', b.timezone);
      const end = zonedTime(addDays(day, 1), '00:00', b.timezone);
      const used = (await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM message_requests WHERE business_id = $1 AND category = 'promotional' AND status <> 'cancelled' AND send_after >= $2 AND send_after < $3`, [b.id, start, end]))!.n;
      if (used < cap) break;
      sendAfter = zonedTime(addDays(day, 1), quiet_end(f), b.timezone);
    }
  }
  const data = { business: b.name, name: name ?? '', ...(input.data ?? {}), ...(input.links ?? {}) };
  const preview = renderTemplate(tpl.body, data).replace(/\s+/g, ' ').trim();
  const row = await one(ctx, `INSERT INTO message_requests (business_id, customer_id, recipient, phone, name, type, category, template_key, data, links, preview_text, send_after, dedupe_key, campaign_id, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [b.id, input.customer_id ?? null, recipient, phone, name, input.type, category, key, JSON.stringify(input.data ?? {}), JSON.stringify(input.links ?? {}), preview, sendAfter, input.dedupe_key ?? null, input.campaign_id ?? null, ctx.now]);
  return { queued: true, message: row };
}

function quiet_end(f: Record<string, any>): string {
  return (f['messaging.quiet_hours'] as { end: string }).end;
}

/** Payload format handed to the WhatsApp system. */
export function messagePayload(m: any, mode: string) {
  return {
    id: m.id, business_id: m.business_id, whatsapp_mode: mode, recipient: m.recipient, phone: m.phone, name: m.name, customer_id: m.customer_id,
    type: m.type, category: m.category, template_key: m.template_key, data: m.data, links: m.links, preview_text: m.preview_text,
    send_after: m.send_after, campaign_id: m.campaign_id,
  };
}

/**
 * Pull API for the WhatsApp system: returns due messages and marks them dispatched.
 * Also used by the push job (which emits message.due events delivered by webhook).
 */
export async function claimDueMessages(ctx: Ctx, f: { business_id?: string; limit?: number }) {
  const params: unknown[] = [ctx.now];
  let where = `status = 'pending' AND send_after <= $1`;
  if (f.business_id) { params.push(f.business_id); where += ` AND business_id = $${params.length}`; }
  else if (!ctx.actor.platform) { params.push(ctx.actor.businessIds); where += ` AND business_id = ANY($${params.length})`; }
  params.push(Math.min(f.limit ?? 100, 500));
  const rows = await q(ctx, `UPDATE message_requests SET status = 'dispatched', dispatched_at = $1, attempts = attempts + 1
    WHERE id IN (SELECT id FROM message_requests WHERE ${where} ORDER BY send_after LIMIT $${params.length} FOR UPDATE SKIP LOCKED) RETURNING *`, params);
  const modes = new Map<string, string>();
  const out = [];
  for (const m of rows) {
    if (!modes.has(m.business_id)) modes.set(m.business_id, (await flags(ctx, m.business_id))['messaging.whatsapp_mode']);
    out.push(messagePayload(m, modes.get(m.business_id)!));
  }
  return out;
}

/** WhatsApp system reports delivery status. */
export async function updateMessageStatus(ctx: Ctx, id: string, status: 'sent' | 'delivered' | 'read' | 'failed' | 'pending', error?: string | null) {
  const m = await one(ctx, 'SELECT * FROM message_requests WHERE id = $1', [id]);
  if (!m) throw notFound('Message');
  requirePerm(ctx, m.business_id, 'outbox.write');
  const order = ['pending', 'dispatched', 'sent', 'delivered', 'read'];
  // never move backwards except retry (pending) after failure
  if (status !== 'failed' && status !== 'pending' && order.indexOf(status) < order.indexOf(m.status)) return m;
  const row = await one(ctx, `UPDATE message_requests SET status = $2, error = $3, status_at = $4 WHERE id = $1 RETURNING *`, [id, status, error ?? null, ctx.now]);
  // a login code must not outlive its delivery
  if (m.type === 'login_otp' && ['sent', 'delivered', 'read', 'failed'].includes(status)) {
    await q(ctx, `UPDATE message_requests SET data = '{}'::jsonb, preview_text = 'Login code (removed after delivery)' WHERE id = $1`, [id]);
  }
  if (status === 'failed') await emit(ctx, m.business_id, 'message.failed', id, { type: m.type, error });
  return row;
}

export async function cancelMessage(ctx: Ctx, id: string) {
  const m = await one(ctx, 'SELECT business_id FROM message_requests WHERE id = $1', [id]);
  if (!m) throw notFound('Message');
  requirePerm(ctx, m.business_id, 'outbox.write');
  return one(ctx, `UPDATE message_requests SET status = 'cancelled', status_at = $2 WHERE id = $1 AND status IN ('pending','dispatched') RETURNING *`, [id, ctx.now]);
}

export async function listMessages(ctx: Ctx, f: { business_id?: string; status?: string; customer_id?: string; type?: string; limit?: number; agency_id?: string }) {
  const params: unknown[] = [];
  const where: string[] = [];
  if (f.business_id) { requirePerm(ctx, f.business_id, 'outbox.read'); params.push(f.business_id); where.push(`m.business_id = $${params.length}`); }
  // login codes are visible only to the WhatsApp system that delivers them, never to staff or agency users
  if (ctx.actor.keyKind !== 'whatsapp' && ctx.actor.type !== 'system') where.push(`m.type <> 'login_otp'`);
  if (f.agency_id) { params.push(f.agency_id); where.push(`b.agency_id = $${params.length}`); }
  if (f.status) { params.push(f.status); where.push(`m.status = $${params.length}`); }
  if (f.customer_id) { params.push(f.customer_id); where.push(`m.customer_id = $${params.length}`); }
  if (f.type) { params.push(f.type); where.push(`m.type = $${params.length}`); }
  params.push(Math.min(f.limit ?? 100, 500));
  return q(ctx, `SELECT m.*, b.name AS business_name FROM message_requests m JOIN businesses b ON b.id = m.business_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.created_at DESC LIMIT $${params.length}`, params);
}

export async function outboxStats(ctx: Ctx, agencyId: string) {
  return q(ctx, `SELECT b.id AS business_id, b.name, m.status, m.category, count(*)::int AS n FROM message_requests m JOIN businesses b ON b.id = m.business_id
    WHERE b.agency_id = $1 AND m.created_at > now() - interval '30 days' GROUP BY 1,2,3,4 ORDER BY 2`, [agencyId]);
}

/** Consent changes from the counter, the WhatsApp system (STOP / opt-in) or the customer. */
export async function setConsent(ctx: Ctx, businessId: string, customerId: string, status: 'opted_in' | 'opted_out', source: string) {
  requirePerm(ctx, businessId, 'consent.write');
  const c = await one(ctx, 'SELECT id, whatsapp_consent FROM customers WHERE id = $1 AND business_id = $2', [customerId, businessId]);
  if (!c) throw notFound('Customer');
  await q(ctx, 'UPDATE customers SET whatsapp_consent = $2 WHERE id = $1', [customerId, status]);
  await q(ctx, 'INSERT INTO consent_events (business_id, customer_id, status, source, created_at) VALUES ($1,$2,$3,$4,$5)', [businessId, customerId, status, source, ctx.now]);
  if (status === 'opted_out') {
    await q(ctx, `UPDATE message_requests SET status = 'cancelled', status_at = $2 WHERE customer_id = $1 AND status = 'pending'`, [customerId, ctx.now]);
  }
  await audit(ctx, { business_id: businessId, action: 'consent.set', entity: 'customer', entity_id: customerId, before: c.whatsapp_consent, after: status, reason: source });
  await emit(ctx, businessId, 'consent.changed', customerId, { status, source });
  return { customer_id: customerId, whatsapp_consent: status };
}

export async function listTemplates(ctx: Ctx, businessId: string) {
  const b = await one<{ vertical: string }>(ctx, 'SELECT vertical FROM businesses WHERE id = $1', [businessId]);
  const rows = await q(ctx, `SELECT DISTINCT ON (key) key, category, body, business_id IS NOT NULL AS overridden FROM message_templates
    WHERE (business_id = $1 OR business_id IS NULL) AND vertical IN ($2,'*') ORDER BY key, (business_id IS NOT NULL) DESC, (vertical <> '*') DESC`, [businessId, b?.vertical]);
  return rows;
}

export async function overrideTemplate(ctx: Ctx, businessId: string, key: string, body: string | null) {
  if (!hasPerm(ctx, businessId, 'flags.write')) requirePerm(ctx, businessId, 'campaigns.write');
  const base = await getTemplate(ctx, businessId, key);
  if (!base) throw notFound('Template');
  if (body === null) {
    await q(ctx, `DELETE FROM message_templates WHERE business_id = $1 AND key = $2`, [businessId, key]);
  } else {
    await q(ctx, `INSERT INTO message_templates (vertical, business_id, key, category, body) VALUES ('*',$1,$2,$3,$4)
      ON CONFLICT (vertical, coalesce(business_id::text, ''), key) DO UPDATE SET body = EXCLUDED.body, updated_at = now()`, [businessId, key, base.category, body]);
  }
  await audit(ctx, { business_id: businessId, action: 'template.override', entity: 'message_template', entity_id: key, before: base.body, after: body });
  return getTemplate(ctx, businessId, key);
}

/** Platform/agency-wide template text (all businesses without an override). */
export async function setGlobalTemplate(ctx: Ctx, key: string, body: string, category?: 'transactional' | 'promotional') {
  if (!ctx.actor.platform) throw badRequest('Only platform admins can edit global templates');
  const before = await one(ctx, `SELECT body, category FROM message_templates WHERE business_id IS NULL AND vertical = '*' AND key = $1`, [key]);
  await q(ctx, `INSERT INTO message_templates (vertical, business_id, key, category, body) VALUES ('*', NULL, $1, $2, $3)
    ON CONFLICT (vertical, coalesce(business_id::text, ''), key) DO UPDATE SET body = EXCLUDED.body, category = EXCLUDED.category, updated_at = now()`, [key, category ?? before?.category ?? 'transactional', body]);
  await audit(ctx, { action: 'template.global', entity: 'message_template', entity_id: key, before: before?.body ?? null, after: body });
  return { key, body };
}
