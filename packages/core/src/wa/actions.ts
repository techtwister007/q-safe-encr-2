import { one, q, type Ctx } from '../context.ts';
import { AppError } from '../errors.ts';
import { addDays, localDate, localTime } from '../util.ts';
import { createCustomerBooking, cancelCustomerBooking, listCustomerBookings, rescheduleCustomerBooking, slotsForDay } from '../services/availability.ts';
import { businessHours } from '../services/bookings.ts';
import { customerBalances } from '../services/ledger.ts';
import { createLead } from '../services/operations.ts';
import { flags } from '../services/flags.ts';
import { siteBase } from '../services/urls.ts';
import { type Conversation } from './conversations.ts';
import { ensureCustomer } from './inbound.ts';
import { dateLabel, rupee, timeLabel, whenLabel, type MenuItemLite } from './nlu.ts';
import { salonPack } from './packs.ts';

/**
 * Tools that answer from core, live (spec §6.1 "never invent facts", §6.8 "tools, not knowledge"). Used by the
 * button bot and by the AI receptionist alike; every price, slot, balance and policy comes from here.
 */
/** Services with their variants as separate choices (e.g. Haircut (Women)), for the AI and the bot. */
export async function bookableServices(ctx: Ctx, bid: string): Promise<(MenuItemLite & { item_id: string; variant_id: string | null })[]> {
  const items = (await menuItems(ctx, bid)).filter((i) => i.kind === 'service');
  const vars = await q(ctx, 'SELECT id, item_id, name, price_paise, duration_min FROM item_variants WHERE business_id = $1 AND active ORDER BY sort, name', [bid]);
  return items.flatMap((i) => {
    const v = vars.filter((x) => x.item_id === i.id);
    if (!v.length) return [{ ...i, item_id: i.id, variant_id: null }];
    return v.map((x) => ({ ...i, id: `${i.id}:${x.id}`, item_id: i.id, variant_id: x.id, name: `${i.name} (${x.name})`, price_paise: x.price_paise ?? i.price_paise, price_type: 'fixed', duration_min: x.duration_min ?? i.duration_min }));
  });
}

export async function menuItems(ctx: Ctx, bid: string): Promise<MenuItemLite[]> {
  return q(ctx, `SELECT i.id, i.name, i.price_paise, i.price_type, i.min_price_paise, i.duration_min, i.kind, c.name AS category FROM catalogue_items i LEFT JOIN catalogue_categories c ON c.id = i.category_id
    WHERE i.business_id = $1 AND i.active ORDER BY c.sort NULLS LAST, i.sort, i.name`, [bid]);
}

export const priceText = (i: MenuItemLite) => (i.price_type === 'from' ? `from ${rupee(i.min_price_paise ?? i.price_paise)} (final price after a quick look)` : rupee(i.price_paise));

export async function categoriesWithItems(ctx: Ctx, bid: string) {
  const items = (await menuItems(ctx, bid)).filter((i) => i.kind === 'service');
  const cats = new Map<string, MenuItemLite[]>();
  for (const i of items) { const k = i.category ?? 'Services'; cats.set(k, [...(cats.get(k) ?? []), i]); }
  return [...cats.entries()].map(([name, list]) => ({ name, items: list }));
}

export async function pricesText(ctx: Ctx, bid: string, category?: string | null) {
  const cats = await categoriesWithItems(ctx, bid);
  const pick = category ? cats.filter((c) => c.name.toLowerCase() === category.toLowerCase()) : cats;
  return pick.map((c) => `*${c.name}*\n${c.items.slice(0, 12).map((i) => `• ${i.name}: ${priceText(i)}`).join('\n')}`).join('\n\n');
}

/** Active offers, always stating the minimum bill (spec §23). */
export async function offersList(ctx: Ctx, bid: string) {
  const f = await flags(ctx, bid);
  const minAll = Number(f['offers.min_order_paise'] ?? 50000);
  const today = localDate(ctx.now);
  const rows = await q(ctx, `SELECT code, name, kind, value, min_bill_paise, valid_to FROM offers WHERE business_id = $1 AND active AND (valid_from IS NULL OR valid_from <= $2) AND (valid_to IS NULL OR valid_to >= $2) AND (max_uses IS NULL OR uses < max_uses) ORDER BY name`, [bid, today]);
  return rows.map((o) => {
    const min = Math.max(minAll, o.min_bill_paise ?? 0);
    const off = o.kind === 'percent' ? `${o.value}% off` : `${rupee(o.value)} off`;
    return { code: o.code, name: o.name, text: `${o.name}: ${off} on bills of ${rupee(min)} or more. Code ${o.code}${o.valid_to ? `, valid till ${dateLabel(String(o.valid_to).slice(0, 10), ctx.now)}` : ''}.`, min_bill_paise: min };
  });
}

