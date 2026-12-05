import { hasAgencyPerm, one, q, requirePerm, type Ctx } from '../context.ts';
import { forbidden } from '../errors.ts';
import { addDays, dayRange, localDate } from '../util.ts';
import { flags } from '../services/flags.ts';
import { registerReportSection } from '../services/growth.ts';
import { aiBudgetLeft } from './ai.ts';
import { uplift } from './growth.ts';
import { sourceRoi } from './leads.ts';
import { rupee } from './nlu.ts';
import { numberForBusiness } from './numbers.ts';

/**
 * WhatsApp metrics per salon (spec §10): what was sent and what it cost, what it earned, how fast people got a reply,
 * how much the bot handled alone, and the uplift proved by hold-outs. Feeds the owner dashboard, the monthly report and
 * the Control Centre.
 */
export async function waMetrics(ctx: Ctx, bid: string, from: string, to: string) {
  const tz = (await one(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [bid]))!.timezone;
  const start = dayRange(from, tz).start, end = dayRange(to, tz).end;
  const msgs = await q(ctx, `SELECT category, count(*)::int AS sent, coalesce(sum(cost_paise), 0)::int AS cost_paise, count(*) FILTER (WHERE delivered_at IS NOT NULL OR status IN ('delivered','read'))::int AS delivered,
      count(*) FILTER (WHERE read_at IS NOT NULL OR status = 'read')::int AS read FROM wa.messages WHERE business_id = $1 AND direction = 'out' AND status IN ('sent','delivered','read') AND sent_at >= $2 AND sent_at < $3 GROUP BY 1`, [bid, start, end]);
  const failed = await q(ctx, `SELECT error_code, count(*)::int AS n FROM wa.messages WHERE business_id = $1 AND direction = 'out' AND status IN ('failed','dead') AND created_at >= $2 AND created_at < $3 GROUP BY 1 ORDER BY 2 DESC`, [bid, start, end]);
  const totalSent = msgs.reduce((a, r) => a + r.sent, 0);
  const cost = msgs.reduce((a, r) => a + r.cost_paise, 0);
  const replied = await one<{ n: number }>(ctx, `SELECT count(DISTINCT m.conversation_id)::int AS n FROM wa.messages m WHERE m.business_id = $1 AND m.direction = 'out' AND m.sent_at >= $2 AND m.sent_at < $3
    AND EXISTS (SELECT 1 FROM wa.messages i WHERE i.conversation_id = m.conversation_id AND i.direction = 'in' AND i.created_at > m.sent_at AND i.created_at < m.sent_at + interval '1 day')`, [bid, start, end]);
  const convs = await one(ctx, `SELECT count(*)::int AS conversations, count(*) FILTER (WHERE 'handover' = ANY(labels) OR bot_paused_until IS NOT NULL)::int AS handed_over,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (first_response_at - coalesce(last_inbound_at, created_at)))) FILTER (WHERE first_response_at IS NOT NULL) AS p50
    FROM wa.conversations WHERE business_id = $1 AND NOT private AND last_inbound_at >= $2 AND last_inbound_at < $3`, [bid, start, end]);
  const firstResp = await one<{ s: number }>(ctx, `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (o.sent_at - i.created_at))) AS s FROM wa.messages i
    JOIN LATERAL (SELECT sent_at FROM wa.messages o WHERE o.conversation_id = i.conversation_id AND o.direction = 'out' AND o.source IN ('bot','ai','staff','phone','agent') AND o.sent_at >= i.created_at ORDER BY o.sent_at LIMIT 1) o ON true
    WHERE i.business_id = $1 AND i.direction = 'in' AND i.created_at >= $2 AND i.created_at < $3 AND NOT EXISTS (SELECT 1 FROM wa.messages p WHERE p.conversation_id = i.conversation_id AND p.direction = 'in' AND p.created_at < i.created_at AND p.created_at > i.created_at - interval '1 hour')`, [bid, start, end]);
  const bookings = await one(ctx, `SELECT count(*)::int AS n, count(*) FILTER (WHERE source = 'ai')::int AS by_ai, coalesce(sum((SELECT o.total_paise FROM orders o WHERE o.id = b.order_id)), 0)::bigint AS revenue_paise
    FROM bookings b WHERE b.business_id = $1 AND b.source IN ('whatsapp','ai') AND b.created_at >= $2 AND b.created_at < $3 AND b.status <> 'cancelled'`, [bid, start, end]);
  const recovered = await one<{ n: number }>(ctx, `SELECT count(DISTINCT b.id)::int AS n FROM bookings b JOIN customers c ON c.id = b.customer_id JOIN wa.conversations cv ON cv.business_id = b.business_id AND cv.phone = c.phone
    JOIN wa.messages m ON m.conversation_id = cv.id AND m.type = 'abandoned_booking' AND m.sent_at < b.created_at AND m.sent_at > b.created_at - interval '1 day' WHERE b.business_id = $1 AND b.created_at >= $2 AND b.created_at < $3`, [bid, start, end]);
  const dropoff = await q(ctx, `SELECT node, count(*)::int AS n FROM wa.bot_sessions WHERE business_id = $1 AND node LIKE 'book.%' AND updated_at >= $2 AND updated_at < $3 AND updated_at < $4 GROUP BY 1 ORDER BY 2 DESC`, [bid, start, end, new Date(ctx.now.getTime() - 3600_000)]);
  const noShow = await one(ctx, `SELECT count(*) FILTER (WHERE status = 'no_show')::int AS no_shows, count(*) FILTER (WHERE status IN ('completed','no_show','arrived'))::int AS due FROM bookings WHERE business_id = $1 AND start_at >= $2 AND start_at < $3`, [bid, start, end]);
  const referrals = await one(ctx, `SELECT count(*) FILTER (WHERE status = 'rewarded')::int AS rewarded, count(*)::int AS started FROM referrals WHERE business_id = $1 AND created_at >= $2 AND created_at < $3`, [bid, start, end]);
  const reviews = await one(ctx, `SELECT count(*) FILTER (WHERE rating >= 4)::int AS happy, count(*) FILTER (WHERE rating < 4)::int AS unhappy FROM feedback WHERE business_id = $1 AND created_at >= $2 AND created_at < $3`, [bid, start, end]);
  const optOuts = await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM consent_events WHERE business_id = $1 AND status = 'opted_out' AND created_at >= $2 AND created_at < $3`, [bid, start, end]);
  const leads = await sourceRoi(ctx, bid, from.slice(0, 7)).catch(() => []);
  const calls = await one(ctx, `SELECT count(*) FILTER (WHERE status = 'done' AND outcome <> 'booked_self')::int AS called, count(*) FILTER (WHERE outcome = 'booked')::int AS booked_on_call,
      count(*) FILTER (WHERE outcome = 'booked_self')::int AS booked_after_message, count(*) FILTER (WHERE status = 'open')::int AS open
    FROM wa.call_tasks WHERE business_id = $1 AND created_at >= $2 AND created_at < $3`, [bid, start, end]);
  const journeys = ['revisit_reminder', 'win_back', 'birthday_wish', 'membership_upsell', 'campaign'];
  const upl = [];
  for (const t of journeys) {
    const u = await uplift(ctx, bid, { type: t, from, to });
    if (u.messaged.n || u.holdout.n) upl.push(u);
  }
  const incremental = upl.reduce((a, u) => a + (u.incremental_revenue_paise ?? 0), 0);
  const n = await numberForBusiness(ctx, bid);
  const p50 = firstResp?.s == null ? null : Math.round(firstResp.s);
  return {
    period: { from, to },
    messages: { by_category: msgs, total_sent: totalSent, delivered_pct: totalSent ? Math.round((msgs.reduce((a, r) => a + r.delivered, 0) / totalSent) * 100) : null, read_pct: totalSent ? Math.round((msgs.reduce((a, r) => a + r.read, 0) / totalSent) * 100) : null,
      replied_pct: totalSent ? Math.round(((replied?.n ?? 0) / totalSent) * 100) : null, link_clicks: null, failed },
    cost_paise: cost,
    bookings_in_chat: bookings?.n ?? 0, bookings_by_ai: bookings?.by_ai ?? 0, revenue_from_chat_bookings_paise: Number(bookings?.revenue_paise ?? 0),
    leads, median_first_response_s: p50,
    bot: { conversations: convs?.conversations ?? 0, handovers: convs?.handed_over ?? 0, containment_pct: convs?.conversations ? Math.round(((convs.conversations - convs.handed_over) / convs.conversations) * 100) : null, booking_dropoff_by_step: dropoff },
    abandoned_recovered: recovered?.n ?? 0,
    calls,
    no_show_rate_pct: noShow?.due ? Math.round((noShow.no_shows / noShow.due) * 1000) / 10 : null,
    referrals, reviews, opt_outs: optOuts?.n ?? 0,
    uplift: upl, incremental_revenue_paise: incremental, roi: cost ? Math.round((incremental / cost) * 10) / 10 : null,
    ai: await aiBudgetLeft(ctx, bid),
    number: n ? { mode: n.mode, quality: n.quality, tier: n.tier, provider: n.provider } : null,
  };
}

export async function waDashboard(ctx: Ctx, bid: string, days = 30) {
  requirePerm(ctx, bid, 'dashboard.read');
  const to = localDate(ctx.now);
  return waMetrics(ctx, bid, addDays(to, -days + 1), to);
}

/** Monthly report section "What VectorScale's WhatsApp did for you" (spec §0 G6). */
registerReportSection('whatsapp', async (ctx, bid, month) => {
  const from = `${month}-01`;
  const next = addDays(from, 32).slice(0, 7);
  const to = addDays(`${next}-01`, -1);
  const m = await waMetrics(ctx, bid, from, to);
  if (!m.messages.total_sent && !m.bot.conversations) return null;
  const hl: string[] = [];
  if (m.bookings_in_chat) hl.push(`${m.bookings_in_chat} bookings made on WhatsApp${m.bookings_by_ai ? ` (${m.bookings_by_ai} by the AI receptionist)` : ''}`);
  if (m.median_first_response_s != null) hl.push(`Customers got a first reply in ${m.median_first_response_s < 60 ? `${m.median_first_response_s} seconds` : `${Math.round(m.median_first_response_s / 60)} minutes`} (median)`);
  if (m.incremental_revenue_paise > 0) hl.push(`${rupee(m.incremental_revenue_paise)} extra revenue from WhatsApp journeys, proved against a hold-out group${m.uplift.some((u: any) => u.estimate) ? ' (estimate)' : ''}`);
  if (m.cost_paise) hl.push(`WhatsApp messages cost ${rupee(m.cost_paise)}${m.roi ? `, return ${m.roi}×` : ''}`);
  return { ...m, highlights: hl };
});

/** Control Centre: one row per client with WhatsApp health and results; network totals; best journeys across salons. */
export async function agencyWhatsApp(ctx: Ctx, agencyId: string, days = 30) {
  if (!hasAgencyPerm(ctx, agencyId, 'agency.read') && !ctx.actor.platform) throw forbidden();
  const since = new Date(ctx.now.getTime() - days * 86400000);
  const bizs = await q(ctx, `SELECT id, name, plan FROM businesses WHERE agency_id = $1 AND status = 'active' ORDER BY name`, [agencyId]);
  const rows = [];
  for (const b of bizs) {
    const f = await flags(ctx, b.id);
    const n = await numberForBusiness(ctx, b.id);
    const m = await one(ctx, `SELECT count(*) FILTER (WHERE status IN ('sent','delivered','read'))::int AS sent, count(*) FILTER (WHERE status IN ('failed','dead') AND error_code NOT IN ('holdout','no_marketing_consent','rested','cap_daily','cap_weekly','cap_monthly','dormant'))::int AS failed,
        coalesce(sum(cost_paise), 0)::int AS cost, coalesce(sum(cost_paise) FILTER (WHERE category = 'marketing' AND sent_at >= date_trunc('month', $3::timestamptz)), 0)::int AS marketing_month
      FROM wa.messages WHERE business_id = $1 AND direction = 'out' AND created_at >= $2`, [b.id, since, ctx.now]);
    const c = await one(ctx, `SELECT count(*) FILTER (WHERE awaiting_reply_since IS NOT NULL AND ('handover' = ANY(labels) OR bot_paused_until > $2))::int AS unanswered, count(*) FILTER (WHERE last_inbound_at >= $3)::int AS active FROM wa.conversations WHERE business_id = $1 AND NOT private`, [b.id, ctx.now, since]);
    const rejected = await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM wa.template_submissions WHERE number_id = $1 AND status IN ('REJECTED','PAUSED')`, [n?.id ?? '00000000-0000-0000-0000-000000000000']);
    const optOuts = await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM consent_events WHERE business_id = $1 AND status = 'opted_out' AND created_at >= $2`, [b.id, since]);
    const reviews = await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM wa.ai_reviews WHERE business_id = $1 AND status = 'open'`, [b.id]);
    const budget = Number(f['whatsapp.budget_monthly_paise'] ?? 0);
    const alerts: string[] = [];
    if (n?.quality === 'YELLOW' || n?.quality === 'RED') alerts.push(`number quality ${n.quality}`);
    if (!n) alerts.push('no WhatsApp number connected');
    if ((rejected?.n ?? 0) > 0) alerts.push(`${rejected!.n} templates rejected or paused`);
    if ((c?.unanswered ?? 0) > 0) alerts.push(`${c!.unanswered} chats waiting for a person`);
    if ((m?.failed ?? 0) > 5) alerts.push(`${m!.failed} failed sends`);
    if (budget && m!.marketing_month >= budget * 0.8) alerts.push('marketing budget 80%+ used');
    if (m?.sent && (optOuts?.n ?? 0) / m.sent > 0.02) alerts.push('opt-out spike');
    rows.push({ business_id: b.id, name: b.name, plan: b.plan, mode: f['messaging.whatsapp_mode'] === 'own' ? 'B' : 'A', provider: n?.provider ?? null, quality: n?.quality ?? null,
      sent: m?.sent ?? 0, failed: m?.failed ?? 0, cost_paise: m?.cost ?? 0, active_chats: c?.active ?? 0, unanswered: c?.unanswered ?? 0, opt_outs: optOuts?.n ?? 0, ai_reviews_open: reviews?.n ?? 0, alerts });
  }
  const best = await q(ctx, `SELECT m.type, count(*)::int AS sent, count(DISTINCT o.id)::int AS visits, round(count(DISTINCT o.id)::numeric * 100 / greatest(count(*), 1), 1)::float AS visits_per_100
    FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id JOIN businesses b ON b.id = m.business_id
    LEFT JOIN orders o ON o.customer_id = c.customer_id AND o.status = 'completed' AND o.created_at BETWEEN m.sent_at AND m.sent_at + interval '14 days'
    WHERE b.agency_id = $1 AND (m.payload->>'marketing')::boolean AND m.status IN ('sent','delivered','read') AND m.sent_at >= $2 GROUP BY 1 HAVING count(*) >= 5 ORDER BY 4 DESC LIMIT 10`, [agencyId, since]);
  return {
    rows, best_journeys: best,
    totals: { sent: rows.reduce((a, r) => a + r.sent, 0), cost_paise: rows.reduce((a, r) => a + r.cost_paise, 0), unanswered: rows.reduce((a, r) => a + r.unanswered, 0), salons_with_alerts: rows.filter((r) => r.alerts.length).length },
    mode_a_cost_per_salon: rows.filter((r) => r.mode === 'A').map((r) => ({ name: r.name, plan: r.plan, cost_paise: r.cost_paise })),
  };
}
