import { one, q, type Ctx } from '../context.ts';
import { AppError, badRequest, conflict, notFound } from '../errors.ts';
import { addDays, localDate, localTime, weekday, zonedTime } from '../util.ts';
import { audit } from './audit.ts';
import { flags } from './flags.ts';
import { businessHours, createBooking, rescheduleBooking, setBookingStatus } from './bookings.ts';
import { previewBill } from './billing.ts';
import { customerLinks } from './urls.ts';

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MIN = 60_000;

export interface ServiceSpec {
  item: { id: string; name: string; category_id: string | null; duration_min: number; price_paise: number; price_type: string; min_price_paise: number | null; photo_url: string | null };
  variant: { id: string; name: string; price_paise: number } | null;
  addons: { id: string; name: string; price_paise: number; duration_min: number }[];
  duration_min: number;
}

/** Duration and eligible staff for what the customer picked (service + variant + add-ons). */
export async function serviceSpec(ctx: Ctx, businessId: string, input: { item_id: string; variant_id?: string | null; addon_ids?: string[] }): Promise<ServiceSpec> {
  const item = await one(ctx, `SELECT id, name, category_id, duration_min, price_paise, price_type, min_price_paise, photo_url FROM catalogue_items WHERE id = $1 AND business_id = $2 AND active AND kind = 'service'`, [input.item_id, businessId]);
  if (!item) throw notFound('Service');
  let variant = null;
  if (input.variant_id) {
    variant = await one(ctx, 'SELECT id, name, price_paise, duration_min FROM item_variants WHERE id = $1 AND item_id = $2 AND active', [input.variant_id, item.id]);
    if (!variant) throw badRequest('Unknown option for this service');
  }
  const addons = input.addon_ids?.length ? await q(ctx, 'SELECT id, name, price_paise, duration_min FROM item_addons WHERE item_id = $1 AND active AND id = ANY($2)', [item.id, input.addon_ids]) : [];
  if (addons.length !== (input.addon_ids?.length ?? 0)) throw badRequest('Unknown add-on');
  const duration = (variant?.duration_min ?? item.duration_min) + addons.reduce((a: number, x: any) => a + (x.duration_min ?? 0), 0);
  return { item, variant, addons, duration_min: duration };
}

export interface CartLine { item_id: string; variant_id?: string | null; addon_ids?: string[] }
/** What the customer picked: several services (each with option and add-ons) or, for older callers, one service. */
export interface CartInput { items?: CartLine[]; item_id?: string; variant_id?: string | null; addon_ids?: string[] }
export interface CartSpec extends ServiceSpec { lines: ServiceSpec[]; item_ids: string[] }
export const MAX_CART_LINES = 6;

/** "item:variant:addon+addon,item2" (the cart format used in links) → lines. Ignores anything that is not an id. */
export function parseCart(text: string | null | undefined): CartLine[] {
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return String(text ?? '').split(',').map((part) => {
    const [item, variant, addons] = part.split(':');
    return id.test(item ?? '') ? { item_id: item, variant_id: id.test(variant ?? '') ? variant : null, addon_ids: (addons ?? '').split('+').filter((a) => id.test(a)) } : null;
  }).filter(Boolean).slice(0, MAX_CART_LINES) as CartLine[];
}
export const cartToString = (lines: CartLine[]) => lines.map((l) => [l.item_id, l.variant_id ?? '', (l.addon_ids ?? []).join('+')].join(':').replace(/:+$/, '')).join(',');
export const cartLinesOf = (input: CartInput): CartLine[] => (input.items?.length ? input.items : input.item_id ? [{ item_id: input.item_id, variant_id: input.variant_id, addon_ids: input.addon_ids }] : []);

/** Duration, price lines and stylist rules for the whole cart: one stylist does all services one after another. */
export async function cartSpec(ctx: Ctx, businessId: string, input: CartInput): Promise<CartSpec> {
  const lines = cartLinesOf(input);
  if (!lines.length) throw badRequest('Choose at least one service');
  if (lines.length > MAX_CART_LINES) throw badRequest(`Choose up to ${MAX_CART_LINES} services in one booking`);
  if (new Set(lines.map((l) => l.item_id)).size !== lines.length) throw badRequest('Each service can be added once');
  const specs: ServiceSpec[] = [];
  for (const l of lines) specs.push(await serviceSpec(ctx, businessId, l as any));
  return { ...specs[0], lines: specs, item_ids: specs.map((x) => x.item.id), duration_min: specs.reduce((a, x) => a + x.duration_min, 0) };
}

