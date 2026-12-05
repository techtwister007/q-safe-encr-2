import { one, q, type Ctx } from '../context.ts';
import { friendlyTime, localTime } from '../util.ts';
import { flags } from '../services/flags.ts';
import { hoursInfo } from './actions.ts';
import { registerAction, setSession } from './bot.ts';
import { conversationFor, type Conversation } from './conversations.ts';
import { BTN } from './library.ts';
import { queueOutgoing } from './send.ts';

/**
 * Around the visit (audit 2026-12-05): a confirmation that reads like a receipt (stylist, address and map, add to
 * calendar, booking code), "On my way / Running late" taps after the customer confirms the reminder, and a
 * "we missed you" follow-up with Rebook / Call me back after a no-show.
 */

const gcalDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
export const bookingCode = (id: string) => id.replace(/-/g, '').slice(0, 6).toUpperCase();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function bookingInfo(ctx: Ctx, bookingId: string) {
  // never let a bad id raise inside the caller's transaction (it would abort the whole send)
  if (!UUID.test(bookingId)) return null;
  return one(ctx, `SELECT b.id, b.business_id, b.start_at, b.status, b.customer_id, b.contact_phone, b.contact_name, biz.name AS business, biz.timezone,
      (SELECT string_agg(DISTINCT s.name, ', ') FROM booking_lines l JOIN staff s ON s.id = l.staff_id WHERE l.booking_id = b.id) AS staff,
      (SELECT string_agg(i.name, ', ') FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id WHERE l.booking_id = b.id) AS services,
      (SELECT l.item_id FROM booking_lines l WHERE l.booking_id = b.id ORDER BY l.start_at NULLS LAST LIMIT 1) AS item_id,
      (SELECT max(coalesce(l.start_at, b.start_at) + make_interval(mins => l.duration_min)) FROM booking_lines l WHERE l.booking_id = b.id) AS end_at
    FROM bookings b JOIN businesses biz ON biz.id = b.business_id WHERE b.id = $1`, [bookingId]);
}

/** Extra lines under the booking confirmation (free-form inside the window; the approved template stays short). */
export async function confirmationDetails(ctx: Ctx, bookingId: string): Promise<string> {
  const b = await bookingInfo(ctx, bookingId);
  if (!b?.start_at) return '';
  const h = await hoursInfo(ctx, b.business_id);
  const start = new Date(b.start_at), end = b.end_at ? new Date(b.end_at) : new Date(start.getTime() + 3600_000);
  const cal = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`${b.services ?? 'Appointment'} at ${b.business}`)}&dates=${gcalDate(start)}/${gcalDate(end)}${h.address ? `&location=${encodeURIComponent(h.address)}` : ''}`;
  return [
    '',
    b.staff ? `💇 With ${b.staff}` : null,
    h.address ? `📍 ${h.address}${h.maps_url ? `\nMap: ${h.maps_url}` : ''}` : (h.maps_url ? `📍 Map: ${h.maps_url}` : null),
    `🗓️ Add to calendar: ${cal}`,
    `Booking code: ${bookingCode(b.id)}`,
  ].filter((x) => x !== null).join('\n');
}

/* ───────────── After "Confirm" on the reminder: On my way / Running late ───────────── */

registerAction('confirm', async ({ ctx, conv, ref }) => {
  const b = ref ? await bookingInfo(ctx, ref) : null;
  if (b && b.business_id === conv.business_id) await q(ctx, `UPDATE bookings SET meta = meta || $2 WHERE id = $1`, [ref, JSON.stringify({ customer_confirmed_at: ctx.now.toISOString() })]);
  const time = b?.start_at ? friendlyTime(localTime(new Date(b.start_at), b.timezone)) : null;
  await reply(ctx, conv, `Thank you for confirming! See you${time ? ` at ${time}` : ' soon'}. 😊 Tap when you leave, or if you're running late:`,
    [{ id: `act:on_my_way${ref ? `:${ref}` : ''}`, title: 'On my way' }, { id: `act:late${ref ? `:${ref}` : ''}`, title: 'Running late' }]);
});
registerAction('on_my_way', async ({ ctx, conv, ref }) => {
  if (ref) await q(ctx, `UPDATE bookings SET meta = meta || $2 WHERE id = $1 AND business_id = $3`, [ref, JSON.stringify({ on_my_way_at: ctx.now.toISOString() }), conv.business_id]);
  await label(ctx, conv, 'on_the_way');
  const h = await hoursInfo(ctx, conv.business_id);
  await reply(ctx, conv, `Great, see you soon!${h.maps_url ? `\n📍 Directions: ${h.maps_url}` : ''}`, null);
});
const LATE = [{ id: '10', title: '~10 min' }, { id: '20', title: '~20 min' }, { id: '30', title: '30 min or more' }];
registerAction('late', async ({ ctx, conv, ref }) => {
  await setSession(ctx, conv, 'idle', { late_booking: ref ?? null });
  await reply(ctx, conv, 'No problem. About how late will you be?', LATE.map((o) => ({ id: `act:late_by:${o.id}${ref ? `|${ref}` : ''}`, title: o.title })));
});
registerAction('late_by', async ({ ctx, conv, ref }) => {
  const [mins, bookingId] = (ref ?? '').split('|');
  const m = Number(mins) || 10;
  if (bookingId) await q(ctx, `UPDATE bookings SET meta = meta || $2 WHERE id = $1 AND business_id = $3`, [bookingId, JSON.stringify({ running_late_min: m, running_late_at: ctx.now.toISOString() }), conv.business_id]);
  await label(ctx, conv, 'running_late');
  if (m >= 30) {
    await (await import('./calls.ts')).requestCallFor(ctx, conv, 'running_late', '30+ minutes late: check the slot');
    await reply(ctx, conv, "Thanks for telling us. 30 minutes or more may clash with the next customer: we'll call you if we need to move your time. Or pick a new time yourself:", [BTN.reschedule, BTN.menu].map((b) => (bookingId && b.id === BTN.reschedule.id ? { ...b, id: `${b.id}:${bookingId}` } : b)));
    return;
  }
  await reply(ctx, conv, `Thanks! We've told the team you'll be about ${m} minutes late. See you soon!`, null);
});

