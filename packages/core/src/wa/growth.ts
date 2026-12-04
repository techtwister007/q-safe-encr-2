import crypto from 'node:crypto';
import { hasPerm, one, q, requirePerm, SYSTEM, type Ctx } from '../context.ts';
import { AppError, badRequest, notFound } from '../errors.ts';
import { addDays, localDate, localTime, normalizePhone, randomToken, sha256, weekday, zonedTime } from '../util.ts';
import { decideApproval, registerApprovalExecutor, requestApproval } from '../services/approvals.ts';
import { audit } from '../services/audit.ts';
import { mark } from '../services/automations.ts';
import { flags, setFlag } from '../services/flags.ts';
import { createCampaign, previewSegment, revisitDue, submitCampaign } from '../services/growth.ts';
import { slotsForDay } from '../services/availability.ts';
import { siteBase } from '../services/urls.ts';
import { registerAction, registerPreHandler } from './bot.ts';
import { conversationFor, windowOpen, type Conversation } from './conversations.ts';
import { BTN, typeInfo } from './library.ts';
import { dateLabel, rupee, timeLabel } from './nlu.ts';
import { numberForBusiness } from './numbers.ts';
import { createPersonalCode } from './retention.ts';
import { priceOf, queueOutgoing } from './send.ts';

/* ───────────── Hold-outs (spec §9.4, owner decision 5) ───────────── */