interface Env {
  tz: string; profile: any; nowMs: number; minNotice: number; maxDays: number; step: number; today: string;
  staff: { id: string | null }[];
  busy: { staff_id: string | null; start: number; end: number }[];
  holidays: Map<string, string>;
  specific: boolean;
}

async function loadEnv(ctx: Ctx, businessId: string, spec: CartSpec, from: string, toExclusive: string, opts: { staff_id?: string | null; exclude_booking_id?: string | null }): Promise<Env> {
  const b = await one(ctx, 'SELECT timezone, profile FROM businesses WHERE id = $1', [businessId]);
  if (!b) throw notFound('Business');
  const f = await flags(ctx, businessId);
  const all = await q(ctx, 'SELECT id, service_ids FROM staff WHERE business_id = $1 AND active ORDER BY sort, name', [businessId]);
  let eligible: { id: string | null }[] = all.filter((s) => !s.service_ids || spec.item_ids.every((id) => (s.service_ids as string[]).includes(id))).map((s) => ({ id: s.id as string }));
  if (opts.staff_id) {
    if (!eligible.some((s) => s.id === opts.staff_id)) throw badRequest(spec.item_ids.length > 1 ? 'This stylist does not do all of these services' : 'This stylist does not do this service');
    eligible = eligible.filter((s) => s.id === opts.staff_id);
  } else if (!all.length) eligible = [{ id: null }]; // a salon without staff records: one shared chair
  const busyRows = await q(ctx, `SELECT l.staff_id, l.start_at, l.duration_min FROM booking_lines l JOIN bookings b ON b.id = l.booking_id
    WHERE b.business_id = $1 AND b.status IN ('confirmed','arrived','requested') AND l.start_at IS NOT NULL AND b.id IS DISTINCT FROM $4::uuid
      AND l.start_at < $3 AND l.start_at + make_interval(mins => l.duration_min) > $2`,
    [businessId, zonedTime(addDays(from, -1), '00:00', b.timezone), zonedTime(addDays(toExclusive, 1), '00:00', b.timezone), opts.exclude_booking_id ?? null]);
  const holidays = new Map<string, string>();
  for (const h of b.profile?.holidays ?? []) { if (typeof h === 'string') holidays.set(h, 'Holiday'); else if (h?.date) holidays.set(h.date, h.name ?? 'Holiday'); }
  return {
    tz: b.timezone, profile: b.profile, nowMs: ctx.now.getTime(), minNotice: Number(f['booking.min_notice_minutes'] ?? 60), maxDays: Number(f['booking.max_days_ahead'] ?? 30),
    step: Math.max(5, Number(f['booking.slot_minutes'] ?? 30)), today: localDate(ctx.now, b.timezone), staff: eligible,
    specific: !!opts.staff_id,
    busy: busyRows.map((r) => ({ staff_id: r.staff_id, start: new Date(r.start_at).getTime(), end: new Date(r.start_at).getTime() + r.duration_min * MIN })), holidays,
  };
}

export type DayState = 'open' | 'full' | 'closed' | 'holiday' | 'past' | 'too_far';
export interface Slot { time: string; start_at: string; staff_ids: (string | null)[] }
export interface DayResult { date: string; state: DayState; label: string | null; hours: { open: string; close: string } | null; slots: Slot[] }

