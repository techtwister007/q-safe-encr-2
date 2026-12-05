import { one, q, requireAgencyPerm, SYSTEM, withTx, type Ctx } from '../context.ts';
import { badRequest } from '../errors.ts';
import { addDays, dayRange, friendlyTime, hmac, localDate, localTime, randomToken, rupees } from '../util.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { claimDueMessages, enqueueMessage } from './messaging.ts';
import { customerLinks, publicBase } from './urls.ts';
import { expireEntitlements, expirePoints } from './ledger.ts';
import { todayMetrics } from './metrics.ts';
import { generateMonthlyReport, prepareFestivalKits, revisitDue, sendCampaign } from './growth.ts';

/** Returns true the first time a key is seen for the business (idempotency for automations). */
export async function mark(ctx: Ctx, businessId: string, key: string): Promise<boolean> {
  const r = await q(ctx, 'INSERT INTO automation_marks (business_id, key, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING key', [businessId, key, ctx.now]);
  return r.length > 0;
}

type Counts = Record<string, number>;
const inc = (c: Counts, k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };

async function send(ctx: Ctx, c: Counts, job: string, input: Parameters<typeof enqueueMessage>[1]) {
  const r = await enqueueMessage(ctx, input);
  inc(c, r.queued ? job : `${job}.skipped_${r.reason}`);
  return r;
}

function balanceLine(e: { type: string; prepaid?: number; sessions?: { name: string; left: number }[] }) {
  if (e.type === 'prepaid') return `Balance ${rupees(e.prepaid ?? 0)}.`;
  if (e.type === 'package') return `${(e.sessions ?? []).map((s) => `${s.left} ${s.name}`).join(', ')} left.`;
  return '';
}

async function entBalance(ctx: Ctx, entId: string) {
  const rows = await q(ctx, `SELECT le.kind, le.item_id, i.name, sum(le.delta)::int AS bal, max(le.created_at) FILTER (WHERE le.delta < 0) AS last_use
    FROM ledger_entries le LEFT JOIN catalogue_items i ON i.id = le.item_id WHERE le.entitlement_id = $1 AND le.kind IN ('prepaid','session') GROUP BY 1,2,3`, [entId]);
  const prepaid = rows.filter((r: any) => r.kind === 'prepaid').reduce((a: number, r: any) => a + r.bal, 0);
  const sessions = rows.filter((r: any) => r.kind === 'session').map((r: any) => ({ name: r.name ?? 'sessions', left: r.bal }));
  const lastUse = rows.map((r: any) => r.last_use).filter(Boolean).sort().pop() ?? null;
  return { prepaid, sessions, sessionsLeft: sessions.reduce((a: number, s: any) => a + s.left, 0), lastUse: lastUse ? new Date(lastUse) : null };
}