export const quarterOf = (d: Date) => `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
/** Deterministic and re-drawn every quarter: nobody is left out for good. */
export function inHoldout(customerId: string, quarter: string, percent: number) {
  const h = crypto.createHash('sha256').update(`${customerId}:${quarter}`).digest();
  return h.readUInt32BE(0) % 100 < percent;
}

/** Called by the marketing guard: marketing journeys and campaigns only, never transactional messages. */
export async function holdoutCheck(ctx: Ctx, m: { business_id: string; type: string | null; campaign_id: string | null }, conv: Conversation) {
  if (!conv.customer_id || !m.type || !typeInfo(m.type).holdout) return false;
  const f = await flags(ctx, m.business_id);
  if (!f['whatsapp.holdout']) return false;
  const quarter = quarterOf(ctx.now);
  if (!inHoldout(conv.customer_id, quarter, Number(f['whatsapp.holdout_percent'] ?? 10))) return false;
  await q(ctx, `INSERT INTO wa.holdout_log (business_id, customer_id, type, campaign_id, quarter, held_at) VALUES ($1,$2,$3,$4,$5,$6)`, [m.business_id, conv.customer_id, m.type, m.campaign_id, quarter, ctx.now]);
  return true;
}

/* ───────────── A/B variants (spec §9.4) ───────────── */

export function abVariant<T extends { label: string }>(campaignId: string, customerId: string, variants: T[]): T | null {
  if (!variants.length) return null;
  const h = crypto.createHash('sha256').update(`${campaignId}:${customerId}`).digest().readUInt32BE(0);
  return variants[h % variants.length];
}

/* ───────────── Estimates, budget, opt-out alarm ───────────── */

/** Reach and cost before sending: segment, minus no-consent, hold-out (~%), and the marketing price. */
export async function campaignEstimate(ctx: Ctx, bid: string, segment: any) {
  requirePerm(ctx, bid, 'campaigns.read');
  const f = await flags(ctx, bid);
  const p = await previewSegment(ctx, bid, segment);
  const holdout = f['whatsapp.holdout'] ? Math.round((p.reachable * Number(f['whatsapp.holdout_percent'] ?? 10)) / 100) : 0;
  const send = p.reachable - holdout;
  const unit = await priceOf(ctx, 'marketing', false);
  const avg = await one<{ v: number }>(ctx, `SELECT coalesce(avg(total_paise), 0)::int AS v FROM orders WHERE business_id = $1 AND status = 'completed' AND created_at > $2`, [bid, new Date(ctx.now.getTime() - 90 * 86400000)]);
  const conv = await one<{ r: number }>(ctx, `SELECT CASE WHEN count(*) = 0 THEN 0.04 ELSE greatest(0.01, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM orders o JOIN wa.conversations c ON c.customer_id = o.customer_id WHERE c.id = m.conversation_id AND o.created_at BETWEEN m.sent_at AND m.sent_at + interval '14 days'))::float / count(*)) END AS r
    FROM wa.messages m WHERE m.business_id = $1 AND m.category = 'marketing' AND m.sent_at > $2`, [bid, new Date(ctx.now.getTime() - 180 * 86400000)]);
  const expectedBookings = Math.round(send * (conv?.r ?? 0.04) * 10) / 10;
  const budget = Number(f['whatsapp.budget_monthly_paise'] ?? 0);
  return { audience: p.total ?? p.reachable, reachable: p.reachable, holdout, will_send: send, unit_cost_paise: unit, max_cost_paise: send * unit,
    expected_bookings: expectedBookings, expected_revenue_paise: Math.round(expectedBookings * (avg?.v ?? 0)), budget_paise: budget || null, note: 'Customers who are rested, dormant or over their caps are skipped at send time, so the real cost is usually lower.' };
}

/** After a paid marketing send: 80% of the monthly budget alerts the owner and VectorScale once a month. */
export async function budgetAlert(ctx: Ctx, bid: string) {
  const f = await flags(ctx, bid);
  const cap = Number(f['whatsapp.budget_monthly_paise'] ?? 0);
  if (!cap) return;
  const month = localDate(ctx.now).slice(0, 7);
  const spent = (await one<{ p: number }>(ctx, `SELECT coalesce(sum(cost_paise), 0)::int AS p FROM wa.messages WHERE business_id = $1 AND category = 'marketing' AND to_char(sent_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $2`, [bid, month]))!.p;
  if (spent < cap * 0.8 || !(await mark(ctx, bid, `budget80:${month}`))) return;
  const { enqueueMessage } = await import('../services/messaging.ts');
  const message = `WhatsApp marketing spend is ${rupee(spent)} of the ${rupee(cap)} monthly budget (80%).`;
  await enqueueMessage(ctx, { business_id: bid, recipient: 'owner', type: 'owner_alert', category: 'transactional', data: { message }, dedupe_key: `budget80:${month}` });
  await enqueueMessage(ctx, { business_id: bid, recipient: 'agency', type: 'owner_alert', category: 'transactional', data: { message }, dedupe_key: `budget80a:${month}` });
}

/** A campaign whose opt-outs exceed the threshold is paused and the agency alerted (spec §9.5). */
export async function optOutAlarm(ctx: Ctx) {
  const rows = await q(ctx, `SELECT m.campaign_id, m.business_id, count(*)::int AS sent,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM consent_events e WHERE e.customer_id = c.customer_id AND e.status = 'opted_out' AND e.created_at BETWEEN m.sent_at AND m.sent_at + interval '3 days'))::int AS opted_out
    FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE m.campaign_id IS NOT NULL AND m.status IN ('sent','delivered','read') AND m.sent_at > $1 GROUP BY 1,2`, [new Date(ctx.now.getTime() - 3 * 86400000)]);
  let paused = 0;
  for (const r of rows) {
    const pct = Number((await flags(ctx, r.business_id))['whatsapp.opt_out_alarm_percent'] ?? 3);
    if (r.sent < 20 || (r.opted_out / r.sent) * 100 <= pct) continue;
    if (!(await mark(ctx, r.business_id, `optout_alarm:${r.campaign_id}`))) continue;
    await q(ctx, `UPDATE wa.messages SET status = 'cancelled', error_code = 'campaign_paused', error = 'Paused: opt-out rate too high' WHERE campaign_id = $1 AND status = 'queued'`, [r.campaign_id]);
    await q(ctx, `UPDATE message_requests SET status = 'cancelled', status_at = $2 WHERE campaign_id = $1 AND status = 'pending'`, [r.campaign_id, ctx.now]);
    const { enqueueMessage } = await import('../services/messaging.ts');
    await enqueueMessage(ctx, { business_id: r.business_id, recipient: 'agency', type: 'owner_alert', category: 'transactional', data: { message: `Campaign paused: ${r.opted_out} of ${r.sent} recipients opted out (over ${pct}%).` }, dedupe_key: `optout_alarm:${r.campaign_id}` });
    paused++;
  }
  return { paused };
}

/* ───────────── Results and uplift (spec §9.4, §10) ───────────── */

async function groupOutcome(ctx: Ctx, bid: string, rows: { customer_id: string; at: Date }[], windowDays: number) {
  if (!rows.length) return { n: 0, visits: 0, revenue_paise: 0 };
  const r = await one<{ visits: number; revenue: number }>(ctx, `SELECT count(o.id)::int AS visits, coalesce(sum(o.total_paise), 0)::bigint AS revenue FROM unnest($2::uuid[], $3::timestamptz[]) AS g(customer_id, at)
    JOIN orders o ON o.customer_id = g.customer_id AND o.business_id = $1 AND o.status = 'completed' AND o.created_at BETWEEN g.at AND g.at + make_interval(days => $4)`, [bid, rows.map((x) => x.customer_id), rows.map((x) => x.at), windowDays]);
  return { n: rows.length, visits: r?.visits ?? 0, revenue_paise: Number(r?.revenue ?? 0) };
}

/**
 * Incremental revenue = messaged group − hold-out group, per customer, in the attribution window. Small salons
 * (under 30 in either group) get the network-wide uplift for that journey applied to their volume, labelled as an estimate.
 */
export async function uplift(ctx: Ctx, bid: string, input: { type: string; from: string; to: string; campaign_id?: string | null }) {
  const windowDays = Number((await flags(ctx, bid))['attribution.window_days'] ?? 14);
  const groups = async (b: string) => {
    const treated = await q(ctx, `SELECT DISTINCT ON (c.customer_id) c.customer_id, m.sent_at AS at FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id
      WHERE m.business_id = $1 AND m.type = $2 AND m.status IN ('sent','delivered','read') AND c.customer_id IS NOT NULL AND m.sent_at::date BETWEEN $3 AND $4 ${input.campaign_id ? 'AND m.campaign_id = $5' : ''} ORDER BY c.customer_id, m.sent_at`,
      input.campaign_id ? [b, input.type, input.from, input.to, input.campaign_id] : [b, input.type, input.from, input.to]);
    const held = await q(ctx, `SELECT DISTINCT ON (customer_id) customer_id, held_at AS at FROM wa.holdout_log WHERE business_id = $1 AND type = $2 AND held_at::date BETWEEN $3 AND $4 ${input.campaign_id ? 'AND campaign_id = $5' : ''} ORDER BY customer_id, held_at`,
      input.campaign_id ? [b, input.type, input.from, input.to, input.campaign_id] : [b, input.type, input.from, input.to]);
    return { t: await groupOutcome(ctx, b, treated, windowDays), h: await groupOutcome(ctx, b, held, windowDays) };
  };
  const { t, h } = await groups(bid);
  const per = (g: { n: number; revenue_paise: number; visits: number }) => (g.n ? g.revenue_paise / g.n : 0);
  if (t.n >= 30 && h.n >= 30) {
    const upc = per(t) - per(h);
    return { type: input.type, messaged: t, holdout: h, uplift_per_customer_paise: Math.round(upc), incremental_revenue_paise: Math.round(upc * t.n), estimate: false };
  }
  // network-pooled estimate (owner decision 5)
  const agency = (await one(ctx, 'SELECT agency_id FROM businesses WHERE id = $1', [bid]))!.agency_id;
  const all = await q(ctx, 'SELECT id FROM businesses WHERE agency_id = $1', [agency]);
  let nt = { n: 0, revenue_paise: 0, visits: 0 }, nh = { n: 0, revenue_paise: 0, visits: 0 };
  for (const b of all) {
    const g = await groups(b.id);
    nt = { n: nt.n + g.t.n, revenue_paise: nt.revenue_paise + g.t.revenue_paise, visits: nt.visits + g.t.visits };
    nh = { n: nh.n + g.h.n, revenue_paise: nh.revenue_paise + g.h.revenue_paise, visits: nh.visits + g.h.visits };
  }
  if (!nt.n || !nh.n) return { type: input.type, messaged: t, holdout: h, uplift_per_customer_paise: null, incremental_revenue_paise: null, estimate: true, note: 'Not enough data yet' };
  const upc = per(nt) - per(nh);
  return { type: input.type, messaged: t, holdout: h, network: { messaged: nt, holdout: nh }, uplift_per_customer_paise: Math.round(upc), incremental_revenue_paise: Math.round(upc * t.n), estimate: true, note: 'Estimate: network-wide uplift for this journey applied to this salon\'s volume' };
}

/** Campaign results per A/B variant: sent, read, visits and revenue in the window, plus the hold-out comparison. */
export async function campaignResults(ctx: Ctx, bid: string, campaignId: string) {
  requirePerm(ctx, bid, 'campaigns.read');
  const c = await one(ctx, 'SELECT * FROM campaigns WHERE id = $1 AND business_id = $2', [campaignId, bid]);
  if (!c) throw notFound('Campaign');
  const windowDays = Number((await flags(ctx, bid))['attribution.window_days'] ?? 14);
  const rows = await q(ctx, `SELECT coalesce(m.payload->>'ab', 'all') AS variant, c.customer_id, m.sent_at, m.read_at, m.status, m.cost_paise FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE m.campaign_id = $1`, [campaignId]);
  const variants = new Map<string, typeof rows>();
  for (const r of rows) variants.set(r.variant, [...(variants.get(r.variant) ?? []), r]);
  const out = [];
  for (const [variant, list] of variants) {
    const sent = list.filter((x) => ['sent', 'delivered', 'read'].includes(x.status));
    const o = await groupOutcome(ctx, bid, sent.filter((x) => x.customer_id).map((x) => ({ customer_id: x.customer_id, at: new Date(x.sent_at) })), windowDays);
    out.push({ variant, sent: sent.length, read: sent.filter((x) => x.read_at).length, failed: list.length - sent.length, cost_paise: list.reduce((a, x) => a + x.cost_paise, 0), visits: o.visits, revenue_paise: o.revenue_paise, bookings_per_100: sent.length ? Math.round((o.visits / sent.length) * 1000) / 10 : 0 });
  }
  const winner = out.length > 1 ? [...out].sort((a, b) => b.bookings_per_100 - a.bookings_per_100)[0].variant : null;
  const from = c.sent_at ? localDate(new Date(c.sent_at)) : localDate(ctx.now);
  return { campaign: { id: c.id, name: c.name, status: c.status }, variants: out, winner_by_bookings: winner, uplift: await uplift(ctx, bid, { type: 'campaign', from, to: addDays(from, 2), campaign_id: campaignId }) };
}

/* ───────────── Stylist links, credit and leaderboard (spec §19.2, §25) ───────────── */

export async function stylistLinks(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'catalogue.read');
  const f = await flags(ctx, bid);
  if (f['stylists.mode'] !== 'promote') throw badRequest('Stylist links are only used in "promote" stylist mode');
  const n = await numberForBusiness(ctx, bid);
  const site = await siteBase(ctx, bid);
  const staff = await q(ctx, 'SELECT id, name FROM staff WHERE business_id = $1 AND active ORDER BY sort, name', [bid]);
  const b = await one(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
  return staff.map((s) => ({ staff_id: s.id, name: s.name, ref: `stylist-${s.id.slice(0, 8)}`, app_url: `${site}/book?staff=${s.id}&ref=stylist-${s.id.slice(0, 8)}`,
    whatsapp_url: n ? `https://wa.me/${n.display_phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Hi ${b.name}, I'd like to book with ${s.name} (ref:stylist-${s.id.slice(0, 8)})`)}` : null }));
}

