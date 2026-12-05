import { one, q, type Ctx } from '../context.ts';
import { addDays, localDate, normalizePhone } from '../util.ts';
import { requestApproval } from '../services/approvals.ts';
import { flags } from '../services/flags.ts';
import { createCampaign, previewSegment } from '../services/growth.ts';
import { insights, todayMetrics } from '../services/metrics.ts';
import { registerPreHandler } from './bot.ts';
import { type Conversation } from './conversations.ts';
import { norm, rupee } from './nlu.ts';
import { queueOutgoing } from './send.ts';

/**
 * Owner AI assistant on WhatsApp (spec §19.9): the owner writes from their registered number ("Aaj kitni sale hui?",
 * "Who are my top 10 customers?", "Send Diwali offer to inactive customers"). Answers come read-only from core's
 * dashboards; actions become approval requests. Owner-initiated, so the replies are free.
 */
export async function isOwnerPhone(ctx: Ctx, bid: string, phone: string) {
  const b = await one(ctx, 'SELECT profile FROM businesses WHERE id = $1', [bid]);
  return !!b?.profile?.owner_phone && normalizePhone(b.profile.owner_phone) === phone;
}

export async function ownerAnswer(ctx: Ctx, bid: string, text: string): Promise<string> {
  const t = norm(text);
  if (/\b(sale|sales|kitni|kamai|revenue|collection|business)\b/.test(t)) {
    if (/\b(week|hafte|hafta)\b/.test(t) || /\b(month|mahina|mahine)\b/.test(t)) {
      const today = localDate(ctx.now);
      const from = /\b(month|mahina|mahine)\b/.test(t) ? `${today.slice(0, 7)}-01` : addDays(today, -6);
      const i = await insights(ctx, bid, { from, to: today });
      return `${from === addDays(today, -6) ? 'Last 7 days' : 'This month'}: ${rupee(i.sales)} from ${i.bills} bills (average bill ${rupee(i.bills ? Math.round(i.sales / i.bills) : 0)}).`;
    }
    const d = await todayMetrics(ctx, bid);
    return `Today so far: ${rupee(d.sales)} from ${d.bills} bills, ${d.new_customers} new customers.${d.vs_usual_percent != null ? ` That is ${d.vs_usual_percent >= 0 ? '+' : ''}${d.vs_usual_percent}% vs a usual ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.weekday]}.` : ''}`;
  }
  if (/\b(top|best|biggest)\b.*\b(customer|customers|clients|grahak)\b/.test(t)) {
    const n = Math.min(Number(t.match(/\b(\d{1,2})\b/)?.[1] ?? 10), 20);
    const rows = await q(ctx, `SELECT name, total_spent_paise, visits_count FROM customers WHERE business_id = $1 AND merged_into IS NULL ORDER BY total_spent_paise DESC LIMIT $2`, [bid, n]);
    return `Top ${rows.length} customers by spend:\n${rows.map((r, i) => `${i + 1}. ${r.name}: ${rupee(Number(r.total_spent_paise))} (${r.visits_count} visits)`).join('\n')}`;
  }
  if (/\b(appointment|appointments|booking|bookings)\b/.test(t)) {
    const d = await todayMetrics(ctx, bid);
    return `Today's bookings: ${Object.entries(d.bookings).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}.`;
  }
  if (/\b(approval|approvals|pending)\b/.test(t)) {
    const rows = await q(ctx, `SELECT summary FROM approvals WHERE business_id = $1 AND status = 'pending' ORDER BY created_at LIMIT 5`, [bid]);
    return rows.length ? `Waiting for you:\n${rows.map((r) => `• ${r.summary}`).join('\n')}\nOpen the app to decide.` : 'Nothing is waiting for your approval.';
  }
  if (/\b(send|bhejo|bhej do|campaign)\b/.test(t)) {
    const days = Number(t.match(/\b(\d{2,3})\s*(days|din)\b/)?.[1] ?? 60);
    const segment = /\b(inactive|lost|nahi aaye|missing|purane)\b/.test(t) ? { key: 'inactive' as const, params: { days } } : /\b(birthday|janamdin)\b/.test(t) ? { key: 'birthdays_week' as const } : { key: 'all_opted_in' as const };
    const msg = text.replace(/^(please\s+)?(send|bhejo|bhej do)\s*/i, '').slice(0, 200);
    const reach = await previewSegment(ctx, bid, segment);
    const c = await createCampaign(ctx, bid, { name: `Owner: ${msg.slice(0, 50)}`, segment, data: { message: msg } } as any);
    const ap = await requestApproval(ctx, { business_id: bid, type: 'campaign.send', summary: `Send "${msg.slice(0, 60)}" to ${reach.reachable} customers`, payload: { campaign_id: c.id, business_id: bid, audience: reach.reachable } });
    await q(ctx, `UPDATE campaigns SET status = 'awaiting_approval', approval_id = $2 WHERE id = $1`, [c.id, ap.id]);
    return `Drafted a campaign to ${reach.reachable} customers (${segment.key.replace('_', ' ')}). You'll get Approve / Reject buttons in a moment; nothing is sent until you approve.`;
  }
  return 'Hi! You can ask me: "Aaj kitni sale hui?", "This month\'s sales", "Top 10 customers", "Today\'s bookings", "Pending approvals", or "Send <offer> to inactive customers" (needs your approval).';
}

registerPreHandler(async (a) => {
  const { ctx, conv } = a;
  if (a.buttonId || a.event.message.kind !== 'text') return false;
  if (!(await isOwnerPhone(ctx, conv.business_id, conv.phone))) return false;
  if (!(await flags(ctx, conv.business_id))['journeys.owner_assistant']) return false;
  if (!conv.private) await q(ctx, `UPDATE wa.conversations SET private = true, labels = array_append(array_remove(labels, 'owner'), 'owner') WHERE id = $1`, [conv.id]);
  const answer = await ownerAnswer(ctx, conv.business_id, a.text);
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv as Conversation, source: 'ai', type: 'owner_assistant', raw: true, render: { kind: 'text', body: answer } });
  return true;
});
