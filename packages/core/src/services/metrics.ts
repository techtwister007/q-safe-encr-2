import { one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { addDays, dayRange, localDate, rupees, weekday, zonedTime } from '../util.ts';
import { flags } from './flags.ts';

/** Message types that count as "reminders" for attribution (a later visit is credited to them). */
export const ATTRIBUTED_TYPES = ['revisit_reminder', 'win_back', 'campaign', 'festival_wish', 'birthday_wish', 'anniversary_wish', 'entitlement_unused_sessions', 'entitlement_expiry', 'membership_renewal'];
const SENT = `('dispatched','sent','delivered','read')`;

async function tz(ctx: Ctx, businessId: string): Promise<string> {
  const b = await one<{ timezone: string }>(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [businessId]);
  if (!b) throw notFound('Business');
  return b.timezone;
}

export interface Period { from: string; to: string }

/** Inclusive local-date period → [start, end) instants. */
function range(p: Period, timeZone: string) {
  if (p.from > p.to) throw badRequest('from must be on or before to');
  return { start: zonedTime(p.from, '00:00', timeZone), end: zonedTime(addDays(p.to, 1), '00:00', timeZone) };
}

export function monthPeriod(month: string): Period {
  const from = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from, to: `${month}-${String(last).padStart(2, '0')}` };
}

async function salesBetween(ctx: Ctx, businessId: string, start: Date, end: Date) {
  const r = await one(ctx, `SELECT count(*)::int AS bills, coalesce(sum(total_paise),0)::int AS sales, coalesce(sum(service_revenue_paise),0)::int AS service_revenue_paise,
      coalesce(sum(due_paise),0)::int AS due, coalesce(sum(manual_discount_paise),0)::int AS discounts,
      coalesce(sum(member_discount_paise + offer_discount_paise),0)::int AS member_offer_discounts, coalesce(sum(tax_paise),0)::int AS tax
    FROM orders WHERE business_id = $1 AND status = 'completed' AND created_at >= $2 AND created_at < $3`, [businessId, start, end]);
  const pay = await q(ctx, `SELECT mode, kind, coalesce(sum(amount_paise),0)::int AS amount FROM payments
    WHERE business_id = $1 AND NOT voided AND created_at >= $2 AND created_at < $3 GROUP BY 1,2`, [businessId, start, end]);
  const modes: Record<string, number> = {};
  let collected = 0, prepaidUsed = 0;
  for (const p of pay) {
    if (p.mode === 'prepaid') { prepaidUsed += p.amount; continue; }
    if (p.mode === 'advance') continue; // advance applied to a bill was already collected when taken
    const sign = p.kind === 'refund' ? -1 : 1;
    modes[p.mode] = (modes[p.mode] ?? 0) + sign * p.amount;
    collected += sign * p.amount;
  }
  const sold = await one(ctx, `SELECT coalesce(sum(l.net_paise),0)::int AS amount, count(*)::int AS n FROM order_lines l JOIN orders o ON o.id = l.order_id
    WHERE o.business_id = $1 AND o.status = 'completed' AND l.kind = 'entitlement' AND o.created_at >= $2 AND o.created_at < $3`, [businessId, start, end]);
  return { ...r, collected_paise: collected, by_mode: modes, prepaid_used_paise: prepaidUsed, cards_sold_paise: sold.amount, cards_sold: sold.n };
}

