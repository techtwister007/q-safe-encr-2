import { actorLabel, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { addDays, friendlyDate, friendlyTime, localDate, localTime, normalizePhone, weekday, zonedTime } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { createCustomer } from './customers.ts';
import { enqueueMessage } from './messaging.ts';
import { customerLinks } from './urls.ts';
import { markLeadsBooked } from './operations.ts';

export interface BookingLineInput { item_id: string; variant_id?: string | null; staff_id?: string | null; start_at?: string | null; duration_min?: number | null; customer_id?: string | null; person_label?: string | null }
export interface BookingInput {
  customer_id?: string | null;
  contact?: { name: string; phone?: string | null } | null;
  lines: BookingLineInput[];
  start_at?: string | null;
  status?: 'confirmed' | 'requested';
  source?: string;
  event_date?: string | null;
  notes?: string | null;
  requested_slot?: { date: string; time_of_day?: 'morning' | 'afternoon' | 'evening' | null; time?: string | null } | null;
  advance?: { amount_paise: number; mode: 'cash' | 'upi' | 'card' | 'other'; reference?: string | null } | null;
}

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function businessHours(profile: any, dateStr: string): { open: string; close: string } | null {
  const h = profile?.hours?.[DAY_KEYS[weekday(dateStr)]];
  if (h === null || h === 'closed') return null;
  return { open: h?.open ?? '10:00', close: h?.close ?? '21:00' };
}

async function itemDuration(ctx: Ctx, l: BookingLineInput) {
  if (l.duration_min) return l.duration_min;
  if (l.variant_id) {
    const v = await one(ctx, 'SELECT v.duration_min, i.duration_min AS item_duration FROM item_variants v JOIN catalogue_items i ON i.id = v.item_id WHERE v.id = $1', [l.variant_id]);
    if (v) return v.duration_min ?? v.item_duration;
  }
  return (await one(ctx, 'SELECT duration_min FROM catalogue_items WHERE id = $1', [l.item_id]))?.duration_min ?? 30;
}

/** Same stylist already booked at an overlapping time → warning (allowed; receptionist decides). */
export async function clashes(ctx: Ctx, businessId: string, bookingId: string | null) {
  const rows = await q(ctx, `SELECT a.staff_id, s.name AS staff_name, a.start_at, b2.id AS other_booking_id, c.name AS other_customer
    FROM booking_lines a JOIN bookings b ON b.id = a.booking_id
    JOIN booking_lines o ON o.staff_id = a.staff_id AND o.booking_id <> a.booking_id
      AND o.start_at < a.start_at + make_interval(mins => a.duration_min) AND a.start_at < o.start_at + make_interval(mins => o.duration_min)
    JOIN bookings b2 ON b2.id = o.booking_id AND b2.status IN ('confirmed','arrived')
    LEFT JOIN customers c ON c.id = b2.customer_id LEFT JOIN staff s ON s.id = a.staff_id
    WHERE a.booking_id = $1 AND a.staff_id IS NOT NULL AND b.business_id = $2`, [bookingId, businessId]);
  return rows.map((r) => `${r.staff_name} already booked at ${localTime(new Date(r.start_at))}${r.other_customer ? ' with ' + r.other_customer : ''}`);
}

async function writeLines(ctx: Ctx, businessId: string, bookingId: string, lines: BookingLineInput[], startAt: Date | null, customerId: string | null) {
  await q(ctx, 'DELETE FROM booking_lines WHERE booking_id = $1', [bookingId]);
  // lines without their own start follow each other per person (same stylist) or run in parallel (different stylists)
  const cursor = new Map<string, number>();
  for (const l of lines) {
    const item = await one(ctx, 'SELECT id FROM catalogue_items WHERE id = $1 AND business_id = $2', [l.item_id, businessId]);
    if (!item) throw badRequest('Unknown service in booking');
    if (l.staff_id && !(await one(ctx, 'SELECT 1 FROM staff WHERE id = $1 AND business_id = $2', [l.staff_id, businessId]))) throw badRequest('Unknown stylist');
    const dur = await itemDuration(ctx, l);
    let start: Date | null = l.start_at ? new Date(l.start_at) : null;
    if (!start && startAt) {
      const key = l.person_label ?? l.customer_id ?? 'main';
      const t = cursor.get(key) ?? startAt.getTime();
      start = new Date(t);
      cursor.set(key, t + dur * 60000);
    }
    await q(ctx, `INSERT INTO booking_lines (business_id, booking_id, customer_id, person_label, item_id, variant_id, staff_id, start_at, duration_min) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [businessId, bookingId, l.customer_id ?? customerId, l.person_label ?? null, l.item_id, l.variant_id ?? null, l.staff_id ?? null, start, dur]);
  }
  const first = await one(ctx, 'SELECT min(start_at) AS s FROM booking_lines WHERE booking_id = $1', [bookingId]);
  await q(ctx, 'UPDATE bookings SET start_at = $2 WHERE id = $1', [bookingId, first?.s ?? startAt]);
}

async function describe(ctx: Ctx, bookingId: string) {
  const b = await one(ctx, 'SELECT b.*, biz.timezone FROM bookings b JOIN businesses biz ON biz.id = b.business_id WHERE b.id = $1', [bookingId]);
  const lines = await q(ctx, `SELECT l.*, i.name AS item_name, v.name AS variant_name, s.name AS staff_name FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id
    LEFT JOIN item_variants v ON v.id = l.variant_id LEFT JOIN staff s ON s.id = l.staff_id WHERE l.booking_id = $1 ORDER BY l.start_at NULLS LAST`, [bookingId]);
  const services = [...new Set(lines.map((l) => l.item_name))].join(', ');
  // customer-facing wording: "Sat 5 Dec at 10 am", never "2026-12-05 10:00"
  const when = b.start_at ? `${friendlyDate(localDate(new Date(b.start_at), b.timezone))} at ${friendlyTime(localTime(new Date(b.start_at), b.timezone))}`
    : b.requested_slot ? `${friendlyDate(b.requested_slot.date)} ${b.requested_slot.time ? friendlyTime(b.requested_slot.time) : b.requested_slot.time_of_day ?? ''}`.trim() : '';
  return { b, lines, services, when, time: b.start_at ? friendlyTime(localTime(new Date(b.start_at), b.timezone)) : '' };
}

export async function getBooking(ctx: Ctx, businessId: string, id: string) {
  requirePerm(ctx, businessId, 'bookings.read');
  const { b, lines } = await describe(ctx, id);
  if (!b || b.business_id !== businessId) throw notFound('Booking');
  const advance = await q(ctx, `SELECT id, mode, amount_paise, created_at, order_id FROM payments WHERE booking_id = $1 AND kind = 'advance' AND NOT voided`, [id]);
  const customer = b.customer_id ? await one(ctx, 'SELECT id, name, phone, no_show_count FROM customers WHERE id = $1', [b.customer_id]) : null;
  return { ...b, lines, advance_payments: advance, advance_paise: advance.filter((a) => !a.order_id).reduce((s, a) => s + a.amount_paise, 0), customer, warnings: await clashes(ctx, businessId, id) };
}

async function resolveCustomer(ctx: Ctx, businessId: string, input: BookingInput) {
  if (input.customer_id) {
    const c = await one(ctx, 'SELECT id FROM customers WHERE id = $1 AND business_id = $2', [input.customer_id, businessId]);
    if (!c) throw notFound('Customer');
    return c.id as string;
  }
  if (input.contact?.phone) {
    const phone = normalizePhone(input.contact.phone);
    if (!phone) throw badRequest('Invalid mobile number');
    const existing = await q(ctx, 'SELECT id, name FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY last_visit_at DESC NULLS LAST', [businessId, phone]);
    const match = existing.find((e) => e.name.toLowerCase() === input.contact!.name.trim().toLowerCase()) ?? (existing.length === 1 ? existing[0] : null);
    if (match) return match.id as string;
    const c = await createCustomer(ctx, businessId, { name: input.contact.name, phone, source: input.source ?? 'other', force: true });
    return c.id as string;
  }
  return null;
}

export async function createBooking(ctx: Ctx, businessId: string, input: BookingInput) {
  requirePerm(ctx, businessId, 'bookings.write');
  if (!input.lines?.length) throw badRequest('Add at least one service');
  const status = input.status ?? 'confirmed';
  if (status === 'confirmed' && !input.start_at && !input.lines.some((l) => l.start_at)) throw badRequest('Choose a time for the appointment');
  if (status === 'requested') {
    const f = await flags(ctx, businessId);
    if (!f['booking_requests.enabled']) throw badRequest('This business is not accepting booking requests');
  }
  const customerId = await resolveCustomer(ctx, businessId, input);
  if (!customerId && !input.contact?.name) throw badRequest('Choose a customer or enter a name');
  const b = await one(ctx, `INSERT INTO bookings (business_id, customer_id, status, source, event_date, requested_slot, contact_name, contact_phone, notes, created_by, confirmed_at, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [businessId, customerId, status, input.source ?? 'counter', input.event_date ?? null, input.requested_slot ? JSON.stringify(input.requested_slot) : null, input.contact?.name ?? null,
      normalizePhone(input.contact?.phone ?? null), input.notes ?? null, JSON.stringify({ type: ctx.actor.type, name: actorLabel(ctx.actor) }), status === 'confirmed' ? ctx.now : null, ctx.now]);
  await writeLines(ctx, businessId, b.id, input.lines, input.start_at ? new Date(input.start_at) : null, customerId);
  if (input.advance?.amount_paise) await addAdvance(ctx, businessId, b.id, input.advance);
  if (customerId) await markLeadsBooked(ctx, businessId, customerId);
  await audit(ctx, { business_id: businessId, action: 'booking.create', entity: 'booking', entity_id: b.id, after: { status, source: input.source ?? 'counter' } });
  await emit(ctx, businessId, status === 'requested' ? 'booking.requested' : 'booking.confirmed', b.id, { customer_id: customerId, source: input.source ?? 'counter' });
  if (status === 'confirmed') await sendBookingMessage(ctx, businessId, b.id, 'booking_confirmation');
  return getBooking(ctx, businessId, b.id);
}

async function sendBookingMessage(ctx: Ctx, businessId: string, bookingId: string, type: string, extra: Record<string, unknown> = {}) {
  const d = await describe(ctx, bookingId);
  if (!d.b.customer_id && !d.b.contact_phone) return;
  const links = await customerLinks(ctx, businessId, d.b.customer_id);
  await enqueueMessage(ctx, { business_id: businessId, customer_id: d.b.customer_id, phone: d.b.customer_id ? null : d.b.contact_phone, name: d.b.contact_name, type,
    dedupe_key: `${type}:${bookingId}:${d.b.start_at ? new Date(d.b.start_at).getTime() : 'x'}`, data: { booking_id: bookingId, services: d.services, when: d.when, time: d.time, ...extra }, links: { book_url: links.book_url } });
}

/** Confirm a request (optionally at a different time / stylist). */
export async function confirmBooking(ctx: Ctx, businessId: string, id: string, input: { start_at: string; staff_id?: string | null }) {
  requirePerm(ctx, businessId, 'bookings.write');
  const bk = await one(ctx, 'SELECT * FROM bookings WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!bk) throw notFound('Booking');
  if (!['requested', 'confirmed'].includes(bk.status)) throw badRequest(`Booking is ${bk.status}`);
  const lines = await q(ctx, 'SELECT item_id, variant_id, staff_id, customer_id, person_label, duration_min FROM booking_lines WHERE booking_id = $1 ORDER BY start_at NULLS LAST', [id]);
  await writeLines(ctx, businessId, id, lines.map((l) => ({ ...l, staff_id: input.staff_id ?? l.staff_id, start_at: null })), new Date(input.start_at), bk.customer_id);
  await q(ctx, `UPDATE bookings SET status = 'confirmed', confirmed_at = $2, reminded_at = NULL WHERE id = $1`, [id, ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'booking.confirm', entity: 'booking', entity_id: id, before: { status: bk.status, start_at: bk.start_at }, after: { start_at: input.start_at } });
  await emit(ctx, businessId, 'booking.confirmed', id, { customer_id: bk.customer_id });
  await sendBookingMessage(ctx, businessId, id, 'booking_confirmation');
  return getBooking(ctx, businessId, id);
}

/** Propose another time to the customer (stays 'requested' until they agree and reception confirms). */
export async function proposeTime(ctx: Ctx, businessId: string, id: string, startAt: string) {
  requirePerm(ctx, businessId, 'bookings.write');
  const bk = await one(ctx, 'SELECT * FROM bookings WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!bk) throw notFound('Booking');
  const b = await one(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [businessId]);
  const when = `${localDate(new Date(startAt), b.timezone)} ${localTime(new Date(startAt), b.timezone)}`;
  await q(ctx, `UPDATE bookings SET requested_slot = coalesce(requested_slot, '{}'::jsonb) || jsonb_build_object('proposed', $2::text) WHERE id = $1`, [id, startAt]);
  await sendBookingMessage(ctx, businessId, id, 'booking_request_reply', { when });
  await audit(ctx, { business_id: businessId, action: 'booking.propose', entity: 'booking', entity_id: id, after: { start_at: startAt } });
  return getBooking(ctx, businessId, id);
}

export async function rescheduleBooking(ctx: Ctx, businessId: string, id: string, input: { start_at?: string; lines?: BookingLineInput[] }) {
  requirePerm(ctx, businessId, 'bookings.write');
  const bk = await one(ctx, 'SELECT * FROM bookings WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!bk) throw notFound('Booking');
  if (['completed', 'cancelled'].includes(bk.status)) throw badRequest(`Booking is ${bk.status}`);
  const lines = input.lines ?? (await q(ctx, 'SELECT item_id, variant_id, staff_id, customer_id, person_label, duration_min FROM booking_lines WHERE booking_id = $1 ORDER BY start_at NULLS LAST', [id]));
  await writeLines(ctx, businessId, id, lines.map((l: any) => ({ ...l, start_at: input.lines ? l.start_at : null })), input.start_at ? new Date(input.start_at) : bk.start_at, bk.customer_id);
  await q(ctx, 'UPDATE bookings SET reminded_at = NULL WHERE id = $1', [id]);
  await audit(ctx, { business_id: businessId, action: 'booking.reschedule', entity: 'booking', entity_id: id, before: { start_at: bk.start_at }, after: input });
  if (bk.status === 'confirmed') await sendBookingMessage(ctx, businessId, id, 'booking_confirmation');
  return getBooking(ctx, businessId, id);
}

export async function setBookingStatus(ctx: Ctx, businessId: string, id: string, status: 'arrived' | 'no_show' | 'cancelled', reason?: string | null) {
  requirePerm(ctx, businessId, 'bookings.write');
  const bk = await one(ctx, 'SELECT * FROM bookings WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!bk) throw notFound('Booking');
  if (bk.status === 'completed') throw badRequest('Booking already completed');
  if (status === 'cancelled' && !reason?.trim()) throw badRequest('A reason is required to cancel');
  await q(ctx, `UPDATE bookings SET status = $2, arrived_at = CASE WHEN $2 = 'arrived' THEN $3 ELSE arrived_at END, cancelled_reason = CASE WHEN $2 = 'cancelled' THEN $4 ELSE cancelled_reason END WHERE id = $1`,
    [id, status, ctx.now, reason ?? null]);
  if (status === 'no_show' && bk.customer_id && bk.status !== 'no_show') await q(ctx, 'UPDATE customers SET no_show_count = no_show_count + 1 WHERE id = $1', [bk.customer_id]);
  if (bk.status === 'no_show' && status !== 'no_show' && bk.customer_id) await q(ctx, 'UPDATE customers SET no_show_count = greatest(no_show_count - 1, 0) WHERE id = $1', [bk.customer_id]);
  if (status === 'cancelled') {
    await q(ctx, `UPDATE message_requests SET status = 'cancelled' WHERE business_id = $2 AND status = 'pending' AND data->>'booking_id' = $1`, [id, businessId]);
    if (bk.status === 'confirmed') await sendBookingMessage(ctx, businessId, id, 'booking_cancelled');
  }
  await audit(ctx, { business_id: businessId, action: `booking.${status}`, entity: 'booking', entity_id: id, before: { status: bk.status }, after: { status }, reason });
  await emit(ctx, businessId, `booking.${status}`, id, { customer_id: bk.customer_id });
  return getBooking(ctx, businessId, id);
}

export async function addAdvance(ctx: Ctx, businessId: string, bookingId: string, a: { amount_paise: number; mode: 'cash' | 'upi' | 'card' | 'other'; reference?: string | null }) {
  requirePerm(ctx, businessId, 'bookings.write');
  const f = await flags(ctx, businessId);
  if (!f['advance_payments.enabled']) throw badRequest('Advance payments are switched off');
  if (!Number.isInteger(a.amount_paise) || a.amount_paise <= 0) throw badRequest('Advance must be a positive amount');
  const bk = await one(ctx, 'SELECT customer_id, status FROM bookings WHERE id = $1 AND business_id = $2', [bookingId, businessId]);
  if (!bk) throw notFound('Booking');
  if (['completed', 'cancelled'].includes(bk.status)) throw badRequest(`Booking is ${bk.status}`);
  const p = await one(ctx, `INSERT INTO payments (business_id, booking_id, customer_id, kind, mode, amount_paise, reference, created_by, created_at) VALUES ($1,$2,$3,'advance',$4,$5,$6,$7,$8) RETURNING *`,
    [businessId, bookingId, bk.customer_id, a.mode, a.amount_paise, a.reference ?? null, JSON.stringify({ name: actorLabel(ctx.actor) }), ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'booking.advance', entity: 'booking', entity_id: bookingId, after: { amount_paise: a.amount_paise, mode: a.mode } });
  await emit(ctx, businessId, 'payment.recorded', bookingId, { kind: 'advance', amount_paise: a.amount_paise });
  return p;
}

/** Bill draft for a completed appointment: services and stylists prefilled. */
export async function billDraftFromBooking(ctx: Ctx, businessId: string, id: string) {
  const bk = await getBooking(ctx, businessId, id);
  return { booking_id: id, customer_id: bk.customer_id, lines: bk.lines.map((l: any) => ({ item_id: l.item_id, variant_id: l.variant_id, staff_id: l.staff_id })), advance_paise: bk.advance_paise };
}

/** Calendar for a day: requests, appointments grouped by stylist. */
export async function calendar(ctx: Ctx, businessId: string, date: string) {
  requirePerm(ctx, businessId, 'bookings.read');
  const b = await one(ctx, 'SELECT timezone, profile FROM businesses WHERE id = $1', [businessId]);
  const start = zonedTime(date, '00:00', b.timezone);
  const end = zonedTime(addDays(date, 1), '00:00', b.timezone);
  const rows = await q(ctx, `SELECT bk.id, bk.status, bk.start_at, bk.event_date, bk.source, bk.customer_id, coalesce(c.name, bk.contact_name) AS customer_name, c.no_show_count,
      l.id AS line_id, l.staff_id, s.name AS staff_name, l.start_at AS line_start, l.duration_min, i.name AS item_name, v.name AS variant_name, l.person_label
    FROM bookings bk JOIN booking_lines l ON l.booking_id = bk.id JOIN catalogue_items i ON i.id = l.item_id LEFT JOIN item_variants v ON v.id = l.variant_id
    LEFT JOIN staff s ON s.id = l.staff_id LEFT JOIN customers c ON c.id = bk.customer_id
    WHERE bk.business_id = $1 AND bk.status <> 'requested' AND l.start_at >= $2 AND l.start_at < $3 ORDER BY l.start_at`, [businessId, start, end]);
  const requests = await q(ctx, `SELECT bk.id, bk.requested_slot, bk.source, bk.created_at, coalesce(c.name, bk.contact_name) AS customer_name, bk.contact_phone,
      (SELECT string_agg(i.name, ', ') FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id WHERE l.booking_id = bk.id) AS services
    FROM bookings bk LEFT JOIN customers c ON c.id = bk.customer_id WHERE bk.business_id = $1 AND bk.status = 'requested' ORDER BY bk.created_at`, [businessId]);
  const staff = await q(ctx, 'SELECT id, name FROM staff WHERE business_id = $1 AND active ORDER BY sort, name', [businessId]);
  return {
    date, hours: businessHours(b.profile, date), requests, staff,
    appointments: rows,
    by_staff: [...staff.map((s) => ({ staff_id: s.id, staff_name: s.name, items: rows.filter((r) => r.staff_id === s.id) })), { staff_id: null, staff_name: 'Any', items: rows.filter((r) => !r.staff_id) }],
  };
}

/** Free start times near a wanted time for the booked services (for "Other time" chips). */
export async function suggestTimes(ctx: Ctx, businessId: string, id: string, count = 3) {
  const bk = await getBooking(ctx, businessId, id);
  const biz = await one(ctx, 'SELECT timezone, profile FROM businesses WHERE id = $1', [businessId]);
  const dur = bk.lines.reduce((a: number, l: any) => a + l.duration_min, 0);
  const slot = bk.requested_slot ?? {};
  const date: string = slot.date ?? localDate(ctx.now, biz.timezone);
  const wantedTime = slot.time ?? (slot.time_of_day === 'morning' ? '10:00' : slot.time_of_day === 'afternoon' ? '13:00' : slot.time_of_day === 'evening' ? '17:00' : '11:00');
  const staffIds = [...new Set(bk.lines.map((l: any) => l.staff_id).filter(Boolean))] as string[];
  const out: { start_at: string; staff_id: string | null }[] = [];
  for (let dayOff = 0; dayOff < 7 && out.length < count; dayOff++) {
    const d = addDays(date, dayOff);
    const hours = businessHours(biz.profile, d);
    if (!hours) continue;
    const candidates = staffIds.length ? staffIds : (await q(ctx, 'SELECT id FROM staff WHERE business_id = $1 AND active', [businessId])).map((s) => s.id);
    const want = zonedTime(d, dayOff === 0 ? wantedTime : hours.open, biz.timezone).getTime();
    const open = zonedTime(d, hours.open, biz.timezone).getTime();
    const close = zonedTime(d, hours.close, biz.timezone).getTime();
    const slots: number[] = [];
    for (let t = open; t + dur * 60000 <= close; t += 30 * 60000) if (t > ctx.now.getTime()) slots.push(t);
    slots.sort((a, b) => Math.abs(a - want) - Math.abs(b - want));
    for (const t of slots) {
      if (out.length >= count) break;
      for (const sid of candidates.length ? candidates : [null]) {
        const busy = sid ? await one(ctx, `SELECT 1 FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE l.staff_id = $1 AND b.status IN ('confirmed','arrived') AND b.id <> $4
          AND l.start_at < $3 AND $2 < l.start_at + make_interval(mins => l.duration_min) LIMIT 1`, [sid, new Date(t), new Date(t + dur * 60000), id]) : null;
        if (!busy) { out.push({ start_at: new Date(t).toISOString(), staff_id: sid }); break; }
      }
    }
  }
  return out;
}

export async function listBookings(ctx: Ctx, businessId: string, f: { status?: string; from?: string; to?: string; customer_id?: string }) {
  requirePerm(ctx, businessId, 'bookings.read');
  const params: unknown[] = [businessId];
  const where = ['b.business_id = $1'];
  if (f.status) { params.push(f.status); where.push(`b.status = $${params.length}`); }
  if (f.from) { params.push(new Date(f.from)); where.push(`b.start_at >= $${params.length}`); }
  if (f.to) { params.push(new Date(f.to)); where.push(`b.start_at < $${params.length}`); }
  if (f.customer_id) { params.push(f.customer_id); where.push(`b.customer_id = $${params.length}`); }
  return q(ctx, `SELECT b.*, coalesce(c.name, b.contact_name) AS customer_name FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id WHERE ${where.join(' AND ')} ORDER BY b.start_at NULLS LAST LIMIT 500`, params);
}

/** Public/WhatsApp booking request: service(s), day, time of day, name, phone. */
export async function requestBooking(ctx: Ctx, businessId: string, input: { name: string; phone: string; items: { item_id: string; variant_id?: string | null }[]; date: string; time_of_day?: 'morning' | 'afternoon' | 'evening' | null; time?: string | null; staff_id?: string | null; persons?: { name: string; items: { item_id: string; variant_id?: string | null }[] }[]; notes?: string | null; source?: string; event_date?: string | null }) {
  if (!input.name?.trim()) throw badRequest('Please enter your name');
  if (!normalizePhone(input.phone)) throw badRequest('Please enter a valid mobile number');
  if (!input.items?.length) throw badRequest('Choose at least one service');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw badRequest('Choose a day');
  const lines: BookingLineInput[] = input.items.map((i) => ({ item_id: i.item_id, variant_id: i.variant_id ?? null, staff_id: input.staff_id ?? null, person_label: input.name }));
  for (const p of input.persons ?? []) for (const i of p.items) lines.push({ item_id: i.item_id, variant_id: i.variant_id ?? null, person_label: p.name });
  return createBooking(ctx, businessId, {
    contact: { name: input.name, phone: input.phone }, lines, status: 'requested', source: input.source ?? 'website', notes: input.notes ?? null, event_date: input.event_date ?? null,
    requested_slot: { date: input.date, time_of_day: input.time_of_day ?? null, time: input.time ?? null },
  });
}