export async function hoursInfo(ctx: Ctx, bid: string) {
  const b = await one<{ name: string; profile: any; timezone: string }>(ctx, 'SELECT name, profile, timezone FROM businesses WHERE id = $1', [bid]);
  const today = localDate(ctx.now, b!.timezone);
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => ({ date: d, label: dateLabel(d, ctx.now, b!.timezone), hours: businessHours(b!.profile, d) }));
  const now = localTime(ctx.now, b!.timezone);
  const h = week[0].hours;
  const openNow = !!h && now >= h.open && now < h.close;
  const next = week.find((d, i) => d.hours && (i > 0 || now < d.hours.open));
  return {
    open_now: openNow, today: h, next_open: next ? { date: next.date, label: next.label, time: next.hours!.open } : null, week,
    text: `${h ? `Today: ${timeLabel(h.open)}–${timeLabel(h.close)}` : 'Closed today'}. ${week.slice(1).map((d) => `${d.label}: ${d.hours ? `${timeLabel(d.hours.open)}–${timeLabel(d.hours.close)}` : 'closed'}`).join(' · ')}`,
    address: b!.profile?.address ?? null, maps_url: b!.profile?.maps_url ?? (b!.profile?.address ? `https://maps.google.com/?q=${encodeURIComponent(b!.profile.address)}` : null), phone: b!.profile?.phone ?? null,
  };
}

export async function cardSummary(ctx: Ctx, customerId: string) {
  const b = await customerBalances(ctx, customerId);
  const parts: string[] = [];
  if (b.points) parts.push(`${b.points} points (worth ${rupee(b.points_value_paise)})`);
  if (b.stamps) parts.push(`${b.stamps} stamps`);
  if (b.prepaid_paise) parts.push(`prepaid balance ${rupee(b.prepaid_paise)}`);
  for (const e of b.entitlements ?? []) {
    const sessions = Object.values((e as any).sessions ?? {}).reduce((a: number, n: any) => a + Number(n || 0), 0);
    if (sessions) parts.push(`${sessions} sessions left in ${(e as any).name}`);
    if ((e as any).type === 'membership') parts.push(`${(e as any).name} until ${String((e as any).expires_at ?? '').slice(0, 10)}`);
  }
  return { balances: b, text: parts.length ? parts.join(', ') : 'no points or balance yet' };
}

export async function upcomingFor(ctx: Ctx, bid: string, customerId: string) {
  const r = await listCustomerBookings(ctx, bid, customerId);
  return r.upcoming.map((b) => ({ id: b.id, when: b.start_at ? whenLabel(b.start_at, ctx.now) : `${b.date} (time to be confirmed)`, start_at: b.start_at, services: b.services, staff: b.staff, status: b.status, can_change: b.can_cancel }));
}

/** Free slots for a service on a day; if that day is closed or full, the next days with room (up to 6). */
export async function findSlots(ctx: Ctx, bid: string, input: { item_id: string; variant_id?: string | null; date: string; staff_id?: string | null }) {
  const tz = (await one<{ timezone: string }>(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [bid]))!.timezone;
  for (let i = 0; i < 7; i++) {
    const d = addDays(input.date, i);
    const day = await slotsForDay(ctx, bid, { item_id: input.item_id, variant_id: input.variant_id ?? null, staff_id: input.staff_id ?? null, date: d }).catch(() => null);
    if (day && day.slots.length) return { item_id: input.item_id, variant_id: input.variant_id ?? null, date: d, requested_date: input.date, moved: i > 0, label: dateLabel(d, ctx.now, tz), slots: day.slots.map((s) => ({ time: s.time, start_at: s.start_at, label: timeLabel(s.time) })), state: day.state };
    if (day && ['too_far'].includes(day.state)) break;
  }
  return { item_id: input.item_id, variant_id: input.variant_id ?? null, date: input.date, requested_date: input.date, moved: false, label: dateLabel(input.date, ctx.now, tz), slots: [], state: 'full' as const };
}

/** Would `auto` booking be allowed for this customer and service (spec §6.8 rules)? Otherwise it falls back to propose. */
export async function autoBookAllowed(ctx: Ctx, bid: string, customerId: string, itemId: string, startAt: string): Promise<{ ok: boolean; reason?: string }> {
  const f = await flags(ctx, bid);
  const rules = (f['whatsapp.ai_auto_rules'] ?? {}) as { standard_only?: boolean; max_no_shows?: number; horizon_days?: number; max_value_paise?: number };
  const item = await one(ctx, `SELECT i.name, i.price_paise, c.name AS category FROM catalogue_items i LEFT JOIN catalogue_categories c ON c.id = i.category_id WHERE i.id = $1`, [itemId]);
  const c = await one(ctx, 'SELECT no_show_count, tags FROM customers WHERE id = $1', [customerId]);
  if (rules.standard_only !== false && /bridal|bride|group|party|wedding|package/i.test(`${item?.name} ${item?.category ?? ''}`)) return { ok: false, reason: 'bridal or group service' };
  if ((c?.no_show_count ?? 0) > (rules.max_no_shows ?? 1)) return { ok: false, reason: 'customer has missed appointments before' };
  if (rules.horizon_days && new Date(startAt).getTime() - ctx.now.getTime() > rules.horizon_days * 86400000) return { ok: false, reason: 'beyond the auto-booking horizon' };
  if (rules.max_value_paise && (item?.price_paise ?? 0) > rules.max_value_paise) return { ok: false, reason: 'high-value booking' };
  if ((c?.tags ?? []).includes('vip')) return { ok: false, reason: 'VIP customer' };
  return { ok: true };
}

