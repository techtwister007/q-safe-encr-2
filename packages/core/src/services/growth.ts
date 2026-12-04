import { hasPerm, needsApproval, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { addDays, localDate, monthOf, signToken } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { enqueueMessage } from './messaging.ts';
import { registerApprovalExecutor, requestApproval } from './approvals.ts';
import { customerLinks, siteBase } from './urls.ts';
import { attribution, customerMetrics, feedbackMetrics, growthMetrics, highlights, insights, monthPeriod } from './metrics.ts';

// ───────── Segments ─────────
export const SEGMENTS = {
  all_opted_in: 'Everyone who agreed to receive offers',
  due_for_revisit: 'Past their usual revisit time for their last service',
  inactive: 'Not visited for N days (params.days, default 60)',
  birthdays_week: 'Birthday or anniversary in the next 7 days',
  top_spenders: 'Highest total spend (params.limit, default 50)',
  members_expiring: 'Membership / package / prepaid expiring in N days (params.days, default 30)',
  unused_sessions: 'Package sessions left but not used for N days (params.days, default 45)',
  tag: 'Customers with a tag (params.tag)',
} as const;
export type SegmentKey = keyof typeof SEGMENTS;
export interface Segment { key: SegmentKey; params?: Record<string, any> }

export async function segmentCustomers(ctx: Ctx, businessId: string, seg: Segment): Promise<{ id: string; name: string; phone: string | null; whatsapp_consent: string; reason?: string }[]> {
  requirePerm(ctx, businessId, 'campaigns.read');
  return segmentQuery(ctx, businessId, seg);
}

async function segmentQuery(ctx: Ctx, businessId: string, seg: Segment): Promise<{ id: string; name: string; phone: string | null; whatsapp_consent: string; reason?: string }[]> {
  const p = seg.params ?? {};
  const base = `SELECT c.id, c.name, c.phone, c.whatsapp_consent FROM customers c WHERE c.business_id = $1 AND c.merged_into IS NULL`;
  const today = localDate(ctx.now);
  switch (seg.key) {
    case 'all_opted_in':
      return q(ctx, `${base} AND c.whatsapp_consent = 'opted_in' ORDER BY c.name`, [businessId]);
    case 'inactive': {
      const days = Number(p.days ?? 60);
      return q(ctx, `${base} AND c.last_visit_at < $2 ORDER BY c.last_visit_at DESC`, [businessId, new Date(ctx.now.getTime() - days * 86400000)]);
    }
    case 'top_spenders':
      return q(ctx, `${base} AND c.total_spent_paise > 0 ORDER BY c.total_spent_paise DESC LIMIT $2`, [businessId, Number(p.limit ?? 50)]);
    case 'tag':
      if (!p.tag) throw badRequest('params.tag required');
      return q(ctx, `${base} AND $2 = ANY(c.tags) ORDER BY c.name`, [businessId, p.tag]);
    case 'birthdays_week': {
      const days = Array.from({ length: 7 }, (_, i) => addDays(today, i).slice(5));
      return q(ctx, `${base} AND (to_char(c.birthday, 'MM-DD') = ANY($2) OR to_char(c.anniversary, 'MM-DD') = ANY($2)) ORDER BY c.name`, [businessId, days]);
    }
    case 'members_expiring': {
      const days = Number(p.days ?? 30);
      return q(ctx, `${base} AND EXISTS (SELECT 1 FROM customer_entitlements e WHERE e.customer_id = c.id AND e.status = 'active' AND e.expires_at >= $2 AND e.expires_at < $3) ORDER BY c.name`,
        [businessId, ctx.now, new Date(ctx.now.getTime() + days * 86400000)]);
    }
    case 'unused_sessions': {
      const days = Number(p.days ?? (await flags(ctx, businessId))['entitlements.unused_session_days']);
      return q(ctx, `${base} AND EXISTS (SELECT 1 FROM customer_entitlements e WHERE e.customer_id = c.id AND e.status = 'active' AND e.type = 'package'
          AND (SELECT coalesce(sum(delta),0) FROM ledger_entries le WHERE le.entitlement_id = e.id AND le.kind = 'session') > 0
          AND coalesce((SELECT max(created_at) FROM ledger_entries le WHERE le.entitlement_id = e.id AND le.kind = 'session' AND le.delta < 0), e.starts_at) < $2) ORDER BY c.name`,
        [businessId, new Date(ctx.now.getTime() - days * 86400000)]);
    }
    case 'due_for_revisit': {
      const rows = await revisitDue(ctx, businessId);
      return rows.map((r) => ({ id: r.customer_id, name: r.name, phone: r.phone, whatsapp_consent: r.whatsapp_consent, reason: `${r.days} days since ${r.service}` }));
    }
    default:
      throw badRequest(`Unknown segment ${(seg as any).key}`);
  }
}

/** Customers whose last visit included a service with a revisit interval that has now passed (and who have no upcoming booking). */
export async function revisitDue(ctx: Ctx, businessId: string) {
  return q(ctx, `SELECT c.id AS customer_id, c.name, c.phone, c.whatsapp_consent, x.order_id, x.service, x.revisit_min_days,
      (($2::timestamptz AT TIME ZONE $3)::date - (c.last_visit_at AT TIME ZONE $3)::date) AS days
    FROM customers c
    JOIN LATERAL (SELECT o.id AS order_id, i.name AS service, i.revisit_min_days, i.revisit_max_days FROM orders o
        JOIN order_lines l ON l.order_id = o.id JOIN catalogue_items i ON i.id = l.item_id
        WHERE o.customer_id = c.id AND o.status = 'completed' AND l.kind = 'service' AND i.revisit_min_days IS NOT NULL
        ORDER BY o.created_at DESC, i.revisit_min_days ASC LIMIT 1) x ON true
    WHERE c.business_id = $1 AND c.merged_into IS NULL AND c.last_visit_at IS NOT NULL
      AND c.last_visit_at <= $2::timestamptz - make_interval(days => x.revisit_min_days)
      AND c.last_visit_at > $2::timestamptz - make_interval(days => coalesce(x.revisit_max_days, x.revisit_min_days) + 60)
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id = c.id AND b.status IN ('requested','confirmed') AND coalesce(b.start_at, $2) >= $2)
    ORDER BY days DESC`, [businessId, ctx.now, (await one(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [businessId])).timezone]);
}

// ───────── Campaigns ─────────
const CAMPAIGN_TEMPLATES = ['campaign', 'win_back', 'festival_wish', 'birthday_wish'];

export async function previewSegment(ctx: Ctx, businessId: string, seg: Segment) {
  const all = await segmentCustomers(ctx, businessId, seg);
  const reachable = all.filter((c) => c.phone && c.whatsapp_consent === 'opted_in');
  return { total: all.length, reachable: reachable.length, not_opted_in: all.filter((c) => c.whatsapp_consent !== 'opted_in').length, sample: reachable.slice(0, 10).map((c) => ({ id: c.id, name: c.name })) };
}

export async function createCampaign(ctx: Ctx, businessId: string, input: { name: string; segment: Segment; template_key?: string; data?: Record<string, unknown>; scheduled_at?: string | null }) {
  requirePerm(ctx, businessId, 'campaigns.write');
  const key = input.template_key ?? 'campaign';
  if (!CAMPAIGN_TEMPLATES.includes(key)) throw badRequest(`template_key must be one of ${CAMPAIGN_TEMPLATES.join(', ')}`);
  if (!(input.segment?.key in SEGMENTS)) throw badRequest('Unknown segment');
  if (!input.name?.trim()) throw badRequest('Name required');
  const audience = await previewSegment(ctx, businessId, input.segment);
  const row = await one(ctx, `INSERT INTO campaigns (business_id, name, segment, template_key, data, scheduled_at, stats, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [businessId, input.name.trim(), JSON.stringify(input.segment), key, JSON.stringify(input.data ?? {}), input.scheduled_at ?? null, JSON.stringify({ audience: audience.reachable }),
      JSON.stringify({ type: ctx.actor.type, id: ctx.actor.id }), ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'campaign.create', entity: 'campaign', entity_id: row.id, after: row });
  return { ...row, audience };
}

export async function getCampaign(ctx: Ctx, businessId: string, id: string) {
  requirePerm(ctx, businessId, 'campaigns.read');
  const c = await one(ctx, 'SELECT * FROM campaigns WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!c) throw notFound('Campaign');
  const msgs = await q(ctx, `SELECT status, count(*)::int AS n FROM message_requests WHERE campaign_id = $1 GROUP BY 1`, [id]);
  let results = null;
  if (c.sent_at) {
    const f = await flags(ctx, businessId);
    const w = f['attribution.window_days'] as number;
    const r = await one(ctx, `SELECT count(DISTINCT o.customer_id)::int AS customers, coalesce(sum(o.total_paise),0)::int AS revenue FROM orders o
      WHERE o.business_id = $1 AND o.status = 'completed' AND o.created_at >= $2 AND o.created_at < $2::timestamptz + make_interval(days => $3)
        AND o.customer_id IN (SELECT customer_id FROM message_requests WHERE campaign_id = $4 AND status IN ('dispatched','sent','delivered','read'))`, [businessId, c.sent_at, w, id]);
    results = { returned_customers: r.customers, revenue_paise: r.revenue, window_days: w };
  }
  return { ...c, messages: Object.fromEntries(msgs.map((m: any) => [m.status, m.n])), results };
}

export async function listCampaigns(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'campaigns.read');
  return q(ctx, 'SELECT * FROM campaigns WHERE business_id = $1 ORDER BY created_at DESC', [businessId]);
}

/** Owner approves directly; anyone else (agency staff, AI agents) creates an approval for the owner. */
export async function submitCampaign(ctx: Ctx, businessId: string, id: string) {
  requirePerm(ctx, businessId, 'campaigns.write');
  const c = await one(ctx, 'SELECT * FROM campaigns WHERE id = $1 AND business_id = $2 FOR UPDATE', [id, businessId]);
  if (!c) throw notFound('Campaign');
  if (c.status !== 'draft') throw badRequest(`Campaign is ${c.status}`);
  const isOwner = ctx.actor.roles?.[businessId] === 'owner';
  if (isOwner && hasPerm(ctx, businessId, 'campaigns.approve') && !needsApproval(ctx)) {
    await q(ctx, `UPDATE campaigns SET status = 'approved' WHERE id = $1`, [id]);
    await audit(ctx, { business_id: businessId, action: 'campaign.approve', entity: 'campaign', entity_id: id });
    if (!c.scheduled_at || new Date(c.scheduled_at) <= ctx.now) return sendCampaign(ctx, businessId, id);
    return { ...c, status: 'approved' };
  }
  const preview = await previewSegment(ctx, businessId, c.segment);
  const ap = await requestApproval(ctx, { business_id: businessId, type: 'campaign.send', summary: `Send "${c.name}" to ${preview.reachable} customers`, payload: { campaign_id: id, business_id: businessId, audience: preview.reachable } });
  await q(ctx, `UPDATE campaigns SET status = 'awaiting_approval', approval_id = $2 WHERE id = $1`, [id, ap.id]);
  return { ...c, status: 'awaiting_approval', approval_id: ap.id, approval_required: true };
}

registerApprovalExecutor('campaign.send', async (ctx, p: any) => {
  await q(ctx, `UPDATE campaigns SET status = 'approved' WHERE id = $1`, [p.campaign_id]);
  const c = await one(ctx, 'SELECT * FROM campaigns WHERE id = $1', [p.campaign_id]);
  if (!c.scheduled_at || new Date(c.scheduled_at) <= ctx.now) return sendCampaign(ctx, p.business_id, p.campaign_id, { skipPerm: true });
  return { scheduled_at: c.scheduled_at };
}, async (ctx, p: any) => {
  await q(ctx, `UPDATE campaigns SET status = 'rejected' WHERE id = $1`, [p.campaign_id]);
});

export async function cancelCampaign(ctx: Ctx, businessId: string, id: string) {
  requirePerm(ctx, businessId, 'campaigns.write');
  const c = await one(ctx, 'SELECT * FROM campaigns WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!c) throw notFound('Campaign');
  if (c.status === 'sent') {
    const r = await q(ctx, `UPDATE message_requests SET status = 'cancelled' WHERE campaign_id = $1 AND status = 'pending' RETURNING id`, [id]);
    await q(ctx, `UPDATE campaigns SET status = 'cancelled' WHERE id = $1`, [id]);
    return { cancelled_messages: r.length };
  }
  await q(ctx, `UPDATE campaigns SET status = 'cancelled' WHERE id = $1`, [id]);
  return { cancelled_messages: 0 };
}

/** Queue one promotional message per reachable customer (consent, quiet hours and daily cap enforced by the outbox). */
export async function sendCampaign(ctx: Ctx, businessId: string, id: string, opts: { skipPerm?: boolean } = {}) {
  if (!opts.skipPerm) requirePerm(ctx, businessId, 'campaigns.approve');
  const c = await one(ctx, 'SELECT * FROM campaigns WHERE id = $1 AND business_id = $2 FOR UPDATE', [id, businessId]);
  if (!c) throw notFound('Campaign');
  if (c.status !== 'approved') throw conflict(`Campaign is ${c.status}`);
  const people = await segmentQuery(ctx, businessId, c.segment);
  const stats: Record<string, number> = { audience: people.length, queued: 0 };
  for (const p of people) {
    const links = await customerLinks(ctx, businessId, p.id);
    const r = await enqueueMessage(ctx, { business_id: businessId, customer_id: p.id, type: c.template_key, template_key: c.template_key, category: 'promotional', data: { ...c.data }, links, campaign_id: id, dedupe_key: `campaign:${id}:${p.id}` });
    if (r.queued) stats.queued++; else stats[r.reason] = (stats[r.reason] ?? 0) + 1;
  }
  await q(ctx, `UPDATE campaigns SET status = 'sent', sent_at = $2, stats = $3 WHERE id = $1`, [id, ctx.now, JSON.stringify(stats)]);
  await audit(ctx, { business_id: businessId, action: 'campaign.send', entity: 'campaign', entity_id: id, after: stats });
  await emit(ctx, businessId, 'campaign.sent', id, stats);
  return { ...c, status: 'sent', stats };
}


/** Festival kits: a draft campaign is prepared a week ahead for each upcoming festival; the owner approves it. */
export async function prepareFestivalKits(ctx: Ctx, businessId: string, daysAhead = 7) {
  const b = await one(ctx, 'SELECT vertical, name FROM businesses WHERE id = $1', [businessId]);
  const today = localDate(ctx.now);
  const fests = await q(ctx, `SELECT * FROM festivals WHERE date >= $1 AND date <= $2 AND ($3 = ANY(verticals) OR '*' = ANY(verticals)) ORDER BY date`, [today, addDays(today, daysAhead), b.vertical]);
  const created = [];
  for (const f of fests) {
    const exists = await one(ctx, `SELECT id FROM campaigns WHERE business_id = $1 AND data->>'festival_id' = $2`, [businessId, f.id]);
    if (exists) continue;
    const row = await one(ctx, `INSERT INTO campaigns (business_id, name, segment, template_key, data, scheduled_at, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [businessId, `${f.name} wishes`, JSON.stringify({ key: 'all_opted_in' }), f.template_key, JSON.stringify({ festival: f.name, festival_id: f.id, message: `Celebrate ${f.name} with a fresh look.` }),
        zonedTimeSafe(addDays(String(f.date), -1)), JSON.stringify({ type: 'system', id: 'festival_kit' }), ctx.now]);
    created.push(row);
  }
  return created;
}
function zonedTimeSafe(date: string) { return new Date(`${date}T05:00:00Z`); } // 10:30 IST the day before

// ───────── Monthly report ─────────
type ReportSection = (ctx: Ctx, businessId: string, month: string) => Promise<any>;
const reportSections = new Map<string, ReportSection>();
/** Other modules add sections to the monthly report (key → builder). */
export function registerReportSection(key: string, fn: ReportSection) { reportSections.set(key, fn); }

export async function generateMonthlyReport(ctx: Ctx, businessId: string, month: string) {
  requirePerm(ctx, businessId, 'dashboard.read');
  if (!/^\d{4}-\d{2}$/.test(month)) throw badRequest('month must be YYYY-MM');
  const existing = await one(ctx, 'SELECT * FROM reports WHERE business_id = $1 AND period = $2', [businessId, month]);
  if (existing?.status === 'sent') return existing;
  const p = monthPeriod(month);
  const [y, m] = month.split('-').map(Number);
  const prevMonth = monthOf(new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10));
  const i = await insights(ctx, businessId, p);
  const prev = await insights(ctx, businessId, monthPeriod(prevMonth));
  const g = await growthMetrics(ctx, businessId, p);
  const cm = await customerMetrics(ctx, businessId);
  const fb = await feedbackMetrics(ctx, businessId, p);
  const data: Record<string, any> = { period: month, highlights: highlights(i, g, prev.bills ? prev.sales : null), insights: i, previous: { sales: prev.sales, bills: prev.bills }, growth: g, customers: cm, feedback: fb };
  // extra sections from other modules (e.g. the WhatsApp engine)
  for (const [key, fn] of reportSections) {
    const sec = await fn(ctx, businessId, month);
    if (sec) { data[key] = sec; if (Array.isArray(sec.highlights)) data.highlights = [...data.highlights, ...sec.highlights]; }
  }
  const row = await one(ctx, `INSERT INTO reports (business_id, period, data, status, created_at) VALUES ($1,$2,$3,'draft',$4)
    ON CONFLICT (business_id, period) DO UPDATE SET data = EXCLUDED.data, status = 'draft', reviewed_at = NULL RETURNING *`, [businessId, month, JSON.stringify(data), ctx.now]);
  await emit(ctx, businessId, 'report.generated', row.id, { period: month });
  return row;
}