function computeDay(env: Env, date: string, durationMin: number): DayResult {
  const none = (state: DayState, label: string | null = null, hours: DayResult['hours'] = null): DayResult => ({ date, state, label, hours, slots: [] });
  if (date < env.today) return none('past');
  if (date > addDays(env.today, env.maxDays)) return none('too_far');
  const holiday = env.holidays.get(date);
  if (holiday) return none('holiday', holiday);
  const hours = businessHours(env.profile, date);
  if (!hours) return none('closed', 'Closed');
  const open = zonedTime(date, hours.open, env.tz).getTime(), close = zonedTime(date, hours.close, env.tz).getTime();
  const earliest = env.nowMs + env.minNotice * MIN;
  const slots: Slot[] = [];
  for (let t = open; t + durationMin * MIN <= close; t += env.step * MIN) {
    if (t < earliest) continue;
    const end = t + durationMin * MIN;
    const overlapping = env.busy.filter((x) => x.start < end && t < x.end);
    const free = env.staff.filter((s) => s.id === null ? !overlapping.length : !overlapping.some((x) => x.staff_id === s.id));
    // counter bookings without a stylist use up one of the free people when nobody specific was asked for
    const unassigned = overlapping.filter((x) => x.staff_id === null).length;
    const shared = env.staff.length === 1 && env.staff[0].id === null;
    const usable = shared ? (overlapping.length ? [] : free) : (env.specific || free.length > unassigned ? free : []);
    if (usable.length) slots.push({ time: localTime(new Date(t), env.tz), start_at: new Date(t).toISOString(), staff_ids: usable.map((s) => s.id) });
  }
  return { date, state: slots.length ? 'open' : 'full', label: slots.length ? null : 'Fully booked', hours, slots };
}

export interface SlotQuery extends CartInput { staff_id?: string | null }

/** Free start times for one day. Respects hours, holidays, service length, stylist (or any free one), clashes, notice, horizon and slot step. */
export async function slotsForDay(ctx: Ctx, businessId: string, input: SlotQuery & { date: string; exclude_booking_id?: string | null }): Promise<DayResult & { duration_min: number }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw badRequest('Choose a day');
  const spec = await cartSpec(ctx, businessId, input);
  const env = await loadEnv(ctx, businessId, spec, input.date, addDays(input.date, 1), { staff_id: input.staff_id, exclude_booking_id: input.exclude_booking_id });
  return { ...computeDay(env, input.date, spec.duration_min), duration_min: spec.duration_min };
}

/** Which days of a month can be booked (for the calendar dots). */
export async function availableDays(ctx: Ctx, businessId: string, input: SlotQuery & { month: string }) {
  if (!/^\d{4}-\d{2}$/.test(input.month)) throw badRequest('Use YYYY-MM');
  const spec = await cartSpec(ctx, businessId, input);
  const first = `${input.month}-01`;
  const next = addDays(first, 31).slice(0, 7) === input.month ? addDays(first, 32) : addDays(first, 31);
  const nextFirst = `${next.slice(0, 7)}-01`;
  const env = await loadEnv(ctx, businessId, spec, first, nextFirst, { staff_id: input.staff_id });
  const days: { date: string; state: DayState; label: string | null; slots: number }[] = [];
  for (let d = first; d < nextFirst; d = addDays(d, 1)) { const r = computeDay(env, d, spec.duration_min); days.push({ date: d, state: r.state, label: r.label, slots: r.slots.length }); }
  return { month: input.month, today: env.today, last_bookable: addDays(env.today, env.maxDays), duration_min: spec.duration_min, days };
}

async function lockStaffDay(ctx: Ctx, businessId: string, staffIds: (string | null)[], date: string) {
  for (const id of [...new Set(staffIds.map((s) => s ?? 'shared'))].sort()) {
    await q(ctx, 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`slot:${businessId}:${id}:${date}`]);
  }
}