/* ───────────── No-show: "we missed you" with Rebook / Call me back ───────────── */

/** Bookings marked no-show in the last 2 days get one friendly message; a call card follows a day later if they don't rebook. */
export async function noShowFollowups(ctx: Ctx) {
  const rows = await q(ctx, `SELECT b.id, b.business_id FROM bookings b WHERE b.status = 'no_show' AND b.start_at > $1 AND b.start_at < $2
      AND NOT EXISTS (SELECT 1 FROM wa.messages m WHERE m.business_id = b.business_id AND m.type = 'no_show_followup' AND m.payload->>'ref' = b.id::text) LIMIT 200`,
    [new Date(ctx.now.getTime() - 2 * 86400000), ctx.now]);
  let sent = 0;
  for (const r of rows) {
    if ((await flags(ctx, r.business_id))['journeys.no_show'] === false) continue;
    const b = (await bookingInfo(ctx, r.id))!;
    const c = b.customer_id ? await one(ctx, 'SELECT name, phone FROM customers WHERE id = $1', [b.customer_id]) : null;
    const phone = c?.phone ?? b.contact_phone;
    if (!phone) continue;
    const name = String(c?.name ?? b.contact_name ?? '').split(' ')[0];
    const conv = await conversationFor(ctx, b.business_id, phone, null, c?.name ?? b.contact_name ?? null);
    if (conv.not_on_whatsapp || conv.blocked) { await (await import('./calls.ts')).requestCallFor(ctx, conv, 'no_show', b.services); continue; }
    const time = friendlyTime(localTime(new Date(b.start_at), b.timezone));
    const data = { name: name && name !== 'WhatsApp' ? name : 'there', time, services: b.services ?? 'your appointment', business: b.business };
    await queueOutgoing(ctx, { business_id: b.business_id, conversation: conv, source: 'journey', type: 'no_show_followup', ref: b.id,
      render: { kind: 'buttons', body: `Hi ${data.name}, we missed you today at ${time} for ${data.services}. Hope everything is okay! Want to pick a new time?`, buttons: [{ id: `act:rebook_missed:${b.id}`, title: 'Rebook' }, BTN.callme] },
      template: { key: 'no_show_followup', data } });
    await (await import('./calls.ts')).requestCall(ctx, { business_id: b.business_id, phone, conversation_id: conv.id, customer_id: b.customer_id, name: c?.name ?? b.contact_name, reason: 'no_show', detail: `${data.services} at ${time}`, due_at: new Date(ctx.now.getTime() + 24 * 3600_000) });
    sent++;
  }
  return { sent };
}
registerAction('rebook_missed', async ({ ctx, conv, ref }) => {
  const b = ref ? await bookingInfo(ctx, ref) : null;
  const { pickServiceFor } = await import('./bot.ts');
  await pickServiceFor(ctx, conv, b?.business_id === conv.business_id ? b.item_id : null);
});

async function reply(ctx: Ctx, conv: Conversation, body: string, buttons: { id: string; title: string }[] | null) {
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: buttons ? { kind: 'buttons', body, buttons } : { kind: 'text', body } });
}
const label = (ctx: Ctx, conv: Conversation, l: string) => q(ctx, `UPDATE wa.conversations SET labels = array_append(array_remove(labels, $2), $2) WHERE id = $1`, [conv.id, l]);