export async function listReports(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'dashboard.read');
  return q(ctx, 'SELECT id, period, status, created_at, reviewed_at FROM reports WHERE business_id = $1 ORDER BY period DESC', [businessId]);
}

export async function getReport(ctx: Ctx, businessId: string, period: string) {
  requirePerm(ctx, businessId, 'dashboard.read');
  const r = await one(ctx, 'SELECT * FROM reports WHERE business_id = $1 AND period = $2', [businessId, period]);
  if (!r) throw notFound('Report');
  return r;
}

export async function reportUrl(ctx: Ctx, businessId: string, period: string) {
  return `${await siteBase(ctx, businessId)}/r/${signToken({ b: businessId, r: period }, 120)}`;
}

/** Agency reviews the draft (optionally adding a note), then it is sent to the owner. */
export async function sendReport(ctx: Ctx, businessId: string, period: string, note?: string) {
  requirePerm(ctx, businessId, 'reports.write');
  const r = await one(ctx, 'SELECT * FROM reports WHERE business_id = $1 AND period = $2 FOR UPDATE', [businessId, period]);
  if (!r) throw notFound('Report');
  if (r.status === 'sent') throw conflict('Report already sent');
  const data = note ? { ...r.data, agency_note: note } : r.data;
  await q(ctx, `UPDATE reports SET status = 'sent', reviewed_at = $2, data = $3 WHERE id = $1`, [r.id, ctx.now, JSON.stringify(data)]);
  const url = await reportUrl(ctx, businessId, period);
  const msg = await enqueueMessage(ctx, { business_id: businessId, recipient: 'owner', type: 'monthly_report', data: { period }, links: { url }, dedupe_key: `report:${period}` });
  await audit(ctx, { business_id: businessId, action: 'report.send', entity: 'report', entity_id: r.id });
  return { ...r, status: 'sent', url, message: msg };
}