/** Take the slot's locks, re-read the day and return the slot with the stylist who will do it. Throws if it was taken meanwhile. */
async function claimSlot(ctx: Ctx, businessId: string, spec: CartSpec, startAt: Date, opts: { staff_id?: string | null; exclude_booking_id?: string | null; prefer_staff_id?: string | null }) {
  const biz = await one(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [businessId]);
  const date = localDate(startAt, biz.timezone);
  const all = await q(ctx, 'SELECT id, service_ids FROM staff WHERE business_id = $1 AND active', [businessId]);
  const candidates = opts.staff_id ? [opts.staff_id] : all.filter((s) => !s.service_ids || spec.item_ids.every((id) => (s.service_ids as string[]).includes(id))).map((s) => s.id as string);
  await lockStaffDay(ctx, businessId, candidates.length ? candidates : [null], date);
  const env = await loadEnv(ctx, businessId, spec, date, addDays(date, 1), { staff_id: opts.staff_id, exclude_booking_id: opts.exclude_booking_id });
  const day = computeDay(env, date, spec.duration_min);
  const slot = day.slots.find((s) => new Date(s.start_at).getTime() === startAt.getTime());
  if (!slot) {
    if (day.state === 'holiday') throw badRequest(`The salon is closed on ${date} (${day.label})`);
    if (day.state === 'closed') throw badRequest('The salon is closed on that day');
    if (day.state === 'past' || day.state === 'too_far') throw badRequest('Please choose a day within the booking window');
    throw conflict('That time was just taken. Please choose another.', { code: 'slot_taken' });
  }
  // even distribution (spec §25): preferred stylist if free; else fewest booked minutes that day, then that week, then round-robin
  if (opts.prefer_staff_id && slot.staff_ids.includes(opts.prefer_staff_id)) return { staff_id: opts.prefer_staff_id, date };
  const dayMin = (id: string | null) => env.busy.filter((x) => x.staff_id === id && localDate(new Date(x.start), env.tz) === date).reduce((acc, x) => acc + (x.end - x.start) / MIN, 0);
  const ids = slot.staff_ids.filter((x): x is string => !!x);
  const week = ids.length > 1 ? new Map((await q(ctx, `SELECT l.staff_id, coalesce(sum(l.duration_min), 0)::int AS m, max(b.created_at) AS last FROM booking_lines l JOIN bookings b ON b.id = l.booking_id
      WHERE b.business_id = $1 AND l.staff_id = ANY($2) AND b.status IN ('confirmed','arrived','completed','requested') AND l.start_at >= $3 AND l.start_at < $4 GROUP BY 1`,
    [businessId, ids, zonedTime(addDays(date, -((weekday(date) + 6) % 7)), '00:00', biz.timezone), zonedTime(addDays(date, 7 - ((weekday(date) + 6) % 7)), '00:00', biz.timezone)])).map((r) => [r.staff_id as string, { m: Number(r.m), last: r.last ? new Date(r.last).getTime() : 0 }])) : new Map();
  const pick = [...slot.staff_ids].sort((a, b) => dayMin(a) - dayMin(b) || (week.get(a!)?.m ?? 0) - (week.get(b!)?.m ?? 0) || (week.get(a!)?.last ?? 0) - (week.get(b!)?.last ?? 0))[0];
  return { staff_id: pick ?? null, date };
}

/** Price quote for the booking summary: the existing pricing engine, with member price when the customer is a member. */
export async function quoteBooking(ctx: Ctx, businessId: string, customerId: string | null, input: CartInput & { offer_code?: string | null }) {
  const spec = await cartSpec(ctx, businessId, input);
  // "from" prices are quoted at the lowest price; the salon confirms the final price at the counter
  const lines = spec.lines.map((l) => {
    const fromPrice = l.item.price_type === 'from' && !l.variant ? (l.item.min_price_paise ?? l.item.price_paise) : null;
    return { item_id: l.item.id, variant_id: l.variant?.id ?? null, addon_ids: l.addons.map((a) => a.id), ...(fromPrice !== null ? { price_paise: fromPrice } : {}) };
  });
  const p = await previewBill(ctx, businessId, { customer_id: customerId, lines, offer_code: input.offer_code?.trim() || null } as any);
  const f = await flags(ctx, businessId);
  const gstOn = !!f['gst.enabled'], inclusive = f['gst.tax_inclusive'] !== false;
  return {
    lines: p.lines.map((l: any) => ({ name: l.name, kind: l.kind, gross_paise: l.gross_paise, net_paise: l.net_paise })),
    subtotal_paise: p.gross_paise, member_discount_paise: p.member_discount_paise, offer_discount_paise: p.offer_discount_paise,
    gst_paise: gstOn ? p.tax_paise : 0, gst_included: gstOn && inclusive, gst_enabled: gstOn,
    total_paise: p.total_paise, is_member: p.member_discount_paise > 0, offer_applied: p.offer_discount_paise > 0, warnings: p.warnings ?? [],
  };
}

export interface CustomerBookingInput extends SlotQuery { start_at: string; offer_code?: string | null; payment_method?: 'pay_at_salon' | 'online'; notes?: string | null; /** hold the slot as a request for staff to confirm (AI 'propose' mode) */ request_only?: boolean; source?: string }