/** All time-based automations for one business. Safe to run repeatedly (every few minutes). */
export async function runBusinessAutomations(ctx: Ctx, businessId: string): Promise<Counts> {
  const c: Counts = {};
  const b = await one(ctx, 'SELECT * FROM businesses WHERE id = $1', [businessId]);
  if (!b || b.status === 'paused') return { skipped_paused: 1 };
  const f = await flags(ctx, businessId);
  const zone = b.timezone;
  const now = ctx.now;
  const today = localDate(now, zone);
  const nowTime = localTime(now, zone);

  // 1. Appointment reminders
  const hours = Number(f['booking.reminder_hours']);
  const due = await q(ctx, `SELECT bk.*, (SELECT string_agg(i.name, ', ') FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id WHERE l.booking_id = bk.id) AS services
    FROM bookings bk WHERE bk.business_id = $1 AND bk.status = 'confirmed' AND bk.reminded_at IS NULL AND bk.start_at > $2 AND bk.start_at <= $3`,
    [businessId, now, new Date(now.getTime() + hours * 3600000)]);
  for (const bk of due) {
    await send(ctx, c, 'booking_reminder', { business_id: businessId, customer_id: bk.customer_id, phone: bk.customer_id ? null : bk.contact_phone, name: bk.contact_name,
      type: 'booking_reminder', data: { services: bk.services ?? 'your appointment', time: friendlyTime(localTime(new Date(bk.start_at), zone)), booking_id: bk.id }, dedupe_key: `reminder:${bk.id}:${bk.start_at.toISOString?.() ?? bk.start_at}` });
    await q(ctx, 'UPDATE bookings SET reminded_at = $2 WHERE id = $1', [bk.id, now]);
  }

  // 2. Revisit reminders
  if (f['retention.revisit_reminders']) {
    for (const r of await revisitDue(ctx, businessId)) {
      if (!(await mark(ctx, businessId, `revisit:${r.customer_id}:${r.order_id}`))) continue;
      await send(ctx, c, 'revisit_reminder', { business_id: businessId, customer_id: r.customer_id, type: 'revisit_reminder', data: { days: r.days, service: r.service }, links: await customerLinks(ctx, businessId, r.customer_id) });
    }
  }

  // 3. Birthday / anniversary wishes
  const md = today.slice(5);
  for (const [field, flag, type] of [['birthday', 'retention.birthday_wishes', 'birthday_wish'], ['anniversary', 'retention.anniversary_wishes', 'anniversary_wish']] as const) {
    if (!f[flag]) continue;
    const people = await q(ctx, `SELECT id FROM customers WHERE business_id = $1 AND merged_into IS NULL AND to_char(${field}, 'MM-DD') = $2`, [businessId, md]);
    for (const p of people) {
      if (!(await mark(ctx, businessId, `${field}:${p.id}:${today.slice(0, 4)}`))) continue;
      await send(ctx, c, type, { business_id: businessId, customer_id: p.id, type, data: { offer: f['retention.birthday_offer'] || '' }, links: await customerLinks(ctx, businessId, p.id) });
    }
  }

  // 4. Stored value: low balance, unused sessions, expiry warnings, expire
  const ents = await q(ctx, `SELECT * FROM customer_entitlements WHERE business_id = $1 AND status = 'active'`, [businessId]);
  const low = Number(f['entitlements.low_balance_paise']);
  const unusedDays = Number(f['entitlements.unused_session_days']);
  for (const e of ents) {
    const bal = await entBalance(ctx, e.id);
    const links = await customerLinks(ctx, businessId, e.customer_id);
    if (e.type === 'prepaid' && bal.lastUse && bal.prepaid > 0 && bal.prepaid < low && (await mark(ctx, businessId, `low:${e.id}`)))
      await send(ctx, c, 'entitlement_low_balance', { business_id: businessId, customer_id: e.customer_id, type: 'entitlement_low_balance', data: { balance: rupees(bal.prepaid), product: e.name }, links });
    if (e.type === 'package' && bal.sessionsLeft > 0) {
      const since = bal.lastUse ?? new Date(e.starts_at);
      const idle = Math.floor((now.getTime() - since.getTime()) / 86400000);
      if (idle >= unusedDays && (await mark(ctx, businessId, `unused:${e.id}:${Math.floor(idle / unusedDays)}`)))
        await send(ctx, c, 'entitlement_unused_sessions', { business_id: businessId, customer_id: e.customer_id, type: 'entitlement_unused_sessions', data: { sessions: balanceLine({ type: 'package', sessions: bal.sessions }).replace(/ left\.$/, ''), product: e.name }, links });
    }
    if (e.expires_at) {
      const left = Math.ceil((new Date(e.expires_at).getTime() - now.getTime()) / 86400000);
      const hasValue = e.type === 'membership' || bal.prepaid > 0 || bal.sessionsLeft > 0;
      for (const threshold of [15, 3]) {
        if (left > 0 && left <= threshold && hasValue && (await mark(ctx, businessId, `exp${threshold}:${e.id}`))) {
          const type = e.type === 'membership' ? 'membership_renewal' : 'entitlement_expiry';
          await send(ctx, c, type, { business_id: businessId, customer_id: e.customer_id, type, data: { product: e.name, expires: localDate(new Date(e.expires_at), zone), days: left, balance_line: balanceLine({ type: e.type, prepaid: bal.prepaid, sessions: bal.sessions }) }, links });
          break; // one warning per run
        }
      }
    }
  }
  inc(c, 'entitlements_expired', await expireEntitlements(ctx, businessId));
  inc(c, 'points_expired', await expirePoints(ctx, businessId));

  // 5. Stale leads → owner alert
  const staleHours = Number(f['leads.stale_hours']);
  const stale = await q(ctx, `SELECT * FROM leads WHERE business_id = $1 AND status = 'new' AND last_activity_at < $2`, [businessId, new Date(now.getTime() - staleHours * 3600000)]);
  for (const l of stale) {
    if (!(await mark(ctx, businessId, `lead_stale:${l.id}:${new Date(l.last_activity_at).getTime()}`))) continue;
    await send(ctx, c, 'lead_stale', { business_id: businessId, recipient: 'owner', type: 'owner_alert', data: { message: `Enquiry from ${l.name ?? l.phone ?? 'a customer'} (${l.source}) has had no reply for ${staleHours}+ hours.` }, links: { url: `${publicBase()}/app/inbox` } });
  }

  // 6. Owner daily summary: after the day is closed, or at the summary time
  if (f['owner.daily_summary']) {
    const closed = await one(ctx, 'SELECT * FROM closings WHERE business_id = $1 AND date = $2', [businessId, today]);
    if ((closed || nowTime >= String(f['owner.daily_summary_time'])) && (await mark(ctx, businessId, `daily:${today}`))) {
      const t = await todayMetrics(ctx, businessId, today);
      const tomorrow = dayRange(addDays(today, 1), zone);
      const tmr = (await one(ctx, `SELECT count(*)::int AS n FROM bookings WHERE business_id = $1 AND status IN ('confirmed','requested') AND start_at >= $2 AND start_at < $3`, [businessId, tomorrow.start, tomorrow.end])).n;
      const parts = [`Collected ${rupees(t.collected_paise)}.`];
      if (t.usual_weekday_sales_paise) parts.push(`${t.vs_usual_percent! >= 0 ? '+' : ''}${t.vs_usual_percent}% vs usual ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][t.weekday]}.`);
      if (closed && closed.difference_paise !== 0) parts.push(`Cash ${closed.difference_paise > 0 ? 'over' : 'short'} by ${rupees(Math.abs(closed.difference_paise))}.`);
      if (!closed) parts.push('Day not closed yet.');
      if (t.due_paise) parts.push(`Pending ${rupees(t.due_paise)}.`);
      if (t.open_complaints) parts.push(`${t.open_complaints} complaint(s) open.`);
      if (t.pending_approvals) parts.push(`${t.pending_approvals} approval(s) waiting.`);
      parts.push(`Tomorrow: ${tmr} booking(s).`);
      await send(ctx, c, 'owner_daily_summary', { business_id: businessId, recipient: 'owner', type: 'owner_daily_summary',
        data: { sales: rupees(t.sales), bills: t.bills, new_customers: t.new_customers, summary_line: parts.join(' '), date: today }, links: { dashboard_url: `${publicBase()}/app/owner` }, dedupe_key: `daily:${today}` });
    }
  }

  // 7. Monthly report draft for the previous month (from the 1st, 09:00)
  const month = today.slice(0, 7);
  const prevMonth = addDays(`${month}-01`, -1).slice(0, 7);
  if (nowTime >= '09:00' && new Date(b.created_at) < new Date(`${month}-01T00:00:00Z`) && (await mark(ctx, businessId, `report:${prevMonth}`))) {
    await generateMonthlyReport(ctx, businessId, prevMonth);
    inc(c, 'monthly_report');
  }

  // 8. Festival kits (draft campaigns for owner approval) and scheduled campaigns
  inc(c, 'festival_kits', (await prepareFestivalKits(ctx, businessId)).length);
  const scheduled = await q(ctx, `SELECT id FROM campaigns WHERE business_id = $1 AND status = 'approved' AND scheduled_at <= $2`, [businessId, now]);
  for (const s of scheduled) { await sendCampaign(ctx, businessId, s.id, { skipPerm: true }); inc(c, 'campaigns_sent'); }

  // 9. Push due messages to webhook subscribers (otherwise the WhatsApp system pulls them)
  const subscribed = await one(ctx, `SELECT 1 FROM webhook_endpoints WHERE agency_id = $1 AND active AND (business_id IS NULL OR business_id = $2)
    AND (events && ARRAY['*','message.*','message.due'])`, [b.agency_id, businessId]);
  if (subscribed) {
    const msgs = await claimDueMessages(ctx, { business_id: businessId, limit: 500 });
    for (const m of msgs) await emit(ctx, businessId, 'message.due', m.id, m as any);
    inc(c, 'messages_pushed', msgs.length);
  }
  return Object.fromEntries(Object.entries(c).filter(([, v]) => v > 0));
}