/** Owner "Today" tab: numbers for a day with a comparison to the usual same weekday (last 4 weeks). */
export async function todayMetrics(ctx: Ctx, businessId: string, date?: string) {
  requirePerm(ctx, businessId, 'dashboard.read');
  const zone = await tz(ctx, businessId);
  const day = date ?? localDate(ctx.now, zone);
  const { start, end } = dayRange(day, zone);
  const s = await salesBetween(ctx, businessId, start, end);
  const prev: number[] = [];
  for (let i = 1; i <= 4; i++) {
    const d = addDays(day, -7 * i);
    const r = dayRange(d, zone);
    const x = await one(ctx, `SELECT coalesce(sum(total_paise),0)::int AS sales, count(*)::int AS bills FROM orders WHERE business_id = $1 AND status = 'completed' AND created_at >= $2 AND created_at < $3`, [businessId, r.start, r.end]);
    prev.push(x.sales);
  }
  const nonZero = prev.filter((x) => x > 0);
  const usual = nonZero.length ? Math.round(nonZero.reduce((a, b) => a + b, 0) / nonZero.length) : null;
  const newCustomers = (await one(ctx, `SELECT count(*)::int AS n FROM customers WHERE business_id = $1 AND merged_into IS NULL AND first_visit_at >= $2 AND first_visit_at < $3`, [businessId, start, end])).n;
  const visits = (await one(ctx, `SELECT count(DISTINCT customer_id)::int AS n FROM orders WHERE business_id = $1 AND status = 'completed' AND customer_id IS NOT NULL AND created_at >= $2 AND created_at < $3`, [businessId, start, end])).n;
  const bookings = await q(ctx, `SELECT status, count(*)::int AS n FROM bookings WHERE business_id = $1 AND start_at >= $2 AND start_at < $3 GROUP BY 1`, [businessId, start, end]);
  const byStaff = await staffBreakdown(ctx, businessId, start, end);
  const top = await q(ctx, `SELECT l.name, count(*)::int AS n, sum(l.net_paise)::int AS revenue FROM order_lines l JOIN orders o ON o.id = l.order_id
    WHERE o.business_id = $1 AND o.status = 'completed' AND l.kind = 'service' AND o.created_at >= $2 AND o.created_at < $3 GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT 5`, [businessId, start, end]);
  const closing = await one(ctx, 'SELECT counted_cash_paise, difference_paise, note, status FROM closings WHERE business_id = $1 AND date = $2', [businessId, day]);
  const pendingApprovals = (await one(ctx, `SELECT count(*)::int AS n FROM approvals WHERE business_id = $1 AND status = 'pending'`, [businessId])).n;
  const openComplaints = (await one(ctx, `SELECT count(*)::int AS n FROM complaints WHERE business_id = $1 AND status <> 'resolved'`, [businessId])).n;
  return {
    date: day, ...s, avg_bill_paise: s.bills ? Math.round(s.sales / s.bills) : 0, new_customers: newCustomers, customers_served: visits,
    usual_weekday_sales_paise: usual, vs_usual_percent: usual ? Math.round(((s.sales - usual) / usual) * 100) : null, weekday: weekday(day),
    bookings: Object.fromEntries(bookings.map((b: any) => [b.status, b.n])), by_staff: byStaff, top_services: top, closing,
    pending_approvals: pendingApprovals, open_complaints: openComplaints,
  };
}

async function staffBreakdown(ctx: Ctx, businessId: string, start: Date, end: Date) {
  return q(ctx, `SELECT s.id AS staff_id, s.name, count(*)::int AS services, count(DISTINCT l.order_id)::int AS bills,
      sum(l.net_paise + l.package_value_paise)::int AS revenue_paise, sum(l.commission_paise)::int AS commission_paise
    FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN staff s ON s.id = l.staff_id
    WHERE o.business_id = $1 AND o.status = 'completed' AND o.created_at >= $2 AND o.created_at < $3 AND l.kind IN ('service','product','addon')
    GROUP BY 1,2 ORDER BY revenue_paise DESC`, [businessId, start, end]);
}