/**
 * Book a slot as a logged-in customer. The slot is checked again inside the transaction under a lock per stylist and day,
 * so two people cannot get the same time. The booking is confirmed when `booking.online_auto_confirm` is on, otherwise it waits as a request.
 */
export async function createCustomerBooking(ctx: Ctx, businessId: string, customerId: string, input: CustomerBookingInput) {
  const f = await flags(ctx, businessId);
  const method = input.payment_method ?? 'pay_at_salon';
  if (method === 'online' && !f['payments.online']) throw badRequest('Online payment is not available. Please choose Pay at salon.');
  const startAt = new Date(input.start_at);
  if (Number.isNaN(startAt.getTime())) throw badRequest('Choose a time');
  const spec = await cartSpec(ctx, businessId, input);
  // stylist mode 'off': reception assigns, so a stylist choice from the app is ignored (spec §25)
  const stylistMode = f['stylists.mode'] ?? 'balanced';
  const slot = await claimSlot(ctx, businessId, spec, startAt, { staff_id: stylistMode === 'off' ? null : input.staff_id });
  const clash = await one(ctx, `SELECT 1 FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE b.customer_id = $1 AND b.status IN ('confirmed','requested','arrived') AND l.start_at < $3 AND l.start_at + make_interval(mins => l.duration_min) > $2 LIMIT 1`,
    [customerId, startAt, new Date(startAt.getTime() + spec.duration_min * MIN)]);
  if (clash) throw conflict('You already have an appointment at this time.', { code: 'customer_clash' });
  const quote = await quoteBooking(ctx, businessId, customerId, input);
  const auto = !input.request_only && f['booking.online_auto_confirm'] !== false;
  const addonNames = spec.lines.flatMap((l) => l.addons.map((a) => a.name));
  const notes = [addonNames.length ? `Add-ons: ${addonNames.join(', ')}` : '', input.notes?.slice(0, 300) ?? ''].filter(Boolean).join('\n') || null;
  const booking = await createBooking(ctx, businessId, {
    customer_id: customerId, status: auto ? 'confirmed' : 'requested', source: input.source ?? 'app', start_at: startAt.toISOString(), notes,
    lines: spec.lines.map((l, i) => ({ item_id: l.item.id, variant_id: l.variant?.id ?? null, staff_id: slot.staff_id, duration_min: l.duration_min,
      start_at: new Date(startAt.getTime() + spec.lines.slice(0, i).reduce((acc, x) => acc + x.duration_min, 0) * MIN).toISOString() })),
  });
  await q(ctx, 'UPDATE bookings SET meta = $2 WHERE id = $1', [booking.id, JSON.stringify({ payment_method: method, offer_code: input.offer_code?.trim().toUpperCase() || null, lines: spec.lines.map((l) => ({ item_id: l.item.id, variant_id: l.variant?.id ?? null, addon_ids: l.addons.map((a) => a.id) })), addon_ids: spec.lines[0].addons.map((a) => a.id), quote_total_paise: quote.total_paise, quote_subtotal_paise: quote.subtotal_paise })]);
  await audit(ctx, { business_id: businessId, action: 'booking.customer_create', entity: 'booking', entity_id: booking.id, after: { start_at: startAt.toISOString(), staff_id: slot.staff_id, status: booking.status } });
  return customerBooking(ctx, businessId, customerId, booking.id);
}

async function ownBooking(ctx: Ctx, businessId: string, customerId: string, id: string) {
  const b = await one(ctx, 'SELECT * FROM bookings WHERE id = $1 AND business_id = $2 AND customer_id = $3', [id, businessId, customerId]);
  if (!b) throw notFound('Appointment');
  return b;
}

function policyOk(startAt: Date | null, hours: number, now: Date) {
  return !startAt || startAt.getTime() - now.getTime() >= hours * 3600_000;
}

/** Cancel an appointment the customer owns, until `booking.cancel_hours_before` before it starts. */
export async function cancelCustomerBooking(ctx: Ctx, businessId: string, customerId: string, id: string) {
  const b = await ownBooking(ctx, businessId, customerId, id);
  if (!['requested', 'confirmed'].includes(b.status)) throw badRequest('This appointment cannot be cancelled');
  const hours = Number((await flags(ctx, businessId))['booking.cancel_hours_before'] ?? 3);
  if (!policyOk(b.start_at ? new Date(b.start_at) : null, hours, ctx.now)) throw new AppError(409, 'policy', `Appointments can be cancelled up to ${hours} hours before the start. Please call the salon.`);
  await setBookingStatus(ctx, businessId, id, 'cancelled', 'Cancelled by customer');
  return customerBooking(ctx, businessId, customerId, id);
}