/** Runs automations for every active business, each in its own transaction (one failure does not stop the rest). */
export async function runAutomations(opts: { now?: Date; businessIds?: string[] } = {}) {
  const ids = opts.businessIds ?? (await withTx(SYSTEM, (ctx) => q(ctx, `SELECT id FROM businesses WHERE status = 'active' ORDER BY created_at`))).map((r: any) => r.id);
  const results: Record<string, Counts | { error: string }> = {};
  for (const id of ids) {
    try {
      results[id] = await withTx(SYSTEM, (ctx) => runBusinessAutomations(ctx, id), { now: opts.now });
    } catch (e: any) {
      results[id] = { error: e.message };
    }
  }
  return results;
}

// ───────── Webhook delivery ─────────
export type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;
const MAX_ATTEMPTS = 8;

export function signWebhook(body: string, secret: string, timestamp: number) {
  return `t=${timestamp},v1=${hmac(`${timestamp}.${body}`, secret)}`;
}

/** Sends due webhook deliveries with HMAC signatures; retries with exponential backoff. Network calls happen outside transactions. */
export async function deliverWebhooks(opts: { now?: Date; fetcher?: Fetcher; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const fetcher: Fetcher = opts.fetcher ?? (async (url, init) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    try { const r = await fetch(url, { ...init, signal: ctl.signal }); return { ok: r.ok, status: r.status }; } finally { clearTimeout(t); }
  });
  const batch = await withTx(SYSTEM, (ctx) => q(ctx, `SELECT d.*, e.url, e.secret FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id
    WHERE d.status = 'pending' AND d.next_attempt_at <= $1 AND e.active ORDER BY d.id LIMIT $2`, [now, opts.limit ?? 200]), { now });
  const out = { delivered: 0, retrying: 0, failed: 0 };
  for (const d of batch) {
    const body = JSON.stringify(d.payload);
    const ts = Math.floor(now.getTime() / 1000);
    let ok = false, error = '';
    try {
      const r = await fetcher(d.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vs-event': d.event_type, 'x-vs-delivery': d.id, 'x-vs-signature': signWebhook(body, d.secret, ts) }, body });
      ok = r.ok;
      if (!ok) error = `HTTP ${r.status}`;
    } catch (e: any) { error = e.message ?? String(e); }
    await withTx(SYSTEM, async (ctx) => {
      if (ok) { await q(ctx, `UPDATE webhook_deliveries SET status = 'delivered', attempts = attempts + 1, last_error = NULL WHERE id = $1`, [d.id]); out.delivered++; return; }
      const attempts = d.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await q(ctx, `UPDATE webhook_deliveries SET status = 'failed', attempts = $2, last_error = $3 WHERE id = $1`, [d.id, attempts, error]);
        // messages pushed by webhook that could not be delivered go back to the pull queue
        if (d.event_type === 'message.due') await q(ctx, `UPDATE message_requests SET status = 'pending' WHERE id = $1 AND status = 'dispatched'`, [d.payload.entity_id]);
        out.failed++;
      } else {
        const next = new Date(now.getTime() + Math.pow(2, attempts) * 60000);
        await q(ctx, `UPDATE webhook_deliveries SET attempts = $2, last_error = $3, next_attempt_at = $4 WHERE id = $1`, [d.id, attempts, error, next]);
        out.retrying++;
      }
    }, { now });
  }
  return out;
}