/** Owner "Insights" tab. */
export async function insights(ctx: Ctx, businessId: string, p: Period) {
  requirePerm(ctx, businessId, 'dashboard.read');
  const zone = await tz(ctx, businessId);
  const { start, end } = range(p, zone);
  const totals = await salesBetween(ctx, businessId, start, end);
  const daily = await q(ctx, `SELECT to_char(created_at AT TIME ZONE $4, 'YYYY-MM-DD') AS date, count(*)::int AS bills, sum(total_paise)::int AS sales, sum(service_revenue_paise)::int AS service_revenue
    FROM orders WHERE business_id = $1 AND status = 'completed' AND created_at >= $2 AND created_at < $3 GROUP BY 1 ORDER BY 1`, [businessId, start, end, zone]);
  const byCategory = await q(ctx, `SELECT coalesce(c.name, 'Other') AS category, count(*)::int AS n, sum(l.net_paise + l.package_value_paise)::int AS revenue_paise
    FROM order_lines l JOIN orders o ON o.id = l.order_id LEFT JOIN catalogue_categories c ON c.id = l.category_id
    WHERE o.business_id = $1 AND o.status = 'completed' AND o.created_at >= $2 AND o.created_at < $3 AND l.kind IN ('service','product','addon') GROUP BY 1 ORDER BY 3 DESC`, [businessId, start, end]);
  const byItem = await q(ctx, `SELECT l.name, count(*)::int AS n, sum(l.net_paise + l.package_value_paise)::int AS revenue_paise
    FROM order_lines l JOIN orders o ON o.id = l.order_id
    WHERE o.business_id = $1 AND o.status = 'completed' AND o.created_at >= $2 AND o.created_at < $3 AND l.kind IN ('service','product') GROUP BY 1 ORDER BY 3 DESC LIMIT 20`, [businessId, start, end]);
  const byStaff = await staffBreakdown(ctx, businessId, start, end);
  const repeat = await one(ctx, `SELECT count(DISTINCT o.customer_id)::int AS customers,
      count(DISTINCT o.customer_id) FILTER (WHERE c.first_visit_at < $2)::int AS returning
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.business_id = $1 AND o.status = 'completed' AND o.created_at >= $2 AND o.created_at < $3`, [businessId, start, end]);
  const prepaid = await prepaidSummary(ctx, businessId);
  const discounts = await q(ctx, `SELECT coalesce(manual_discount_reason, 'Other') AS reason, count(*)::int AS n, sum(manual_discount_paise)::int AS amount
    FROM orders WHERE business_id = $1 AND status = 'completed' AND manual_discount_paise > 0 AND created_at >= $2 AND created_at < $3 GROUP BY 1 ORDER BY 3 DESC`, [businessId, start, end]);
  const cancelled = await one(ctx, `SELECT count(*)::int AS n, coalesce(sum(total_paise),0)::int AS amount FROM orders WHERE business_id = $1 AND status = 'cancelled' AND created_at >= $2 AND created_at < $3`, [businessId, start, end]);
  return {
    period: p, ...totals, avg_bill_paise: totals.bills ? Math.round(totals.sales / totals.bills) : 0, daily, by_category: byCategory, by_item: byItem,
    by_staff: byStaff, customers: repeat.customers, returning_customers: repeat.returning,
    repeat_rate_percent: repeat.customers ? Math.round((repeat.returning / repeat.customers) * 100) : 0, prepaid, discounts, cancelled_bills: cancelled,
  };
}

/** Outstanding stored value (liability) and active cards. */
export async function prepaidSummary(ctx: Ctx, businessId: string) {
  const prepaid = await one(ctx, `SELECT coalesce(sum(le.delta),0)::int AS outstanding FROM ledger_entries le JOIN customer_entitlements e ON e.id = le.entitlement_id
    WHERE le.business_id = $1 AND le.kind = 'prepaid' AND e.status = 'active'`, [businessId]);
  const sessions = await one(ctx, `SELECT coalesce(sum(le.delta),0)::int AS left FROM ledger_entries le JOIN customer_entitlements e ON e.id = le.entitlement_id
    WHERE le.business_id = $1 AND le.kind = 'session' AND e.status = 'active'`, [businessId]);
  const active = await q(ctx, `SELECT type, count(*)::int AS n FROM customer_entitlements WHERE business_id = $1 AND status = 'active' GROUP BY 1`, [businessId]);
  const expiring = (await one(ctx, `SELECT count(*)::int AS n FROM customer_entitlements WHERE business_id = $1 AND status = 'active' AND expires_at < $2`, [businessId, new Date(ctx.now.getTime() + 30 * 86400000)])).n;
  return { prepaid_outstanding_paise: prepaid.outstanding, sessions_outstanding: sessions.left, active: Object.fromEntries(active.map((a: any) => [a.type, a.n])), expiring_30_days: expiring };
}