/** Booking from a stylist's link: credited to the stylist (with the optional bonus) in promote mode. */
export async function creditStylist(ctx: Ctx, conv: Conversation, bookingId: string) {
  const ref = conv.source?.match(/^ref:stylist-([0-9a-f]{8})$/)?.[1];
  if (!ref) return null;
  const f = await flags(ctx, conv.business_id);
  if (f['stylists.mode'] !== 'promote') return null;
  const s = await one(ctx, `SELECT id FROM staff WHERE business_id = $1 AND id::text LIKE $2`, [conv.business_id, `${ref}%`]);
  if (!s) return null;
  const visits = conv.customer_id ? (await one(ctx, 'SELECT visits_count FROM customers WHERE id = $1', [conv.customer_id]))?.visits_count ?? 0 : 0;
  return one(ctx, `INSERT INTO wa.stylist_credits (business_id, staff_id, booking_id, customer_id, new_customer, bonus_paise, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (booking_id) DO NOTHING RETURNING *`,
    [conv.business_id, s.id, bookingId, conv.customer_id, visits === 0, Number(f['stylists.link_bonus_paise'] ?? 0), ctx.now]);
}

/** Promote mode: leaderboard (new clients brought, rebook rate, ratings). Balanced mode: a load view (share of booked minutes), not a ranking. */
export async function stylistBoard(ctx: Ctx, bid: string, days = 30) {
  const f = await flags(ctx, bid);
  const role = ctx.actor.roles?.[bid];
  const ownerish = ctx.actor.type === 'system' || ctx.actor.platform || role === 'owner' || role === 'agency' || ctx.actor.type === 'api_key';
  if (!ownerish && !(f['stylists.mode'] === 'promote' && f['stylists.leaderboard_staff'])) requirePerm(ctx, bid, 'dashboard.read');
  if (f['stylists.mode'] === 'off') return { mode: 'off', rows: [] };
  const since = new Date(ctx.now.getTime() - days * 86400000);
  const load = await q(ctx, `SELECT s.id, s.name, coalesce(sum(l.duration_min), 0)::int AS minutes FROM staff s LEFT JOIN booking_lines l ON l.staff_id = s.id LEFT JOIN bookings b ON b.id = l.booking_id AND b.status IN ('confirmed','arrived','completed') AND l.start_at > $2
    WHERE s.business_id = $1 AND s.active GROUP BY 1,2 ORDER BY 2`, [bid, since]);
  const total = load.reduce((a, r) => a + r.minutes, 0) || 1;
  if (f['stylists.mode'] === 'balanced') return { mode: 'balanced', rows: load.map((r) => ({ staff_id: r.id, name: r.name, share_percent: Math.round((r.minutes / total) * 100) })) };
  const rows = [];
  for (const s of load) {
    const credits = await one(ctx, `SELECT count(*) FILTER (WHERE new_customer)::int AS new_clients, count(*)::int AS link_bookings, coalesce(sum(bonus_paise), 0)::int AS bonus FROM wa.stylist_credits WHERE staff_id = $1 AND created_at > $2`, [s.id, since]);
    const rating = await one(ctx, `SELECT round(avg(f.rating)::numeric, 1)::float AS avg, count(*)::int AS n FROM feedback f WHERE f.business_id = $1 AND f.created_at > $3 AND f.order_id IN (SELECT order_id FROM order_lines WHERE staff_id = $2)`, [bid, s.id, since]);
    const rebook = await one(ctx, `SELECT count(DISTINCT o.customer_id)::int AS served, count(DISTINCT o.customer_id) FILTER (WHERE EXISTS (SELECT 1 FROM bookings b2 WHERE b2.customer_id = o.customer_id AND b2.created_at > o.created_at))::int AS rebooked
      FROM orders o JOIN order_lines l ON l.order_id = o.id WHERE l.staff_id = $1 AND o.created_at > $2`, [s.id, since]);
    rows.push({ staff_id: s.id, name: s.name, share_percent: Math.round((s.minutes / total) * 100), new_clients: credits?.new_clients ?? 0, link_bookings: credits?.link_bookings ?? 0, bonus_paise: credits?.bonus ?? 0,
      rebook_rate: rebook?.served ? Math.round((rebook.rebooked / rebook.served) * 100) : null, rating: rating?.n ? rating.avg : null });
  }
  return { mode: 'promote', rows: rows.sort((a, b) => b.new_clients - a.new_clients || (b.rating ?? 0) - (a.rating ?? 0)) };
}

