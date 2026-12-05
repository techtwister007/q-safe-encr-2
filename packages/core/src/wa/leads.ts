import { one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest } from '../errors.ts';
import { localDate } from '../util.ts';
import { audit } from '../services/audit.ts';
import { flags } from '../services/flags.ts';
import { updateLead } from '../services/operations.ts';
import { windowOpen, type Conversation } from './conversations.ts';
import { alertOwner } from './inbox.ts';
import { rupee } from './nlu.ts';
import { queueOutgoing } from './send.ts';

/**
 * Lead management (spec §8). Leads live in core; the engine captures them from chat, ads and QR codes, runs the
 * follow-up sequence, scores them, and measures every source.
 */
export interface SequenceStep { after_min: number; kind: 'free' | 'free_slots' | 'template' | 'lose'; text?: string; template_key?: string; marketing?: boolean; offer?: boolean }

export const DEFAULT_SEQUENCE: SequenceStep[] = [
  { after_min: 60, kind: 'free', text: 'Hi {{name}}, just checking: would you like to book {{interest}}? Reply here and we will find a time for you.' },
  { after_min: 22 * 60, kind: 'free_slots', text: 'Hi {{name}}, we still have these times for {{interest}}: {{slots}}. Shall we hold one for you?' },
  { after_min: 2 * 1440, kind: 'template', template_key: 'lead_followup', text: 'Tap below to book {{interest}} or ask us anything.' },
  { after_min: 7 * 1440, kind: 'template', template_key: 'lead_followup', marketing: true, offer: true, text: 'Here is something to get you started: {{offer}}' },
  { after_min: 30 * 1440, kind: 'lose' },
];

export async function getSequence(ctx: Ctx, bid: string): Promise<SequenceStep[]> {
  const r = await one(ctx, 'SELECT steps FROM wa.lead_sequences WHERE business_id = $1', [bid]);
  return r?.steps ?? DEFAULT_SEQUENCE;
}

export async function setSequence(ctx: Ctx, bid: string, steps: SequenceStep[] | null) {
  requirePerm(ctx, bid, 'leads.write');
  if (steps) {
    let last = 0;
    for (const s of steps) {
      if (!['free', 'free_slots', 'template', 'lose'].includes(s.kind)) throw badRequest(`Unknown step kind ${s.kind}`);
      if (s.after_min <= last) throw badRequest('Steps must be in time order');
      if (s.kind === 'free' && s.after_min > 23 * 60) throw badRequest('Free-form steps must fit inside the 24-hour window (use a template step later)');
      if ((s.kind === 'free' || s.kind === 'free_slots' || s.kind === 'template') && !s.text) throw badRequest('Message steps need text');
      last = s.after_min;
    }
    await q(ctx, `INSERT INTO wa.lead_sequences (business_id, steps, updated_at) VALUES ($1,$2,$3) ON CONFLICT (business_id) DO UPDATE SET steps = EXCLUDED.steps, updated_at = EXCLUDED.updated_at`, [bid, JSON.stringify(steps), ctx.now]);
  } else await q(ctx, 'DELETE FROM wa.lead_sequences WHERE business_id = $1', [bid]);
  await audit(ctx, { business_id: bid, action: 'wa.lead_sequence.set', entity: 'lead_sequence', entity_id: bid, after: steps });
  return getSequence(ctx, bid);
}

/** Called when a lead is captured from chat: source detail, score, follow-up sequence, high-value alert. */
export async function afterLeadCaptured(ctx: Ctx, leadId: string, conv: Conversation) {
  const detail: Record<string, unknown> = { ...(conv.source_detail ?? {}) };
  if (conv.source?.startsWith('ref:')) detail.ref = conv.source.slice(4);
  if (conv.source?.startsWith('ad:')) detail.ad_id = conv.source.slice(3);
  await q(ctx, `UPDATE leads SET source_detail = source_detail || $2 WHERE id = $1`, [leadId, JSON.stringify(detail)]);
  if ((await flags(ctx, conv.business_id))['journeys.lead_sequences']) {
    const steps = await getSequence(ctx, conv.business_id);
    await q(ctx, `INSERT INTO wa.lead_runs (lead_id, business_id, conversation_id, step, started_at, next_at, updated_at) VALUES ($1,$2,$3,0,$4,$5,$4) ON CONFLICT (lead_id) DO NOTHING`,
      [leadId, conv.business_id, conv.id, ctx.now, new Date(ctx.now.getTime() + steps[0].after_min * 60_000)]);
  }
  await scoreLead(ctx, leadId);
}