/** Owner "Customers" tab numbers. */
export async function customerMetrics(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'dashboard.read');
  const f = await flags(ctx, businessId);
  const [d1, d2] = f['retention.inactive_days'] as number[];
  const now = ctx.now.getTime();
  const r = await one(ctx, `SELECT count(*)::int AS total,
      count(*) FILTER (WHERE last_visit_at >= $2)::int AS active_90,
      count(*) FILTER (WHERE last_visit_at < $3)::int AS inactive_1,
      count(*) FILTER (WHERE last_visit_at < $4)::int AS inactive_2,
      count(*) FILTER (WHERE whatsapp_consent = 'opted_in')::int AS opted_in,
      count(*) FILTER (WHERE whatsapp_consent = 'opted_out')::int AS opted_out,
      count(*) FILTER (WHERE first_visit_at >= $5)::int AS new_30,
      count(*) FILTER (WHERE visits_count >= 2)::int AS repeat_customers
    FROM customers WHERE business_id = $1 AND merged_into IS NULL`,
    [businessId, new Date(now - 90 * 86400000), new Date(now - d1 * 86400000), new Date(now - d2 * 86400000), new Date(now - 30 * 86400000)]);
  const members = (await one(ctx, `SELECT count(DISTINCT customer_id)::int AS n FROM customer_entitlements WHERE business_id = $1 AND status = 'active' AND type = 'membership'`, [businessId])).n;
  const top = await q(ctx, `SELECT id, name, visits_count, total_spent_paise, last_visit_at FROM customers WHERE business_id = $1 AND merged_into IS NULL ORDER BY total_spent_paise DESC LIMIT 10`, [businessId]);
  const sources = await q(ctx, `SELECT source, count(*)::int AS n FROM customers WHERE business_id = $1 AND merged_into IS NULL GROUP BY 1 ORDER BY 2 DESC`, [businessId]);
  return { ...r, [`inactive_${d1}`]: r.inactive_1, [`inactive_${d2}`]: r.inactive_2, inactive_thresholds: [d1, d2], members, top_spenders: top, by_source: sources };
}

export async function feedbackMetrics(ctx: Ctx, businessId: string, p?: Period) {
  requirePerm(ctx, businessId, 'dashboard.read');
  const zone = await tz(ctx, businessId);
  const { start, end } = p ? range(p, zone) : { start: new Date(0), end: new Date(ctx.now.getTime() + 1) };
  const r = await one(ctx, `SELECT count(*)::int AS n, round(avg(rating)::numeric, 2)::float AS avg FROM feedback WHERE business_id = $1 AND created_at >= $2 AND created_at < $3`, [businessId, start, end]);
  const dist = await q(ctx, `SELECT rating, count(*)::int AS n FROM feedback WHERE business_id = $1 AND created_at >= $2 AND created_at < $3 GROUP BY 1 ORDER BY 1`, [businessId, start, end]);
  const c = await one(ctx, `SELECT count(*) FILTER (WHERE status <> 'resolved')::int AS open, count(*) FILTER (WHERE status = 'resolved')::int AS resolved,
      round(avg(extract(epoch FROM resolved_at - opened_at) / 3600) FILTER (WHERE status = 'resolved')::numeric, 1)::float AS avg_resolution_hours
    FROM complaints WHERE business_id = $1 AND opened_at >= $2 AND opened_at < $3`, [businessId, start, end]);
  const byStaff = await q(ctx, `SELECT s.name, count(*)::int AS complaints FROM complaints k JOIN staff s ON s.id = k.staff_id WHERE k.business_id = $1 AND k.opened_at >= $2 AND k.opened_at < $3 GROUP BY 1 ORDER BY 2 DESC`, [businessId, start, end]);
  return { responses: r.n, avg_rating: r.avg, distribution: Object.fromEntries(dist.map((d: any) => [d.rating, d.n])), complaints: c, complaints_by_staff: byStaff };
}