/* ───────────── Fill tomorrow's empty slots (spec §19.5) ───────────── */

export async function emptySlotCandidates(ctx: Ctx, bid: string) {
  const biz = await one(ctx, 'SELECT timezone, name FROM businesses WHERE id = $1', [bid]);
  const tomorrow = addDays(localDate(ctx.now, biz.timezone), 1);
  const item = await one(ctx, `SELECT id FROM catalogue_items WHERE business_id = $1 AND active AND kind = 'service' ORDER BY duration_min NULLS LAST LIMIT 1`, [bid]);
  if (!item) return null;
  const day = await slotsForDay(ctx, bid, { item_id: item.id, date: tomorrow });
  const hours = day.hours ? (Number(day.hours.close.slice(0, 2)) * 60 + Number(day.hours.close.slice(3)) - Number(day.hours.open.slice(0, 2)) * 60 - Number(day.hours.open.slice(3))) : 0;
  const staffN = Math.max(1, (await one<{ n: number }>(ctx, 'SELECT count(*)::int AS n FROM staff WHERE business_id = $1 AND active', [bid]))!.n);
  const booked = (await one<{ m: number }>(ctx, `SELECT coalesce(sum(l.duration_min), 0)::int AS m FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE b.business_id = $1 AND b.status IN ('confirmed','requested') AND l.start_at >= $2 AND l.start_at < $3`,
    [bid, zonedTime(tomorrow, '00:00', biz.timezone), zonedTime(addDays(tomorrow, 1), '00:00', biz.timezone)]))!.m;
  const free = hours ? 1 - booked / (hours * staffN) : 0;
  const due = (await revisitDue(ctx, bid)).filter((r: any) => r.phone).slice(0, 20);
  const lastMinute = await q(ctx, `SELECT id AS customer_id, name, phone FROM customers WHERE business_id = $1 AND 'last_minute_ok' = ANY(tags) AND whatsapp_consent = 'opted_in' AND merged_into IS NULL LIMIT 20`, [bid]);
  const people = [...new Map([...due, ...lastMinute].map((p: any) => [p.customer_id, p])).values()].slice(0, 20);
  const times = day.slots.filter((_, i) => i % 3 === 0).slice(0, 4).map((s) => timeLabel(s.time));
  return { date: tomorrow, free_ratio: Math.round(free * 100) / 100, times, people };
}