export async function createWebhookEndpoint(ctx: Ctx, input: { agency_id: string; business_id?: string | null; url: string; events?: string[] }) {
  requireAgencyPerm(ctx, input.agency_id, 'keys.write');
  if (!/^https?:\/\//.test(input.url)) throw badRequest('url must be http(s)');
  const secret = `whsec_${randomToken(24)}`;
  return one(ctx, `INSERT INTO webhook_endpoints (agency_id, business_id, url, secret, events) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [input.agency_id, input.business_id ?? null, input.url, secret, input.events?.length ? input.events : ['*']]);
}

export async function listWebhookEndpoints(ctx: Ctx, agencyId: string) {
  return q(ctx, `SELECT e.id, e.business_id, e.url, e.events, e.active, e.created_at,
      (SELECT count(*)::int FROM webhook_deliveries d WHERE d.endpoint_id = e.id AND d.status = 'pending') AS pending,
      (SELECT count(*)::int FROM webhook_deliveries d WHERE d.endpoint_id = e.id AND d.status = 'failed') AS failed
    FROM webhook_endpoints e WHERE e.agency_id = $1 ORDER BY e.created_at`, [agencyId]);
}

export async function setWebhookActive(ctx: Ctx, agencyId: string, id: string, active: boolean) {
  requireAgencyPerm(ctx, agencyId, 'keys.write');
  return one(ctx, 'UPDATE webhook_endpoints SET active = $3 WHERE id = $1 AND agency_id = $2 RETURNING id, active', [id, agencyId, active]);
}

/** Retry failed deliveries (agency action from the Control Centre). */
export async function retryWebhookDeliveries(ctx: Ctx, agencyId: string) {
  requireAgencyPerm(ctx, agencyId, 'keys.write');
  const r = await q(ctx, `UPDATE webhook_deliveries SET status = 'pending', attempts = 0, next_attempt_at = $2 WHERE agency_id = $1 AND status = 'failed' RETURNING id`, [agencyId, ctx.now]);
  return { retried: r.length };
}