/** Move an appointment to another free slot (same policy window as cancelling). Keeps the stylist when free, else any free one. */
export async function rescheduleCustomerBooking(ctx: Ctx, businessId: string, customerId: string, id: string, input: { start_at: string; staff_id?: string | null }) {
  const b = await ownBooking(ctx, businessId, customerId, id);
  if (!['requested', 'confirmed'].includes(b.status)) throw badRequest('This appointment cannot be changed');
  const hours = Number((await flags(ctx, businessId))['booking.cancel_hours_before'] ?? 3);
  if (!policyOk(b.start_at ? new Date(b.start_at) : null, hours, ctx.now)) throw new AppError(409, 'policy', `Appointments can be changed up to ${hours} hours before the start. Please call the salon.`);
  const bl = await q(ctx, 'SELECT item_id, variant_id, staff_id FROM booking_lines WHERE booking_id = $1 ORDER BY start_at NULLS LAST', [id]);
  if (!bl.length) throw badRequest('This appointment has no service');
  const line = bl[0];
  const startAt = new Date(input.start_at);
  if (Number.isNaN(startAt.getTime())) throw badRequest('Choose a time');
  const spec = await cartSpec(ctx, businessId, { items: cartOfBooking(bl, b.meta) });
  const slot = await claimSlot(ctx, businessId, spec, startAt, { staff_id: input.staff_id ?? null, exclude_booking_id: id, prefer_staff_id: line.staff_id });
  await rescheduleBooking(ctx, businessId, id, { start_at: startAt.toISOString() });
  await q(ctx, 'UPDATE booking_lines SET staff_id = $2 WHERE booking_id = $1', [id, slot.staff_id]);
  return customerBooking(ctx, businessId, customerId, id);
}

/** The services of a booking as cart lines (add-on ids come from the booking's saved meta). */
function cartOfBooking(lines: { item_id: string; variant_id: string | null }[], meta: any): CartLine[] {
  const saved: CartLine[] = meta?.lines ?? [];
  return lines.map((l, i) => ({ item_id: l.item_id, variant_id: l.variant_id, addon_ids: saved.find((x) => x.item_id === l.item_id)?.addon_ids ?? (i === 0 && !saved.length ? meta?.addon_ids ?? [] : []) }));
}

export async function customerBooking(ctx: Ctx, businessId: string, customerId: string, id: string) {
  const list = await listCustomerBookings(ctx, businessId, customerId, id);
  const b = [...list.upcoming, ...list.past][0];
  if (!b) throw notFound('Appointment');
  return b;
}