/**
 * Lead scoring (rules): service value, source quality, engagement (replied, started booking), urgency (event
 * date). 70+ or ₹10,000+ is high value: owner alert at once with a 2-hour reply SLA.
 */
export async function scoreLead(ctx: Ctx, leadId: string) {
  const l = await one(ctx, `SELECT l.*, i.price_paise AS item_price FROM leads l LEFT JOIN catalogue_items i ON i.id = l.interested_item_id WHERE l.id = $1`, [leadId]);
  if (!l) return null;
  const conv = await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE lead_id = $1', [leadId]);
  const value = Number(l.estimated_value_paise ?? l.item_price ?? 0);
  let score = value >= 1_000_000 ? 40 : value >= 300_000 ? 30 : value >= 100_000 ? 20 : value > 0 ? 10 : 5;
  const d = l.source_detail ?? {};
  score += d.ref?.startsWith('referral') || l.source === 'referral' ? 20 : d.ad_id ? 15 : d.ref ? 10 : 5;
  if (conv) {
    const inbound = (await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM wa.messages WHERE conversation_id = $1 AND direction = 'in'`, [conv.id]))!.n;
    if (inbound > 1) score += 15;
    const started = await one(ctx, `SELECT 1 FROM wa.bot_sessions WHERE conversation_id = $1 AND (node LIKE 'book.%' OR 'book.slot' = ANY(path) OR 'book.confirm' = ANY(path))`, [conv.id]);
    if (started) score += 15;
  }
  if (l.event_date) { const days = (new Date(l.event_date).getTime() - ctx.now.getTime()) / 86400000; if (days >= 0 && days <= 30) score += 20; }
  score = Math.min(100, score);
  const high = score >= 70 || value >= 1_000_000 || /high_value/.test(l.notes ?? '');
  await q(ctx, `UPDATE leads SET score = $2, high_value = $3, sla_due_at = CASE WHEN $3 AND sla_due_at IS NULL THEN $4::timestamptz ELSE sla_due_at END WHERE id = $1`, [leadId, score, high, new Date(ctx.now.getTime() + 2 * 3600_000)]);
  if (high && !l.high_value && ['new', 'contacted', 'qualified'].includes(l.status)) {
    await alertOwner(ctx, { business_id: l.business_id, id: conv?.id ?? leadId }, `🔥 High-value lead: ${l.name ?? l.phone ?? 'new enquiry'}${value ? ` (~${rupee(value)})` : ''}. ${String(l.notes ?? '').replace(/\s+/g, ' ').slice(0, 300)} Reply within 2 hours.`, `hotlead:${leadId}`);
    if (l.phone) await (await import('./calls.ts')).requestCall(ctx, { business_id: l.business_id, phone: l.phone, lead_id: leadId, conversation_id: conv?.id ?? null, name: l.name, reason: 'hot_lead', detail: value ? `~${rupee(value)}` : null });
  }
  return { score, high_value: high };
}

function fill(t: string, data: Record<string, unknown>) { return t.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => String(data[k] ?? '')).replace(/\s{2,}/g, ' ').trim(); }

/** Run due follow-up steps. Stops on booking, reply, opt-out or manual stop. */
export async function runLeadSequences(ctx: Ctx) {
  const runs = await q(ctx, `SELECT r.*, l.status AS lead_status, l.name, l.interested_item_id, l.customer_id FROM wa.lead_runs r JOIN leads l ON l.id = r.lead_id WHERE r.status = 'active' AND r.next_at <= $1 LIMIT 300`, [ctx.now]);
  const out: Record<string, number> = {};
  const inc = (k: string) => { out[k] = (out[k] ?? 0) + 1; };
  for (const r of runs) {
    const stop = async (reason: string) => { await q(ctx, `UPDATE wa.lead_runs SET status = 'stopped', stop_reason = $2, updated_at = $3 WHERE lead_id = $1`, [r.lead_id, reason, ctx.now]); inc(`stopped_${reason}`); };
    if (!['new', 'contacted', 'qualified'].includes(r.lead_status)) { await stop(r.lead_status); continue; }
    const conv = r.conversation_id ? await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE id = $1', [r.conversation_id]) : null;
    if (!conv) { await stop('no_conversation'); continue; }
    if (conv.blocked || conv.not_on_whatsapp) { await stop('unreachable'); continue; }
    // the customer replied since the last step: the bot or a person takes over
    const lastStepAt = r.step === 0 ? r.started_at : r.updated_at;
    const replied = await one(ctx, `SELECT 1 FROM wa.messages WHERE conversation_id = $1 AND direction = 'in' AND created_at > $2 LIMIT 1`, [conv.id, new Date(new Date(lastStepAt).getTime() + 1000)]);
    if (replied) { await stop('replied'); continue; }
    if (r.customer_id) {
      const c = await one(ctx, 'SELECT whatsapp_consent FROM customers WHERE id = $1', [r.customer_id]);
      if (c?.whatsapp_consent === 'opted_out') { await stop('opted_out'); continue; }
    }
    const steps = await getSequence(ctx, r.business_id);
    const step = steps[r.step];
    if (!step) { await q(ctx, `UPDATE wa.lead_runs SET status = 'done', updated_at = $2 WHERE lead_id = $1`, [r.lead_id, ctx.now]); continue; }
    const item = r.interested_item_id ? await one(ctx, 'SELECT id, name FROM catalogue_items WHERE id = $1', [r.interested_item_id]) : null;
    const data: Record<string, unknown> = { name: (r.name ?? conv.name ?? 'there').split(' ')[0], interest: item?.name ?? 'your visit', business: (await one(ctx, 'SELECT name FROM businesses WHERE id = $1', [r.business_id]))!.name };
    if (step.kind === 'lose') {
      await updateLead(ctx, r.business_id, r.lead_id, { status: 'lost', lost_reason: 'no response' });
      inc('lost_no_response');
    } else if (step.kind === 'free' || step.kind === 'free_slots') {
      if (windowOpen(conv, ctx.now)) {
        if (step.kind === 'free_slots' && item) {
          const { findSlots } = await import('./actions.ts');
          const s = await findSlots(ctx, r.business_id, { item_id: item.id, date: localDate(new Date(ctx.now.getTime() + 86400000)) });
          data.slots = s.slots.slice(0, 3).map((x) => `${s.label} ${x.label}`).join(', ') || 'several times this week';
        } else data.slots = 'several times this week';
        await queueOutgoing(ctx, { business_id: r.business_id, conversation: conv, source: 'journey', type: 'lead_followup', render: { kind: 'buttons', body: fill(step.text!, data), buttons: [{ id: 'act:book', title: 'Book now' }, { id: 'act:human', title: 'Talk to us' }] } });
        inc('sent_free');
      } else inc('skipped_window_closed');
    } else if (step.kind === 'template') {
      if (step.offer) {
        const { offersList } = await import('./actions.ts');
        const o = (await offersList(ctx, r.business_id))[0];
        if (!o) { inc('skipped_no_offer'); } else data.offer = o.text;
      }
      if (!step.offer || data.offer) {
        data.message = fill(step.text!, data);
        await queueOutgoing(ctx, { business_id: r.business_id, conversation: conv, source: 'journey', type: 'lead_followup', marketing: !!step.marketing,
          render: windowOpen(conv, ctx.now) ? { kind: 'buttons', body: fill(`Hi {{name}}, you asked about {{interest}}. {{message}}`, data), buttons: [{ id: 'act:book', title: 'Book now' }, { id: 'act:human', title: 'Talk to us' }] } : null,
          template: { key: step.template_key ?? 'lead_followup', data } });
        inc('sent_template');
      }
    }
    if (r.lead_status === 'new' && step.kind !== 'lose') await q(ctx, `UPDATE leads SET status = 'contacted', last_activity_at = $2 WHERE id = $1 AND status = 'new'`, [r.lead_id, ctx.now]);
    const next = steps[r.step + 1];
    await q(ctx, `UPDATE wa.lead_runs SET step = step + 1, next_at = $2, status = CASE WHEN $3 THEN 'done' ELSE status END, updated_at = $4 WHERE lead_id = $1`,
      [r.lead_id, next ? new Date(new Date(r.started_at).getTime() + next.after_min * 60_000) : null, !next, ctx.now]);
  }
  return out;
}

export async function stopSequence(ctx: Ctx, bid: string, leadId: string, reason = 'manual') {
  requirePerm(ctx, bid, 'leads.write');
  await q(ctx, `UPDATE wa.lead_runs SET status = 'stopped', stop_reason = $3, updated_at = $4 WHERE lead_id = $1 AND business_id = $2 AND status = 'active'`, [leadId, bid, reason, ctx.now]);
  return { stopped: true };
}
export async function startSequence(ctx: Ctx, bid: string, leadId: string) {
  requirePerm(ctx, bid, 'leads.write');
  const conv = await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE lead_id = $1', [leadId]);
  if (!conv) throw badRequest('This lead has no WhatsApp conversation yet');
  const steps = await getSequence(ctx, bid);
  await q(ctx, `INSERT INTO wa.lead_runs (lead_id, business_id, conversation_id, step, started_at, next_at, updated_at) VALUES ($1,$2,$3,0,$4,$5,$4)
    ON CONFLICT (lead_id) DO UPDATE SET step = 0, started_at = $4, next_at = $5, status = 'active', stop_reason = NULL, updated_at = $4`, [leadId, bid, conv.id, ctx.now, new Date(ctx.now.getTime() + steps[0].after_min * 60_000)]);
  return { started: true };
}

/** High-value leads untouched past their 2-hour SLA: one more owner alert. */
export async function leadSlaAlerts(ctx: Ctx) {
  const rows = await q(ctx, `SELECT l.* FROM leads l WHERE l.high_value AND l.status = 'new' AND l.sla_due_at < $1 AND l.assignee_user_id IS NULL LIMIT 200`, [ctx.now]);
  for (const l of rows) await alertOwner(ctx, { business_id: l.business_id, id: l.id }, `⏰ High-value lead ${l.name ?? l.phone ?? ''} has waited over 2 hours for a call back.`, `leadsla:${l.id}`);
  return { alerted: rows.length };
}

const sourceKey = `CASE WHEN l.source_detail->>'ad_id' IS NOT NULL THEN 'ad:' || (l.source_detail->>'ad_id') WHEN l.source_detail->>'ref' IS NOT NULL THEN 'ref:' || (l.source_detail->>'ref') ELSE l.source END`;

/** Pipeline: by stage, by source, ageing of open leads, and the list (filterable). */
export async function pipeline(ctx: Ctx, bid: string, f: { stage?: string; source?: string; assignee?: string } = {}) {
  requirePerm(ctx, bid, 'leads.read');
  const stages = await q(ctx, `SELECT status AS stage, count(*)::int AS n, coalesce(sum(estimated_value_paise), 0)::bigint AS value_paise FROM leads WHERE business_id = $1 GROUP BY 1`, [bid]);
  const sources = await q(ctx, `SELECT ${sourceKey} AS source, count(*)::int AS n FROM leads l WHERE l.business_id = $1 GROUP BY 1 ORDER BY 2 DESC`, [bid]);
  const ageing = await one(ctx, `SELECT count(*) FILTER (WHERE created_at > $2::timestamptz - interval '1 day')::int AS under_1d, count(*) FILTER (WHERE created_at <= $2::timestamptz - interval '1 day' AND created_at > $2::timestamptz - interval '3 days')::int AS d1_3,
    count(*) FILTER (WHERE created_at <= $2::timestamptz - interval '3 days' AND created_at > $2::timestamptz - interval '7 days')::int AS d3_7, count(*) FILTER (WHERE created_at <= $2::timestamptz - interval '7 days')::int AS over_7d
    FROM leads WHERE business_id = $1 AND status IN ('new','contacted','qualified')`, [bid, ctx.now]);
  const params: unknown[] = [bid];
  const where = ['l.business_id = $1'];
  if (f.stage) { params.push(f.stage); where.push(`l.status = $${params.length}`); }
  if (f.source) { params.push(f.source); where.push(`${sourceKey} = $${params.length}`); }
  if (f.assignee) { params.push(f.assignee); where.push(`l.assignee_user_id = $${params.length}`); }
  const leads = await q(ctx, `SELECT l.*, ${sourceKey} AS source_key, i.name AS interested_item, u.name AS assignee, r.status AS sequence_status, r.step AS sequence_step, c.id AS conversation_id
    FROM leads l LEFT JOIN catalogue_items i ON i.id = l.interested_item_id LEFT JOIN users u ON u.id = l.assignee_user_id LEFT JOIN wa.lead_runs r ON r.lead_id = l.id LEFT JOIN wa.conversations c ON c.lead_id = l.id
    WHERE ${where.join(' AND ')} ORDER BY l.high_value DESC, l.score DESC, l.last_activity_at DESC LIMIT 300`, params);
  return { stages, sources, ageing, leads };
}

export async function bulkUpdateLeads(ctx: Ctx, bid: string, ids: string[], patch: Parameters<typeof updateLead>[3]) {
  requirePerm(ctx, bid, 'leads.write');
  if (ids.length > 200) throw badRequest('At most 200 leads at a time');
  const out = [];
  for (const id of ids) out.push(await updateLead(ctx, bid, id, patch));
  return { updated: out.length };
}

/** Source ROI: leads, bookings, visits and revenue per source; with ad spend → cost per lead/booking and ROAS. */
export async function sourceRoi(ctx: Ctx, bid: string, month: string) {
  requirePerm(ctx, bid, 'leads.read');
  if (!/^\d{4}-\d{2}$/.test(month)) throw badRequest('Use YYYY-MM');
  const rows = await q(ctx, `SELECT ${sourceKey} AS source, count(*)::int AS leads, count(*) FILTER (WHERE l.status IN ('booked','visited'))::int AS booked, count(*) FILTER (WHERE l.status = 'visited')::int AS visited,
    coalesce(sum(l.revenue_paise), 0)::bigint AS revenue_paise FROM leads l WHERE l.business_id = $1 AND to_char(l.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $2 GROUP BY 1 ORDER BY 2 DESC`, [bid, month]);
  const spend = new Map((await q(ctx, 'SELECT source, spend_paise FROM wa.ad_spend WHERE business_id = $1 AND month = $2', [bid, month])).map((s) => [s.source, Number(s.spend_paise)]));
  return rows.map((r) => {
    const sp = spend.get(r.source) ?? null;
    return { ...r, spend_paise: sp, cost_per_lead_paise: sp && r.leads ? Math.round(sp / r.leads) : null, cost_per_booking_paise: sp && r.booked ? Math.round(sp / r.booked) : null, roas: sp ? Math.round((Number(r.revenue_paise) / sp) * 100) / 100 : null };
  });
}

export async function setAdSpend(ctx: Ctx, bid: string, input: { month: string; source: string; spend_paise: number }) {
  requirePerm(ctx, bid, 'leads.write');
  await q(ctx, `INSERT INTO wa.ad_spend (business_id, month, source, spend_paise) VALUES ($1,$2,$3,$4) ON CONFLICT (business_id, month, source) DO UPDATE SET spend_paise = EXCLUDED.spend_paise`, [bid, input.month, input.source, input.spend_paise]);
  await audit(ctx, { business_id: bid, action: 'wa.ad_spend', entity: 'ad_spend', entity_id: `${input.month}:${input.source}`, after: input });
  return { ok: true };
}

/** Lost leads older than N days whose number has marketing consent: the audience for a reactivation campaign. */
export async function reactivationCandidates(ctx: Ctx, bid: string, days = 30) {
  requirePerm(ctx, bid, 'leads.read');
  return q(ctx, `SELECT l.id, l.name, l.phone, l.lost_reason, l.created_at, c.id AS customer_id FROM leads l JOIN customers c ON c.business_id = l.business_id AND c.phone = l.phone AND c.merged_into IS NULL
    WHERE l.business_id = $1 AND l.status = 'lost' AND l.last_activity_at < $2 AND c.whatsapp_consent = 'opted_in' ORDER BY l.last_activity_at DESC LIMIT 500`, [bid, new Date(ctx.now.getTime() - days * 86400000)]);
}