/** Owner "Growth" tab: proof that the agency's work is producing results. */
export async function growthMetrics(ctx: Ctx, businessId: string, p: Period) {
  requirePerm(ctx, businessId, 'dashboard.read');
  const zone = await tz(ctx, businessId);
  const { start, end } = range(p, zone);
  const f = await flags(ctx, businessId);
  const windowDays = f['attribution.window_days'] as number;
  const rep = await q(ctx, `SELECT date, rating::float AS rating, review_count FROM reputation_snapshots WHERE business_id = $1 ORDER BY date, created_at`, [businessId]);
  const before = [...rep].reverse().find((r: any) => r.date < p.from) ?? rep.find((r: any) => r.date >= p.from && r.date <= p.to) ?? null;
  const latest = [...rep].reverse().find((r: any) => r.date <= p.to) ?? null;
  const reputation = latest ? {
    rating: latest.rating, reviews: latest.review_count, start_rating: before?.rating ?? null, start_reviews: before?.review_count ?? null,
    new_reviews: before ? latest.review_count - before.review_count : null, history: rep.filter((r: any) => r.date <= p.to).slice(-12),
  } : null;
  const taps = await q(ctx, `SELECT s.placement, s.label, s.code, count(*) FILTER (WHERE e.event = 'open')::int AS opens, count(*) FILTER (WHERE e.event = 'click')::int AS clicks
    FROM link_events e JOIN smart_links s ON s.id = e.link_id WHERE e.business_id = $1 AND e.created_at >= $2 AND e.created_at < $3 GROUP BY 1,2,3 ORDER BY opens DESC`, [businessId, start, end]);
  const tapSources = await q(ctx, `SELECT coalesce(source, 'unknown') AS source, count(*)::int AS n FROM link_events WHERE business_id = $1 AND event = 'open' AND created_at >= $2 AND created_at < $3 GROUP BY 1`, [businessId, start, end]);
  const buttons = await q(ctx, `SELECT button, count(*)::int AS n FROM link_events WHERE business_id = $1 AND event = 'click' AND created_at >= $2 AND created_at < $3 GROUP BY 1 ORDER BY 2 DESC`, [businessId, start, end]);
  const leads = await q(ctx, `SELECT source, count(*)::int AS n, count(*) FILTER (WHERE status = 'booked')::int AS booked, count(*) FILTER (WHERE status = 'lost')::int AS lost
    FROM leads WHERE business_id = $1 AND created_at >= $2 AND created_at < $3 GROUP BY 1 ORDER BY 2 DESC`, [businessId, start, end]);
  const bookingSources = await q(ctx, `SELECT source, count(*)::int AS n FROM bookings WHERE business_id = $1 AND created_at >= $2 AND created_at < $3 GROUP BY 1 ORDER BY 2 DESC`, [businessId, start, end]);
  const messages = await q(ctx, `SELECT type, count(*)::int AS n FROM message_requests WHERE business_id = $1 AND status IN ${SENT} AND coalesce(dispatched_at, send_after) >= $2 AND coalesce(dispatched_at, send_after) < $3 GROUP BY 1 ORDER BY 2 DESC`, [businessId, start, end]);
  const attributed = await attribution(ctx, businessId, start, end, windowDays);
  const feedback = await one(ctx, `SELECT count(*)::int AS n, round(avg(rating)::numeric, 2)::float AS avg FROM feedback WHERE business_id = $1 AND created_at >= $2 AND created_at < $3`, [businessId, start, end]);
  const reviewAsks = (await one(ctx, `SELECT count(*)::int AS n FROM message_requests WHERE business_id = $1 AND type = 'post_visit_feedback_review' AND status IN ${SENT} AND coalesce(dispatched_at, send_after) >= $2 AND coalesce(dispatched_at, send_after) < $3`, [businessId, start, end])).n;
  return {
    period: p, reputation, review_requests_sent: reviewAsks, private_feedback: feedback, taps, tap_sources: Object.fromEntries(tapSources.map((t: any) => [t.source, t.n])),
    tap_buttons: buttons, leads, booking_sources: bookingSources, messages_sent: messages, messages_sent_total: messages.reduce((a: number, m: any) => a + m.n, 0),
    returned_after_reminders: attributed, attribution_window_days: windowDays,
  };
}