async function sendLastMinute(ctx: Ctx, bid: string, input: { date: string; times: string[]; customer_ids: string[]; offer?: { percent: number } | null }) {
  const b = await one(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
  let sent = 0;
  for (const cid of input.customer_ids) {
    const c = await one(ctx, 'SELECT id, name, phone FROM customers WHERE id = $1', [cid]);
    if (!c?.phone) continue;
    const conv = await conversationFor(ctx, bid, c.phone, null, c.name);
    let offerLine = '';
    if (input.offer?.percent) offerLine = (await createPersonalCode(ctx, bid, { customer_id: cid, purpose: 'off_peak', kind: 'percent', value: Math.min(input.offer.percent, 50), valid_days: 2, prefix: 'SLOT' })).text + '.';
    const slots = `${dateLabel(input.date, ctx.now)} ${input.times.join(', ')}`;
    await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'journey', type: 'last_minute_openings', marketing: true,
      render: { kind: 'buttons', body: `Last-minute openings ${slots}. ${offerLine}`.trim(), buttons: [BTN.book, BTN.stop] },
      template: { key: 'last_minute_openings', data: { business: b.name, slots, offer_line: offerLine || ' ', book_url: `${await siteBase(ctx, bid)}/book` } } });
    sent++;
  }
  return { sent };
}
registerApprovalExecutor('wa.empty_slots', (ctx, p: any) => sendLastMinute(ctx, p.business_id, p));

/** Evening check (18:00–20:00 local): many empty slots tomorrow → propose (one-tap approval) or send, capped at 20 people. */
export async function fillEmptySlots(ctx: Ctx) {
  const bizs = await q(ctx, `SELECT id, timezone FROM businesses WHERE status = 'active'`);
  let n = 0;
  for (const b of bizs) {
    const mode = (await flags(ctx, b.id))['journeys.empty_slot_fill'];
    if (mode === 'off') continue;
    const t = localTime(ctx.now, b.timezone);
    if (t < '18:00' || t >= '20:00') continue;
    const c = await emptySlotCandidates(ctx, b.id);
    if (!c || c.free_ratio < 0.5 || !c.people.length || !c.times.length) continue;
    if (!(await mark(ctx, b.id, `emptyslots:${c.date}`))) continue;
    const payload = { business_id: b.id, date: c.date, times: c.times, customer_ids: c.people.map((p: any) => p.customer_id), offer: null };
    if (mode === 'auto') await sendLastMinute(ctx, b.id, payload);
    else await requestApproval(ctx, { business_id: b.id, type: 'wa.empty_slots', summary: `Tomorrow is ${Math.round(c.free_ratio * 100)}% empty: send "last-minute openings" to ${c.people.length} customers due for a visit`, payload });
    n++;
  }
  return { salons: n };
}

/* ───────────── Growth suggestions (spec §19.7) ───────────── */

const weekKey = (d: Date) => { const day = localDate(d); return addDays(day, -((weekday(day) + 6) % 7)); };

