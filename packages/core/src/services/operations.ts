import { actorLabel, hasPerm, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { addDays, dayRange, localDate, normalizePhone, rupees, verifyToken } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { enqueueMessage } from './messaging.ts';
import { createCustomer } from './customers.ts';

// ───────── Daily closing ─────────
export async function expectedForDay(ctx: Ctx, businessId: string, date: string) {
  const b = await one(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [businessId]);
  const { start, end } = dayRange(date, b.timezone);
  const rows = await q(ctx, `SELECT mode, kind, coalesce(sum(amount_paise),0)::int AS amount FROM payments
    WHERE business_id = $1 AND created_at >= $2 AND created_at < $3 AND NOT voided GROUP BY 1,2`, [businessId, start, end]);
  const by: Record<string, number> = { cash: 0, upi: 0, card: 0, other: 0 };
  let prepaidUsed = 0, refunds = 0, advances = 0;
  for (const r of rows) {
    if (r.mode === 'prepaid') { prepaidUsed += r.amount; continue; }
    if (r.mode === 'advance') continue;
    const sign = r.kind === 'refund' ? -1 : 1;
    by[r.mode] = (by[r.mode] ?? 0) + sign * r.amount;
    if (r.kind === 'refund') refunds += r.amount;
    if (r.kind === 'advance') advances += r.amount;
  }
  const bills = await one(ctx, `SELECT count(*)::int AS n, coalesce(sum(total_paise),0)::int AS total, coalesce(sum(manual_discount_paise),0)::int AS discounts, coalesce(sum(due_paise),0)::int AS due
    FROM orders WHERE business_id = $1 AND created_at >= $2 AND created_at < $3 AND status = 'completed'`, [businessId, start, end]);
  return { date, by_mode: by, prepaid_used_paise: prepaidUsed, refunds_paise: refunds, advances_paise: advances, bills: bills.n, bills_total_paise: bills.total, discounts_paise: bills.discounts, pending_paise: bills.due };
}

export async function getClosing(ctx: Ctx, businessId: string, date: string) {
  requirePerm(ctx, businessId, 'closing.write');
  const existing = await one(ctx, 'SELECT * FROM closings WHERE business_id = $1 AND date = $2', [businessId, date]);
  return { expected: await expectedForDay(ctx, businessId, date), closing: existing };
}

export async function submitClosing(ctx: Ctx, businessId: string, input: { date?: string; counted_cash_paise: number; denominations?: Record<string, number> | null; note?: string | null }) {
  requirePerm(ctx, businessId, 'closing.write');
  const b = await one(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [businessId]);
  const date = input.date ?? localDate(ctx.now, b.timezone);
  if (!Number.isInteger(input.counted_cash_paise) || input.counted_cash_paise < 0) throw badRequest('Enter the cash counted');
  const existing = await one(ctx, 'SELECT * FROM closings WHERE business_id = $1 AND date = $2', [businessId, date]);
  if (existing && existing.status === 'closed') throw conflict('This day is already closed. Ask the owner to reopen it.');
  const expected = await expectedForDay(ctx, businessId, date);
  const diff = input.counted_cash_paise - expected.by_mode.cash;
  if (diff !== 0 && !input.note?.trim()) throw badRequest('Add a note explaining the cash difference');
  const row = existing
    ? await one(ctx, `UPDATE closings SET expected=$3, counted_cash_paise=$4, difference_paise=$5, denominations=$6, note=$7, status='closed', submitted_by=$8, submitted_at=$9 WHERE business_id=$1 AND date=$2 RETURNING *`,
      [businessId, date, JSON.stringify(expected), input.counted_cash_paise, diff, JSON.stringify(input.denominations ?? null), input.note ?? null, JSON.stringify({ name: actorLabel(ctx.actor) }), ctx.now])
    : await one(ctx, `INSERT INTO closings (business_id, date, expected, counted_cash_paise, difference_paise, denominations, note, submitted_by, submitted_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [businessId, date, JSON.stringify(expected), input.counted_cash_paise, diff, JSON.stringify(input.denominations ?? null), input.note ?? null, JSON.stringify({ name: actorLabel(ctx.actor) }), ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'closing.submit', entity: 'closing', entity_id: row.id, after: { date, counted: input.counted_cash_paise, difference: diff, note: input.note } });
  await emit(ctx, businessId, 'closing.submitted', row.id, { date, difference_paise: diff });
  return row;
}

export async function reopenClosing(ctx: Ctx, businessId: string, date: string, reason: string) {
  requirePerm(ctx, businessId, 'closing.reopen');
  const row = await one(ctx, `UPDATE closings SET status = 'reopened' WHERE business_id = $1 AND date = $2 RETURNING *`, [businessId, date]);
  if (!row) throw notFound('Closing');
  await audit(ctx, { business_id: businessId, action: 'closing.reopen', entity: 'closing', entity_id: row.id, reason });
  return row;
}

// ───────── Leads ─────────
const LEAD_SOURCES = ['website', 'tap', 'qr', 'whatsapp', 'instagram', 'google', 'phone', 'walk_in', 'referral', 'campaign', 'manual'];

export async function createLead(ctx: Ctx, businessId: string, input: { name?: string | null; phone?: string | null; source?: string; interested_item_id?: string | null; estimated_value_paise?: number | null; notes?: string | null; customer_id?: string | null }) {
  requirePerm(ctx, businessId, 'leads.write');
  const phone = input.phone ? normalizePhone(input.phone) : null;
  if (input.phone && !phone) throw badRequest('Invalid mobile number');
  if (!phone && !input.customer_id && !input.name) throw badRequest('Enter a name or number');
  let customerId = input.customer_id ?? null;
  if (!customerId && phone) customerId = (await one(ctx, 'SELECT id FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY created_at LIMIT 1', [businessId, phone]))?.id ?? null;
  // an open lead for the same number is updated rather than duplicated
  const open = phone ? await one(ctx, `SELECT id FROM leads WHERE business_id = $1 AND phone = $2 AND status IN ('new','contacted')`, [businessId, phone]) : null;
  const source = LEAD_SOURCES.includes(input.source ?? '') ? input.source! : 'manual';
  const row = open
    ? await one(ctx, `UPDATE leads SET notes = coalesce($2, notes), interested_item_id = coalesce($3, interested_item_id), last_activity_at = $4 WHERE id = $1 RETURNING *`, [open.id, input.notes ?? null, input.interested_item_id ?? null, ctx.now])
    : await one(ctx, `INSERT INTO leads (business_id, customer_id, name, phone, source, interested_item_id, estimated_value_paise, notes, last_activity_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING *`,
      [businessId, customerId, input.name ?? null, phone, source, input.interested_item_id ?? null, input.estimated_value_paise ?? null, input.notes ?? null, ctx.now]);
  if (!open) await emit(ctx, businessId, 'lead.created', row.id, { source });
  return row;
}

export async function updateLead(ctx: Ctx, businessId: string, id: string, patch: { status?: 'new' | 'contacted' | 'qualified' | 'booked' | 'visited' | 'lost'; notes?: string | null; lost_reason?: string | null; interested_item_id?: string | null; assignee_user_id?: string | null; next_followup_at?: string | null; estimated_value_paise?: number | null; event_date?: string | null }) {
  requirePerm(ctx, businessId, 'leads.write');
  const before = await one(ctx, 'SELECT * FROM leads WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!before) throw notFound('Lead');
  if (patch.status === 'lost' && !patch.lost_reason?.trim()) throw badRequest('Choose why the lead was lost');
  const row = await one(ctx, `UPDATE leads SET status = coalesce($3, status), notes = coalesce($4, notes), lost_reason = coalesce($5, lost_reason), interested_item_id = coalesce($6, interested_item_id), last_activity_at = $7,
      assignee_user_id = CASE WHEN $8::boolean THEN $9::uuid ELSE assignee_user_id END, next_followup_at = CASE WHEN $10::boolean THEN $11::timestamptz ELSE next_followup_at END,
      estimated_value_paise = coalesce($12, estimated_value_paise), event_date = coalesce($13::date, event_date) WHERE id = $1 AND business_id = $2 RETURNING *`,
    [id, businessId, patch.status ?? null, patch.notes ?? null, patch.lost_reason ?? null, patch.interested_item_id ?? null, ctx.now,
      patch.assignee_user_id !== undefined, patch.assignee_user_id ?? null, patch.next_followup_at !== undefined, patch.next_followup_at ?? null, patch.estimated_value_paise ?? null, patch.event_date ?? null]);
  await audit(ctx, { business_id: businessId, action: 'lead.update', entity: 'lead', entity_id: id, before: { status: before.status }, after: { status: row.status } });
  if (patch.status && patch.status !== before.status) { await emit(ctx, businessId, `lead.${patch.status}`, id, {}); await emit(ctx, businessId, 'lead.stage_changed', id, { stage: patch.status, from: before.status }); }
  return row;
}

export async function listLeads(ctx: Ctx, businessId: string, f: { status?: string } = {}) {
  requirePerm(ctx, businessId, 'leads.read');
  return q(ctx, `SELECT l.*, i.name AS interested_item FROM leads l LEFT JOIN catalogue_items i ON i.id = l.interested_item_id WHERE l.business_id = $1 ${f.status ? 'AND l.status = $2' : ''} ORDER BY l.last_activity_at DESC LIMIT 300`,
    f.status ? [businessId, f.status] : [businessId]);
}

/** Leads become 'booked' automatically when that number gets a booking or bill. */
export async function markLeadsBooked(ctx: Ctx, businessId: string, customerId: string, opts: { visited?: { revenue_paise: number } } = {}) {
  const c = await one(ctx, 'SELECT phone FROM customers WHERE id = $1', [customerId]);
  // a bill makes an open lead 'visited' (won) with its revenue; a booking makes it 'booked'
  const to = opts.visited ? 'visited' : 'booked';
  const from = opts.visited ? ['new', 'contacted', 'qualified', 'booked'] : ['new', 'contacted', 'qualified'];
  const rows = await q(ctx, `UPDATE leads SET status = $5, customer_id = $2, last_activity_at = $4, next_followup_at = NULL,
      visited_at = CASE WHEN $5 = 'visited' THEN $4 ELSE visited_at END, revenue_paise = revenue_paise + $7
    WHERE business_id = $1 AND status = ANY($6) AND (customer_id = $2 OR phone = $3) RETURNING id`,
    [businessId, customerId, c?.phone ?? '', ctx.now, to, from, opts.visited?.revenue_paise ?? 0]);
  for (const r of rows) { await emit(ctx, businessId, `lead.${to}`, r.id, { customer_id: customerId }); await emit(ctx, businessId, 'lead.stage_changed', r.id, { stage: to }); }
  return rows.length;
}

// ───────── Feedback & complaints ─────────
/** Public: customer submits private feedback from the post-visit link. */
export async function submitFeedback(ctx: Ctx, token: string, input: { rating: number; comment?: string | null }) {
  const t = verifyToken<{ b: string; o: string; c: string | null }>(token);
  if (!t) throw badRequest('This feedback link has expired');
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw badRequest('Choose a rating from 1 to 5');
  const exists = await one(ctx, 'SELECT id FROM feedback WHERE order_id = $1', [t.o]);
  if (exists) throw conflict('Thanks, we already have your feedback for this visit');
  const fb = await one(ctx, 'INSERT INTO feedback (business_id, order_id, customer_id, rating, comment, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [t.b, t.o, t.c, input.rating, input.comment ?? null, ctx.now]);
  await emit(ctx, t.b, 'feedback.received', fb.id, { rating: input.rating, order_id: t.o });
  if (input.rating < Number((await flags(ctx, t.b))['reviews.google_min_rating'] ?? 4)) {
    const staff = await one(ctx, `SELECT staff_id FROM order_lines WHERE order_id = $1 AND staff_id IS NOT NULL ORDER BY sort LIMIT 1`, [t.o]);
    await openComplaint(ctx, t.b, { customer_id: t.c, order_id: t.o, feedback_id: fb.id, staff_id: staff?.staff_id ?? null, description: input.comment || `Rated ${input.rating}/5`, category: 'service' }, true);
  }
  return { thanks: true, rating: input.rating };
}

export async function openComplaint(ctx: Ctx, businessId: string, input: { customer_id?: string | null; order_id?: string | null; feedback_id?: string | null; staff_id?: string | null; description: string; category?: string | null }, isPublic = false) {
  if (!isPublic) requirePerm(ctx, businessId, 'feedback.write');
  if (!input.description?.trim()) throw badRequest('Describe the complaint');
  const row = await one(ctx, `INSERT INTO complaints (business_id, customer_id, order_id, feedback_id, staff_id, description, category, opened_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [businessId, input.customer_id ?? null, input.order_id ?? null, input.feedback_id ?? null, input.staff_id ?? null, input.description, input.category ?? null, ctx.now]);
  await emit(ctx, businessId, 'complaint.opened', row.id, { customer_id: input.customer_id ?? null });
  const c = input.customer_id ? await one(ctx, 'SELECT name FROM customers WHERE id = $1', [input.customer_id]) : null;
  const message = `Complaint from ${c?.name ?? 'a customer'}: "${input.description}"`;
  await enqueueMessage(ctx, { business_id: businessId, recipient: 'owner', type: 'owner_alert', dedupe_key: `complaint:${row.id}`, data: { message } });
  // low ratings and complaints also reach the VectorScale team, so the agency can follow up with the salon
  if ((await flags(ctx, businessId))['reviews.alert_agency_on_low_rating']) {
    const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [businessId]);
    await enqueueMessage(ctx, { business_id: businessId, recipient: 'agency', type: 'owner_alert', dedupe_key: `complaint_agency:${row.id}`, data: { message: `${b?.name ?? 'A client'}: ${message}` } });
  }
  return row;
}

export async function updateComplaint(ctx: Ctx, businessId: string, id: string, patch: { status?: 'open' | 'in_progress' | 'resolved'; assignee_user_id?: string | null; resolution_note?: string | null; category?: string | null; notify_customer?: boolean }) {
  requirePerm(ctx, businessId, 'feedback.write');
  const before = await one(ctx, 'SELECT * FROM complaints WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!before) throw notFound('Complaint');
  if (patch.status === 'resolved' && !(patch.resolution_note ?? before.resolution_note)?.trim()) throw badRequest('Add what was done to resolve it');
  const row = await one(ctx, `UPDATE complaints SET status = coalesce($3, status), assignee_user_id = coalesce($4, assignee_user_id), resolution_note = coalesce($5, resolution_note), category = coalesce($6, category),
    resolved_at = CASE WHEN $3 = 'resolved' THEN $7 ELSE resolved_at END WHERE id = $1 AND business_id = $2 RETURNING *`,
    [id, businessId, patch.status ?? null, patch.assignee_user_id ?? null, patch.resolution_note ?? null, patch.category ?? null, ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'complaint.update', entity: 'complaint', entity_id: id, before: { status: before.status }, after: { status: row.status, note: row.resolution_note } });
  if (patch.status === 'resolved' && before.status !== 'resolved') {
    await emit(ctx, businessId, 'complaint.resolved', id, {});
    if (patch.notify_customer !== false && row.customer_id) {
      await enqueueMessage(ctx, { business_id: businessId, customer_id: row.customer_id, type: 'complaint_update', dedupe_key: `complaint_resolved:${id}`, data: { resolution: row.resolution_note } });
    }
  }
  return row;
}

export async function listComplaints(ctx: Ctx, businessId: string, f: { status?: string } = {}) {
  requirePerm(ctx, businessId, 'feedback.read');
  return q(ctx, `SELECT k.*, c.name AS customer_name, s.name AS staff_name, f.rating FROM complaints k LEFT JOIN customers c ON c.id = k.customer_id LEFT JOIN staff s ON s.id = k.staff_id
    LEFT JOIN feedback f ON f.id = k.feedback_id WHERE k.business_id = $1 ${f.status ? 'AND k.status = $2' : ''} ORDER BY k.opened_at DESC LIMIT 300`, f.status ? [businessId, f.status] : [businessId]);
}

export async function listFeedback(ctx: Ctx, businessId: string, limit = 100) {
  requirePerm(ctx, businessId, 'feedback.read');
  return q(ctx, `SELECT f.*, c.name AS customer_name FROM feedback f LEFT JOIN customers c ON c.id = f.customer_id WHERE f.business_id = $1 ORDER BY f.created_at DESC LIMIT $2`, [businessId, limit]);
}

// ───────── Reputation snapshots (entered by agency until GBP API) ─────────
export async function addReputationSnapshot(ctx: Ctx, businessId: string, input: { date: string; rating: number; review_count: number; source?: string }) {
  requirePerm(ctx, businessId, 'reputation.write');
  if (input.rating < 1 || input.rating > 5) throw badRequest('Rating must be between 1 and 5');
  const row = await one(ctx, 'INSERT INTO reputation_snapshots (business_id, date, rating, review_count, source) VALUES ($1,$2,$3,$4,$5) RETURNING *', [businessId, input.date, input.rating, input.review_count, input.source ?? 'manual']);
  await audit(ctx, { business_id: businessId, action: 'reputation.add', entity: 'reputation', entity_id: row.id, after: input });
  return row;
}

// ───────── Inbox: everything needing follow-up today ─────────
export async function inbox(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'bookings.read');
  const f = await flags(ctx, businessId);
  const b = await one(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [businessId]);
  const today = localDate(ctx.now, b.timezone);
  const tomorrow = dayRange(addDays(today, 1), b.timezone);
  const todayR = dayRange(today, b.timezone);
  const requests = await q(ctx, `SELECT bk.id, bk.requested_slot, bk.source, bk.created_at, coalesce(c.name, bk.contact_name) AS name,
      (SELECT string_agg(i.name, ', ') FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id WHERE l.booking_id = bk.id) AS services
    FROM bookings bk LEFT JOIN customers c ON c.id = bk.customer_id WHERE bk.business_id = $1 AND bk.status = 'requested' ORDER BY bk.created_at`, [businessId]);
  const leads = await q(ctx, `SELECT l.id, l.name, l.phone, l.source, l.created_at, l.last_activity_at, i.name AS interested, (l.last_activity_at < $2) AS stale FROM leads l LEFT JOIN catalogue_items i ON i.id = l.interested_item_id
    WHERE l.business_id = $1 AND l.status IN ('new','contacted') ORDER BY l.created_at`, [businessId, new Date(ctx.now.getTime() - (f['leads.stale_hours'] as number) * 3600000)]);
  const unconfirmed = await q(ctx, `SELECT bk.id, bk.start_at, coalesce(c.name, bk.contact_name) AS name FROM bookings bk LEFT JOIN customers c ON c.id = bk.customer_id
    WHERE bk.business_id = $1 AND bk.status = 'confirmed' AND bk.start_at >= $2 AND bk.start_at < $3 AND bk.reminded_at IS NULL ORDER BY bk.start_at`, [businessId, tomorrow.start, tomorrow.end]);
  const noShows = await q(ctx, `SELECT bk.id, bk.start_at, bk.customer_id, coalesce(c.name, bk.contact_name) AS name FROM bookings bk LEFT JOIN customers c ON c.id = bk.customer_id
    WHERE bk.business_id = $1 AND bk.status = 'no_show' AND bk.start_at >= $2 AND bk.start_at < $3`, [businessId, todayR.start, todayR.end]);
  const complaints = await q(ctx, `SELECT k.id, k.description, k.status, k.opened_at, c.name FROM complaints k LEFT JOIN customers c ON c.id = k.customer_id WHERE k.business_id = $1 AND k.status <> 'resolved' ORDER BY k.opened_at`, [businessId]);
  const pending = await q(ctx, `SELECT o.id, o.number, o.due_paise, o.created_at, c.name, o.customer_id FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.business_id = $1 AND o.status = 'completed' AND o.due_paise > 0 ORDER BY o.created_at`, [businessId]);
  const expiring = await q(ctx, `SELECT e.id, e.name, e.type, e.expires_at, c.name AS customer_name, c.id AS customer_id FROM customer_entitlements e JOIN customers c ON c.id = e.customer_id
    WHERE e.business_id = $1 AND e.status = 'active' AND e.expires_at > $2 AND e.expires_at <= $3 ORDER BY e.expires_at`, [businessId, ctx.now, new Date(ctx.now.getTime() + 7 * 86400000)]);
  const approvals = await q(ctx, `SELECT o.id, o.number, o.manual_discount_paise, o.manual_discount_reason, o.approval_status FROM orders o WHERE o.business_id = $1 AND o.approval_status IN ('pending','rejected') ORDER BY o.created_at DESC LIMIT 50`, [businessId]);
  const groups = { booking_requests: requests, leads, tomorrow_unconfirmed: unconfirmed, no_shows: noShows, complaints, pending_payments: pending, expiring_soon: expiring, bills_awaiting_owner: approvals };
  const count = requests.length + leads.length + unconfirmed.length + noShows.length + complaints.length + pending.length + expiring.length;
  return { count, ...groups };
}