/** Customers who billed within N days after receiving a reminder/campaign message (credited to the latest such message). */
export async function attribution(ctx: Ctx, businessId: string, start: Date, end: Date, windowDays: number) {
  const rows = await q(ctx, `SELECT m.type, m.campaign_id, o.customer_id, o.total_paise FROM orders o
    JOIN LATERAL (SELECT type, campaign_id FROM message_requests m WHERE m.business_id = o.business_id AND m.customer_id = o.customer_id
       AND m.type = ANY($4) AND m.status IN ${SENT} AND coalesce(m.dispatched_at, m.send_after) <= o.created_at
       AND coalesce(m.dispatched_at, m.send_after) > o.created_at - make_interval(days => $5)
       ORDER BY coalesce(m.dispatched_at, m.send_after) DESC, m.created_at DESC LIMIT 1) m ON true
    WHERE o.business_id = $1 AND o.status = 'completed' AND o.created_at >= $2 AND o.created_at < $3`, [businessId, start, end, ATTRIBUTED_TYPES, windowDays]);
  const byType: Record<string, { customers: number; revenue_paise: number }> = {};
  const seen = new Set<string>();
  let revenue = 0;
  for (const r of rows) {
    const t = (byType[r.type] ??= { customers: 0, revenue_paise: 0 });
    const key = `${r.type}:${r.customer_id}`;
    if (!seen.has(key)) { t.customers++; seen.add(key); }
    t.revenue_paise += r.total_paise;
    revenue += r.total_paise;
  }
  return { customers: new Set(rows.map((r: any) => r.customer_id)).size, revenue_paise: revenue, by_type: byType };
}

/** Plain-language highlights used in the monthly report and the summary message. */
export function highlights(i: any, g: any, prevSales: number | null): string[] {
  const out: string[] = [];
  out.push(`Sales ${rupees(i.sales)} from ${i.bills} bills (average ${rupees(i.avg_bill_paise)}).`);
  if (prevSales !== null && prevSales > 0) {
    const pct = Math.round(((i.sales - prevSales) / prevSales) * 100);
    out.push(`${pct >= 0 ? 'Up' : 'Down'} ${Math.abs(pct)}% on the previous month.`);
  }
  if (g.returned_after_reminders.customers) out.push(`${g.returned_after_reminders.customers} customers came back after our reminders, spending ${rupees(g.returned_after_reminders.revenue_paise)}.`);
  if (g.reputation?.new_reviews) out.push(`${g.reputation.new_reviews} new Google reviews; rating ${g.reputation.rating}.`);
  const opens = g.taps.reduce((a: number, t: any) => a + t.opens, 0);
  if (opens) out.push(`${opens} taps/scans on your NFC & QR cards.`);
  const leads = g.leads.reduce((a: number, l: any) => a + l.n, 0);
  if (leads) out.push(`${leads} new enquiries, ${g.leads.reduce((a: number, l: any) => a + l.booked, 0)} booked.`);
  if (i.repeat_rate_percent) out.push(`${i.repeat_rate_percent}% of customers were returning customers.`);
  return out;
}