/** Weekly: 1–3 concrete actions per salon with expected impact and cost; approve with one tap. */
export async function generateSuggestions(ctx: Ctx, bid: string) {
  const week = weekKey(ctx.now);
  const out = [];
  const unit = await priceOf(ctx, 'marketing', false);
  const due = await revisitDue(ctx, bid);
  if (due.length >= 5) {
    const est = Math.round(due.length * 0.12);
    out.push({ kind: 'revisit_due', summary: `${due.length} customers are due for their next visit: send revisit reminders.`, impact: `~${est} bookings`, cost_paise: due.length * unit,
      action: { type: 'campaign', segment: { key: 'due_for_revisit' }, name: `Revisit reminders (${week})`, template_key: 'campaign', data: { message: 'It is time for your next visit. Book your usual slot in one tap.' } } });
  }
  const slow = await one<{ s: number }>(ctx, `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (first_response_at - created_at))) AS s FROM wa.conversations WHERE business_id = $1 AND created_at > $2 AND first_response_at IS NOT NULL`, [bid, new Date(ctx.now.getTime() - 14 * 86400000)]);
  const f = await flags(ctx, bid);
  if ((slow?.s ?? 0) > 2 * 3600 && f['whatsapp.ai_booking_mode'] === 'off') {
    out.push({ kind: 'ai_propose', summary: 'Chats wait over 2 hours for a first reply: let the AI propose bookings for reception to confirm.', impact: 'faster replies, fewer lost leads', cost_paise: 0, action: { type: 'flag', key: 'whatsapp.ai_booking_mode', value: 'propose' } });
  }
  const tz = (await one(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [bid])).timezone;
  const slowDay = await one(ctx, `SELECT extract(dow FROM l.start_at AT TIME ZONE $3)::int AS dow, count(*)::int AS n FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE b.business_id = $1 AND b.status IN ('confirmed','completed','arrived') AND l.start_at > $2
    GROUP BY 1 ORDER BY 2 LIMIT 1`, [bid, new Date(ctx.now.getTime() - 28 * 86400000), tz]);
  if (slowDay && slowDay.n < 3) {
    const name = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][slowDay.dow];
    out.push({ kind: 'off_peak', summary: `${name} are your quietest day: try an off-peak offer (with the usual minimum bill).`, impact: 'more bookings on a slow day', cost_paise: 0, action: { type: 'note', message: `Create an off-peak offer for ${name}` } });
  }
  const saved = [];
  for (const s of out.slice(0, 3)) {
    const row = await one(ctx, `INSERT INTO wa.suggestions (business_id, kind, summary, impact, cost_paise, action, week, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (business_id, kind, week) DO NOTHING RETURNING *`,
      [bid, s.kind, s.summary, s.impact, s.cost_paise, JSON.stringify(s.action), week, ctx.now]);
    if (row) saved.push(row);
  }
  if (saved.length && f['journeys.growth_suggestions']) {
    for (const s of saved) {
      const ap = await requestApproval(ctx, { business_id: bid, type: 'wa.suggestion', summary: `${s.summary} Expected: ${s.impact}. Cost: ${rupee(s.cost_paise)}`, payload: { suggestion_id: s.id, business_id: bid } });
      await q(ctx, 'UPDATE wa.suggestions SET approval_id = $2 WHERE id = $1', [s.id, ap.id]);
    }
  }
  return saved;
}

export async function applySuggestion(ctx: Ctx, bid: string, id: string) {
  const s = await one(ctx, `SELECT * FROM wa.suggestions WHERE id = $1 AND business_id = $2`, [id, bid]);
  if (!s) throw notFound('Suggestion');
  if (s.status !== 'open') throw badRequest(`Suggestion is ${s.status}`);
  const a = s.action;
  let result: unknown = null;
  if (a.type === 'flag') result = await setFlag({ ...ctx, actor: SYSTEM } as Ctx, { type: 'business', key: bid }, a.key, a.value);
  else if (a.type === 'campaign') {
    const c = await createCampaign(ctx, bid, { name: a.name, segment: a.segment, template_key: a.template_key, data: a.data ?? {} });
    // the approval of the suggestion is the owner's approval of the send
    await q(ctx, `UPDATE campaigns SET status = 'approved' WHERE id = $1`, [c.id]);
    const { sendCampaign } = await import('../services/growth.ts');
    result = await sendCampaign(ctx, bid, c.id, { skipPerm: true });
  }
  await q(ctx, `UPDATE wa.suggestions SET status = 'done', decided_at = $2 WHERE id = $1`, [id, ctx.now]);
  await audit(ctx, { business_id: bid, action: 'wa.suggestion.apply', entity: 'suggestion', entity_id: id, after: a });
  return { applied: true, result };
}
registerApprovalExecutor('wa.suggestion', (ctx, p: any) => applySuggestion(ctx, p.business_id, p.suggestion_id), async (ctx, p: any) => { await q(ctx, `UPDATE wa.suggestions SET status = 'dismissed', decided_at = $2 WHERE id = $1`, [p.suggestion_id, ctx.now]); return null; });

export async function weeklySuggestions(ctx: Ctx) {
  const bizs = await q(ctx, `SELECT id, timezone FROM businesses WHERE status = 'active'`);
  let n = 0;
  for (const b of bizs) {
    if (!(await flags(ctx, b.id))['journeys.growth_suggestions']) continue;
    if (weekday(localDate(ctx.now, b.timezone)) !== 1 || localTime(ctx.now, b.timezone) < '09:00') continue; // Monday mornings
    n += (await generateSuggestions(ctx, b.id)).length;
  }
  return { created: n };
}

/* ───────────── Approvals by WhatsApp buttons (spec §19.8) ───────────── */