/** The customer's appointments: upcoming and past, with what they may still do. */
export async function listCustomerBookings(ctx: Ctx, businessId: string, customerId: string, onlyId?: string) {
  const biz = await one(ctx, 'SELECT name, timezone, profile FROM businesses WHERE id = $1', [businessId]);
  const f = await flags(ctx, businessId);
  const hours = Number(f['booking.cancel_hours_before'] ?? 3);
  const rows = await q(ctx, `SELECT b.id, b.status, b.start_at, b.requested_slot, b.meta, b.notes, b.created_at,
      (SELECT json_agg(json_build_object('item_id', l.item_id, 'variant_id', l.variant_id, 'item', i.name, 'variant', v.name, 'staff_id', l.staff_id, 'staff', s.name, 'duration_min', l.duration_min, 'photo_url', i.photo_url) ORDER BY l.start_at NULLS LAST)
        FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id LEFT JOIN item_variants v ON v.id = l.variant_id LEFT JOIN staff s ON s.id = l.staff_id WHERE l.booking_id = b.id) AS lines
    FROM bookings b WHERE b.business_id = $1 AND b.customer_id = $2 ${onlyId ? 'AND b.id = $3' : ''} ORDER BY b.start_at DESC NULLS FIRST LIMIT 100`, onlyId ? [businessId, customerId, onlyId] : [businessId, customerId]);
  const out = rows.map((b) => {
    const lines = (b.lines ?? []) as any[];
    const start = b.start_at ? new Date(b.start_at) : null;
    const duration = lines.reduce((a, l) => a + l.duration_min, 0);
    const active = ['requested', 'confirmed', 'arrived'].includes(b.status);
    const upcoming = active && (!start || start.getTime() + duration * MIN > ctx.now.getTime());
    const changeable = ['requested', 'confirmed'].includes(b.status) && upcoming && policyOk(start, hours, ctx.now);
    return {
      id: b.id as string, status: b.status as string, start_at: start?.toISOString() ?? null, end_at: start ? new Date(start.getTime() + duration * MIN).toISOString() : null,
      date: start ? localDate(start, biz.timezone) : (b.requested_slot?.date ?? null), time: start ? localTime(start, biz.timezone) : null, duration_min: duration,
      services: lines.map((l) => (l.variant ? `${l.item} (${l.variant})` : l.item)).join(', '), staff: [...new Set(lines.map((l) => l.staff).filter(Boolean))].join(', ') || null,
      item_id: lines[0]?.item_id ?? null, variant_id: lines[0]?.variant_id ?? null, staff_id: lines[0]?.staff_id ?? null, photo_url: lines[0]?.photo_url ?? null,
      cart: cartOfBooking(lines, b.meta), addon_ids: (b.meta?.addon_ids ?? []) as string[], total_paise: (b.meta?.quote_total_paise ?? null) as number | null, payment_method: (b.meta?.payment_method ?? 'pay_at_salon') as string,
      upcoming, can_cancel: changeable, can_reschedule: changeable, policy_hours: hours, is_request: b.status === 'requested',
      salon: { name: biz.name, address: biz.profile?.address ?? null },
    };
  });
  return {
    upcoming: out.filter((b) => b.upcoming).sort((a, b) => (a.start_at ?? '').localeCompare(b.start_at ?? '')),
    past: out.filter((b) => !b.upcoming).sort((a, b) => (b.start_at ?? b.date ?? '').localeCompare(a.start_at ?? a.date ?? '')),
  };
}

const icsEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Calendar file (.ics) for one appointment. */
export async function bookingIcs(ctx: Ctx, businessId: string, customerId: string, id: string) {
  const b = await customerBooking(ctx, businessId, customerId, id);
  if (!b.start_at) throw badRequest('This appointment has no time yet');
  const links = await customerLinks(ctx, businessId, null);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//VectorScale//Booking//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${id}@vectorscale`, `DTSTAMP:${icsDate(ctx.now)}`,
    `DTSTART:${icsDate(new Date(b.start_at))}`, `DTEND:${icsDate(new Date(b.end_at!))}`, `SUMMARY:${icsEsc(`${b.services} at ${b.salon.name}`)}`,
    ...(b.salon.address ? [`LOCATION:${icsEsc(b.salon.address)}`] : []), `DESCRIPTION:${icsEsc(`${b.staff ? `With ${b.staff}. ` : ''}Pay at salon. Manage your booking: ${links.site_url}/appointments`)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT3H', 'ACTION:DISPLAY', 'DESCRIPTION:Appointment reminder', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

/** Most-booked services (completed bills, last 180 days); falls back to menu order when there is little history. */
export async function popularServices(ctx: Ctx, businessId: string, limit = 6) {
  const since = new Date(ctx.now.getTime() - 180 * 86400000);
  const rows = await q(ctx, `SELECT i.id, count(*)::int AS n FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN catalogue_items i ON i.id = l.item_id
    WHERE o.business_id = $1 AND o.status = 'completed' AND l.kind = 'service' AND i.active AND i.kind = 'service' AND o.created_at > $2 GROUP BY i.id ORDER BY n DESC, i.name LIMIT $3`, [businessId, since, limit]);
  const ids = rows.map((r) => r.id as string);
  if (ids.length < limit) {
    const more = await q(ctx, `SELECT id FROM catalogue_items WHERE business_id = $1 AND active AND kind = 'service' AND NOT (id = ANY($2)) ORDER BY sort, name LIMIT $3`, [businessId, ids, limit - ids.length]);
    ids.push(...more.map((m) => m.id as string));
  }
  return ids;
}
export { DAY_KEYS, weekday };
