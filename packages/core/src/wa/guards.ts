import { one, type Ctx } from '../context.ts';
import { addDays, localDate, zonedTime } from '../util.ts';
import { flags } from '../services/flags.ts';
import type { Conversation } from './conversations.ts';

/**
 * Checks before any marketing message goes out (spec §9.5, §11, §12, §21): consent, per-customer frequency caps,
 * the "rested" rule for people who ignore marketing, the dormant rule and the salon's monthly budget.
 * Returns null when the message may go, otherwise why not.
 */
export async function marketingGuard(ctx: Ctx, m: { id: string; business_id: string; conversation_id: string }, conv: Conversation, inWindow: boolean): Promise<{ code: string; message: string } | null> {
  const f = await flags(ctx, m.business_id);
  const biz = await one<{ timezone: string }>(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [m.business_id]);
  const tz = biz?.timezone ?? 'Asia/Kolkata';
  // consent: nothing promotional without opt-in, ever (also for the AI agent)
  if (conv.private) return { code: 'private_contact', message: 'Private contact: never marketed to' };
  const cust = conv.customer_id ? await one<{ whatsapp_consent: string; last_visit_at: Date | null; created_at: Date; tags: string[] }>(ctx, 'SELECT whatsapp_consent, last_visit_at, created_at, tags FROM customers WHERE id = $1', [conv.customer_id]) : null;
  if (!cust || cust.whatsapp_consent !== 'opted_in') return { code: 'no_marketing_consent', message: 'No marketing opt-in' };
  if (cust.tags?.includes('minor')) return { code: 'minor', message: 'No marketing addressed to minors' };
  // frequency caps (sent or queued-and-sent marketing to this conversation)
  const count = async (since: Date) => (await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM wa.messages WHERE conversation_id = $1 AND direction = 'out' AND (payload->>'marketing')::boolean AND status IN ('sent','delivered','read') AND sent_at >= $2 AND id <> $3`, [m.conversation_id, since, m.id]))!.n;
  const today = localDate(ctx.now, tz);
  if (await count(zonedTime(today, '00:00', tz)) >= Number(f['whatsapp.marketing_daily_cap'] ?? 1)) return { code: 'cap_daily', message: 'Daily marketing limit for this customer reached' };
  if (await count(zonedTime(addDays(today, -6), '00:00', tz)) >= Number(f['whatsapp.marketing_weekly_cap'] ?? 2)) return { code: 'cap_weekly', message: 'Weekly marketing limit for this customer reached' };
  if (await count(zonedTime(addDays(today, -29), '00:00', tz)) >= Number(f['whatsapp.marketing_monthly_cap'] ?? 6)) return { code: 'cap_monthly', message: 'Monthly marketing limit for this customer reached' };
  // rested: ignored the last N marketing messages → 30 days off
  const n = Number(f['whatsapp.rest_after_ignored'] ?? 3);
  const lastN = await one<{ unread: number; total: number; last: Date | null }>(ctx, `SELECT count(*) FILTER (WHERE read_at IS NULL)::int AS unread, count(*)::int AS total, max(sent_at) AS last FROM (
      SELECT read_at, sent_at FROM wa.messages WHERE conversation_id = $1 AND direction = 'out' AND (payload->>'marketing')::boolean AND status IN ('sent','delivered','read') AND sent_at < $2 ORDER BY sent_at DESC LIMIT $3) x`,
    [m.conversation_id, new Date(ctx.now.getTime() - 86400000), n]);
  const restDays = Number(f['whatsapp.rest_days'] ?? 30);
  const repliedSince = conv.last_inbound_at && lastN?.last && new Date(conv.last_inbound_at) > new Date(lastN.last);
  if (lastN && lastN.total >= n && lastN.unread >= n && !repliedSince && lastN.last && ctx.now.getTime() - new Date(lastN.last).getTime() < restDays * 86400000) return { code: 'rested', message: `Ignored the last ${n} marketing messages: rested for ${restDays} days` };
  // dormant: no paid marketing except the yearly festival / birthday message (spec §17 Stage 6)
  const type = (await one<{ type: string | null }>(ctx, 'SELECT type FROM wa.messages WHERE id = $1', [m.id]))?.type ?? '';
  if (conv.customer_id && !inWindow && !['festival_wish', 'birthday_wish', 'anniversary_wish'].includes(type) && await isDormant(ctx, m.business_id, conv.customer_id)) return { code: 'dormant', message: 'Dormant customer: paid marketing stopped' };
  // hold-out: a random 10% (re-drawn quarterly) of marketing journeys and campaigns, to prove uplift
  const msg = await one<{ type: string | null; campaign_id: string | null }>(ctx, 'SELECT type, campaign_id FROM wa.messages WHERE id = $1', [m.id]);
  const { holdoutCheck } = await import('./growth.ts');
  if (msg && await holdoutCheck(ctx, { business_id: m.business_id, type: msg.type, campaign_id: msg.campaign_id }, conv)) return { code: 'holdout', message: 'In the hold-out group this quarter (not messaged, to measure uplift)' };
  // budget: monthly marketing spend cap per salon
  const cap = Number(f['whatsapp.budget_monthly_paise'] ?? 0);
  if (cap > 0 && !inWindow) {
    const monthStart = zonedTime(`${today.slice(0, 7)}-01`, '00:00', tz);
    const spent = (await one<{ p: number }>(ctx, `SELECT coalesce(sum(cost_paise),0)::int AS p FROM wa.messages WHERE business_id = $1 AND category = 'marketing' AND sent_at >= $2`, [m.business_id, monthStart]))!.p;
    if (spent >= cap) return { code: 'budget_reached', message: 'Monthly WhatsApp marketing budget reached' };
  }
  return null;
}

/** Dormant rule: no reads in the last 3 marketing messages, or inactive for `whatsapp.dormant_days` → stop paid marketing. */
export async function isDormant(ctx: Ctx, businessId: string, customerId: string): Promise<boolean> {
  const f = await flags(ctx, businessId);
  const c = await one<{ last_visit_at: Date | null; created_at: Date }>(ctx, 'SELECT last_visit_at, created_at FROM customers WHERE id = $1', [customerId]);
  if (!c) return false;
  const last = new Date(c.last_visit_at ?? c.created_at);
  if (ctx.now.getTime() - last.getTime() > Number(f['whatsapp.dormant_days'] ?? 180) * 86400000) return true;
  const r = await one<{ total: number; unread: number }>(ctx, `SELECT count(*)::int AS total, count(*) FILTER (WHERE read_at IS NULL)::int AS unread FROM (
    SELECT m.read_at FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.business_id = $1 AND c.customer_id = $2 AND m.direction = 'out'
      AND (m.payload->>'marketing')::boolean AND m.status IN ('sent','delivered','read') ORDER BY m.sent_at DESC LIMIT 3) x`, [businessId, customerId]);
  return !!r && r.total >= 3 && r.unread >= 3;
}