/**
 * Book from chat. mode 'auto' confirms (core sends the confirmation); 'propose' holds the slot 15 minutes as a
 * request in the inbox for reception to confirm with one tap; 'off' never books (caller hands over).
 */
export async function bookFromChat(ctx: Ctx, conv: Conversation, input: { customer_id?: string | null; item_id: string; variant_id?: string | null; start_at: string; staff_id?: string | null; mode: 'auto' | 'propose'; source: 'whatsapp' | 'ai'; notes?: string | null }) {
  const bid = conv.business_id;
  const family = input.customer_id ? await one(ctx, 'SELECT id FROM customers WHERE id = $1 AND business_id = $2 AND phone = $3', [input.customer_id, bid, conv.phone]) : null;
  const cid = family?.id ?? await ensureCustomer(ctx, bid, conv);
  const pack = await salonPack(ctx, bid);
  let mode = input.mode;
  if (pack.force_booking_mode === 'propose') mode = 'propose';
  if (mode === 'auto') { const a = await autoBookAllowed(ctx, bid, cid, input.item_id, input.start_at); if (!a.ok) mode = 'propose'; }
  const open = await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM bookings WHERE business_id = $1 AND customer_id = $2 AND status = 'requested'`, [bid, cid]);
  if ((open?.n ?? 0) >= 2) throw new AppError(409, 'too_many_pending', 'You already have 2 bookings waiting for confirmation. We will confirm those first.');
  const b = await createCustomerBooking(ctx, bid, cid, { item_id: input.item_id, variant_id: input.variant_id ?? null, staff_id: input.staff_id ?? null, start_at: input.start_at, request_only: mode === 'propose', source: input.source, notes: input.notes ?? null });
  await q(ctx, `UPDATE wa.bot_sessions SET vars = vars - 'pending_slot', nudges = 99 WHERE conversation_id = $1`, [conv.id]);
  if (mode === 'propose') {
    await q(ctx, `INSERT INTO wa.ai_proposals (business_id, conversation_id, booking_id, expires_at, created_at) VALUES ($1,$2,$3,$4,$5)`, [bid, conv.id, b.id, new Date(ctx.now.getTime() + 15 * 60_000), ctx.now]);
    await q(ctx, `UPDATE wa.conversations SET labels = array_append(array_remove(labels, 'proposal'), 'proposal') WHERE id = $1`, [conv.id]);
  }
  const { creditStylist } = await import('./growth.ts');
  await creditStylist(ctx, conv, b.id);
  const { maybeAskAdvance } = await import('./retention.ts');
  await maybeAskAdvance(ctx, conv, b.id);
  return { booking: b, mode };
}

export async function cancelFromChat(ctx: Ctx, conv: Conversation, bookingId: string) {
  const cid = await ensureCustomer(ctx, conv.business_id, conv);
  return cancelCustomerBooking(ctx, conv.business_id, cid, bookingId);
}

export async function rescheduleFromChat(ctx: Ctx, conv: Conversation, bookingId: string, startAt: string) {
  const cid = await ensureCustomer(ctx, conv.business_id, conv);
  return rescheduleCustomerBooking(ctx, conv.business_id, cid, bookingId, { start_at: startAt });
}

/** Lead from chat (spec §6.6); the conversation links to it. */
export async function leadFromChat(ctx: Ctx, conv: Conversation, input: { interest?: string | null; item_id?: string | null; value_paise?: number | null; notes?: string | null }) {
  const lead = await createLead(ctx, conv.business_id, { name: conv.name, phone: conv.phone, source: 'whatsapp', interested_item_id: input.item_id ?? null, estimated_value_paise: input.value_paise ?? null,
    notes: [input.interest ? `Interested in: ${input.interest}` : null, conv.source ? `Source: ${conv.source}` : null, input.notes].filter(Boolean).join('\n') || null, customer_id: conv.customer_id } as any);
  if (input.value_paise) await q(ctx, 'UPDATE leads SET estimated_value_paise = $2 WHERE id = $1', [lead.id, input.value_paise]);
  if (input.notes && lead.notes !== input.notes) await q(ctx, `UPDATE leads SET notes = concat_ws(E'\n', notes, $2::text) WHERE id = $1 AND position($2 in coalesce(notes, '')) = 0`, [lead.id, input.notes]);
  await q(ctx, 'UPDATE wa.conversations SET lead_id = $2 WHERE id = $1', [conv.id, lead.id]);
  conv.lead_id = lead.id;
  const { afterLeadCaptured } = await import('./leads.ts');
  await afterLeadCaptured(ctx, lead.id, conv);
  return lead;
}

/** Deep links into the customer app (complex picks open the app: G3). */
export async function appLink(ctx: Ctx, bid: string, path: string) { return `${await siteBase(ctx, bid)}${path}`; }