/** Pending approvals go to the approver's phone with Approve / Reject / View; the token is one-time, phone-bound and expires. */
export async function sendApprovalRequests(ctx: Ctx) {
  const rows = await q(ctx, `SELECT a.* FROM approvals a WHERE a.status = 'pending' AND a.business_id IS NOT NULL AND a.created_at > $1 AND NOT EXISTS (SELECT 1 FROM wa.approval_tokens t WHERE t.approval_id = a.id) LIMIT 100`, [new Date(ctx.now.getTime() - 3 * 86400000)]);
  let sent = 0;
  for (const a of rows) {
    if (!(await flags(ctx, a.business_id))['journeys.whatsapp_approvals']) continue;
    const b = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [a.business_id]);
    const phone = a.approver_level === 'agency' ? normalizePhone((await one<{ p: string }>(ctx, 'SELECT vs_agency_alert_phone($1) AS p', [a.business_id]))?.p ?? null) : normalizePhone(b.profile?.owner_phone);
    if (!phone) continue;
    const token = randomToken(9);
    await q(ctx, `INSERT INTO wa.approval_tokens (business_id, approval_id, phone, token_hash, expires_at, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [a.business_id, a.id, phone, sha256(token), new Date(ctx.now.getTime() + 48 * 3600_000), ctx.now]);
    const conv = await conversationFor(ctx, a.business_id, phone, null, a.approver_level === 'agency' ? 'VectorScale' : 'Owner');
    if (!conv.private) await q(ctx, `UPDATE wa.conversations SET private = true, labels = array_append(labels, 'approver') WHERE id = $1`, [conv.id]);
    await queueOutgoing(ctx, { business_id: a.business_id, conversation: conv, source: 'system', type: 'approval_request', ref: token, raw: false,
      render: { kind: 'buttons', body: `Approval needed: ${a.summary}. Expires in 48 hours.`, buttons: [BTN.approve, BTN.reject, BTN.view] },
      template: { key: 'approval_request', data: { business: b.name, summary: a.summary, hours: 48, approval_token: token } } });
    sent++;
  }
  return { sent };
}

/** The approver's tap: verified against the registered phone, one-time token, not expired; then decided as that approver. */
registerPreHandler(async (a) => {
  const id = a.buttonId ?? '';
  const m = id.match(/^act:(approve|reject|view):(.+)$/);
  let action = m?.[1], token = m?.[2];
  if (!m && a.event.message.kind === 'button' && /^(approve|reject|view)$/i.test(a.event.message.title) && a.event.reply_to) {
    action = a.event.message.title.toLowerCase();
    token = (await one(a.ctx, `SELECT payload->>'ref' AS ref FROM wa.messages WHERE number_id = $1 AND provider_message_id = $2`, [a.number.id, a.event.reply_to]))?.ref ?? undefined;
  }
  if (!action || !token) return false;
  const { ctx, conv } = a;
  const t = await one(ctx, `SELECT * FROM wa.approval_tokens WHERE token_hash = $1 FOR UPDATE`, [sha256(token)]);
  const reply = (body: string) => queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'system', type: 'service_reply', render: { kind: 'text', body } });
  if (!t || t.phone !== conv.phone) { await reply('This approval link is not valid for this number.'); return true; }
  if (t.used_at || new Date(t.expires_at) < ctx.now) { await reply('This approval has expired or was already answered. Open the app to see it.'); return true; }
  const ap = await one(ctx, 'SELECT * FROM approvals WHERE id = $1', [t.approval_id]);
  if (action === 'view') { await reply(`${ap.summary}\nStatus: ${ap.status}. Open the app for details: ${await siteBase(ctx, conv.business_id)}/app#approvals`); return true; }
  await q(ctx, 'UPDATE wa.approval_tokens SET used_at = $2 WHERE id = $1', [t.id, ctx.now]);
  const approver = { ...SYSTEM, name: ap.approver_level === 'agency' ? 'VectorScale (WhatsApp)' : 'owner (WhatsApp)' };
  try {
    await decideApproval({ ...ctx, actor: approver } as Ctx, ap.id, action === 'approve' ? 'approve' : 'reject', 'decided by WhatsApp button');
    await reply(action === 'approve' ? 'Approved ✅ Done.' : 'Rejected. Nothing was changed.');
  } catch (e) { if (!(e instanceof AppError)) throw e; await reply(e.message); }
  return true;
});

/* ───────────── Gift vouchers (spec §19.3) ───────────── */

export async function createGiftVoucher(ctx: Ctx, bid: string, input: { buyer_phone: string; buyer_name?: string | null; recipient_phone: string; recipient_name?: string | null; amount_paise: number; message?: string | null; paid?: boolean; promotional?: boolean }) {
  requirePerm(ctx, bid, 'campaigns.write');
  if (!(await flags(ctx, bid))['journeys.gift_vouchers']) throw badRequest('Gift vouchers are switched off for this salon');
  const buyer = normalizePhone(input.buyer_phone), recipient = normalizePhone(input.recipient_phone);
  if (!buyer || !recipient) throw badRequest('Enter valid mobile numbers');
  const g = await one(ctx, `INSERT INTO wa.gift_vouchers (business_id, buyer_phone, buyer_name, recipient_phone, recipient_name, amount_paise, message, paid, promotional, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [bid, buyer, input.buyer_name ?? null, recipient, input.recipient_name ?? null, input.amount_paise, input.message ?? null, !!input.paid, !!input.promotional, ctx.now]);
  if (input.paid || input.promotional) return sendGiftVoucher(ctx, bid, g.id);
  // ask the buyer to pay by UPI link (no gateway); staff confirm with mark-paid
  const biz = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [bid]);
  if (biz.profile?.upi_id) {
    const conv = await conversationFor(ctx, bid, buyer, null, input.buyer_name ?? null);
    const link = `upi://pay?pa=${encodeURIComponent(biz.profile.upi_id)}&pn=${encodeURIComponent(biz.name)}&am=${(input.amount_paise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Gift ${g.id.slice(0, 8)}`)}`;
    await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'system', type: 'service_reply', render: { kind: 'text', body: `To send your gift of ${rupee(input.amount_paise)}, pay by UPI: ${link}\nWe send it as soon as the payment is confirmed.` } });
  }
  return g;
}

export async function sendGiftVoucher(ctx: Ctx, bid: string, id: string) {
  const g = await one(ctx, 'SELECT * FROM wa.gift_vouchers WHERE id = $1 AND business_id = $2 FOR UPDATE', [id, bid]);
  if (!g) throw notFound('Gift voucher');
  if (g.status === 'sent') return g;
  const { createCustomer } = await import('../services/customers.ts');
  let cust = await one(ctx, `SELECT id FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY created_at LIMIT 1`, [bid, g.recipient_phone]);
  if (!cust) cust = await createCustomer(ctx, bid, { name: g.recipient_name || 'Gift recipient', phone: g.recipient_phone, source: 'referral', force: true } as any);
  // paid vouchers have no minimum (the buyer already paid); promotional ones do (spec §23)
  const code = await createPersonalCode(ctx, bid, { customer_id: cust!.id, purpose: 'gift', kind: 'flat', value: g.amount_paise, min_bill_paise: g.promotional ? undefined : 0, valid_days: 180, prefix: 'GIFT' });
  if (g.paid && !g.promotional) await q(ctx, 'UPDATE offers SET min_bill_paise = 0 WHERE id = $1', [code.offer.id]);
  const b = await one(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
  const conv = await conversationFor(ctx, bid, g.recipient_phone, null, g.recipient_name);
  const from = g.buyer_name ?? 'Someone special';
  const gift = rupee(g.amount_paise);
  await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'system', type: 'gift_voucher', render: { kind: 'buttons', body: `🎁 ${from} sent you a gift: ${gift} at ${b.name}! Code ${code.code}. ${g.message ?? ''}`.trim(), buttons: [BTN.book] },
    template: { key: 'gift_voucher', data: { business: b.name, from, gift, code: code.code, expires: dateLabel(addDays(localDate(ctx.now), 180), ctx.now), message: g.message || 'Enjoy!' } } });
  await q(ctx, `UPDATE wa.gift_vouchers SET status = 'sent', paid = paid OR promotional, offer_id = $2, sent_at = $3 WHERE id = $1`, [id, code.offer.id, ctx.now]);
  return { ...g, status: 'sent', code: code.code };
}

/* ───────────── "Your look" photos (spec §19.6) ───────────── */

export async function sendYourLook(ctx: Ctx, bid: string, input: { customer_id: string; media_url: string; consent: boolean }) {
  requirePerm(ctx, bid, 'customers.write');
  if (!input.consent) throw badRequest('Ask the customer first: photos are only taken and shared with consent');
  if (!(await flags(ctx, bid))['journeys.your_look_photos']) throw badRequest('"Your look" photos are switched off');
  const c = await one(ctx, 'SELECT id, name, phone FROM customers WHERE id = $1 AND business_id = $2', [input.customer_id, bid]);
  if (!c?.phone) throw badRequest('This customer has no phone');
  await q(ctx, `UPDATE customers SET tags = array_append(array_remove(tags, 'photo_consent'), 'photo_consent') WHERE id = $1`, [c.id]);
  const conv = await conversationFor(ctx, bid, c.phone, null, c.name);
  const b = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [bid]);
  const ig = b.profile?.instagram_url ? b.profile.instagram_url.replace(/^https?:\/\/(www\.)?instagram\.com\//, '@').replace(/\/$/, '') : b.name;
  // an image can only go free-form inside the window; otherwise a text template first, the image follows on reply
  if (windowOpen(conv, ctx.now)) return queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'staff', type: 'your_look', render: { kind: 'media', media_type: 'image', url: input.media_url, caption: `Your new look, ${c.name.split(' ')[0]}! Share it and tag us ${ig} ✨` } });
  return queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'staff', type: 'your_look', template: { key: 'your_look', data: { business: b.name, name: c.name, instagram: ig } } });
}

/* ───────────── Memberships as subscriptions: renewal with a UPI link (spec §19.10) ───────────── */

export async function membershipRenewals(ctx: Ctx) {
  const rows = await q(ctx, `SELECT e.id, e.business_id, e.expires_at, p.name, p.price_paise, c.id AS customer_id, c.name AS customer, c.phone FROM customer_entitlements e JOIN stored_value_products p ON p.id = e.product_id JOIN customers c ON c.id = e.customer_id
    WHERE p.type = 'membership' AND e.expires_at BETWEEN $1 AND $2 AND c.phone IS NOT NULL`, [ctx.now, new Date(ctx.now.getTime() + 3 * 86400000)]);
  let n = 0;
  for (const r of rows) {
    if (!(await mark(ctx, r.business_id, `renew_upi:${r.id}`))) continue;
    const b = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [r.business_id]);
    if (!b.profile?.upi_id) continue;
    const link = `upi://pay?pa=${encodeURIComponent(b.profile.upi_id)}&pn=${encodeURIComponent(b.name)}&am=${(r.price_paise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Renew ${r.name}`)}`;
    const conv = await conversationFor(ctx, r.business_id, r.phone, null, r.customer);
    await queueOutgoing(ctx, { business_id: r.business_id, conversation: conv, source: 'journey', type: 'membership_renewal',
      render: { kind: 'buttons', body: `Your ${r.name} ends on ${dateLabel(localDate(new Date(r.expires_at)), ctx.now)}. Renew for ${rupee(r.price_paise)} by UPI: ${link}`, buttons: [BTN.renew, BTN.card] },
      template: { key: 'membership_renewal', data: { business: b.name, product: r.name, expires: dateLabel(localDate(new Date(r.expires_at)), ctx.now) } } });
    n++;
  }
  return { reminded: n };
}

export const _hasPerm = hasPerm;
