import { one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { addDays, localDate, localTime, normalizePhone, zonedTime } from '../util.ts';
import { audit } from '../services/audit.ts';
import { emit } from '../services/events.ts';
import { flags } from '../services/flags.ts';
import { updateLead } from '../services/operations.ts';
import { hoursInfo } from './actions.ts';
import { registerAction, registerNodeHandler, setSession } from './bot.ts';
import { conversationFor, type Conversation } from './conversations.ts';
import { BTN } from './library.ts';
import { queueOutgoing } from './send.ts';

/**
 * "To call" list (audit 2026-12-05): people who need a phone call even after messaging. One open card per person;
 * every new reason is added to it (and can raise its priority). Reception works it top-down and closes each card
 * with a one-tap outcome. A customer who books by themselves closes their card automatically.
 */
export const CALL_REASONS: Record<string, { label: string; priority: 1 | 2 | 3 }> = {
  asked_call: { label: 'Asked for a call', priority: 1 },
  ad_lead: { label: 'Ad enquiry, not booked yet', priority: 1 },
  hot_lead: { label: 'High-value enquiry', priority: 1 },
  unhappy: { label: 'Unhappy after the visit', priority: 1 },
  no_reply: { label: 'Waited for a reply', priority: 1 },
  no_show: { label: 'Missed the appointment', priority: 2 },
  proposal_expired: { label: 'AI booking waiting to be confirmed', priority: 2 },
  abandoned_booking: { label: 'Started booking twice, did not finish', priority: 2 },
  not_on_whatsapp: { label: 'Not on WhatsApp: call instead', priority: 2 },
  read_no_reply: { label: 'Read our messages, never replied', priority: 3 },
  running_late: { label: 'Running 30+ minutes late', priority: 1 },
  price: { label: 'Said it is too expensive: offer options', priority: 2 },
  shared_number: { label: 'New enquiry on the shared number: call or reply from the salon phone', priority: 1 },
  manual: { label: 'Added by staff', priority: 2 },
};

export interface CallInput { business_id: string; phone: string; reason: keyof typeof CALL_REASONS | string; detail?: string | null; name?: string | null; customer_id?: string | null; lead_id?: string | null; conversation_id?: string | null; due_at?: Date | null; priority?: 1 | 2 | 3 }

/** Earliest sensible time to call: now if the salon is open, else its next opening. */
async function nextCallableTime(ctx: Ctx, bid: string, at: Date): Promise<Date> {
  const h = await hoursInfo(ctx, bid);
  if (at.getTime() > ctx.now.getTime() || h.open_now) return at;
  const tz = (await one<{ timezone: string }>(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [bid]))!.timezone;
  return h.next_open ? zonedTime(h.next_open.date, h.next_open.time, tz) : at;
}

/** Add a reason to the person's open card (or open one). Never duplicates; the most urgent priority and earliest due time win. */
export async function requestCall(ctx: Ctx, input: CallInput) {
  const phone = normalizePhone(input.phone);
  if (!phone) return null;
  const f = await flags(ctx, input.business_id);
  if (f['whatsapp.call_list'] === false) return null;
  const meta = CALL_REASONS[input.reason] ?? { label: input.reason, priority: 2 as const };
  const priority = input.priority ?? meta.priority;
  const due = await nextCallableTime(ctx, input.business_id, input.due_at ?? ctx.now);
  const customer = input.customer_id ? { id: input.customer_id } : await one(ctx, `SELECT id, name FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY last_visit_at DESC NULLS LAST LIMIT 1`, [input.business_id, phone]);
  const lead = input.lead_id ? { id: input.lead_id } : await one(ctx, `SELECT id FROM leads WHERE business_id = $1 AND phone = $2 AND status IN ('new','contacted','qualified') ORDER BY created_at DESC LIMIT 1`, [input.business_id, phone]);
  const conv = input.conversation_id ? { id: input.conversation_id } : await one(ctx, `SELECT id, name FROM wa.conversations WHERE business_id = $1 AND phone = $2`, [input.business_id, phone]);
  const name = input.name ?? (customer as any)?.name ?? (conv as any)?.name ?? null;
  const detail = input.detail ? (input.reason === 'manual' ? input.detail : `${meta.label}: ${input.detail}`) : null;
  const row = await one(ctx, `INSERT INTO wa.call_tasks (business_id, phone, name, customer_id, lead_id, conversation_id, reasons, detail, priority, due_at, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,ARRAY[$7]::text[],$8,$9,$10,$11,$11)
    ON CONFLICT (business_id, phone) WHERE status = 'open' DO UPDATE SET
      reasons = CASE WHEN $7 = ANY(wa.call_tasks.reasons) THEN wa.call_tasks.reasons ELSE wa.call_tasks.reasons || $7 END,
      detail = coalesce(concat_ws(E'\n', wa.call_tasks.detail, EXCLUDED.detail), wa.call_tasks.detail),
      priority = least(wa.call_tasks.priority, EXCLUDED.priority), due_at = least(wa.call_tasks.due_at, EXCLUDED.due_at),
      name = coalesce(wa.call_tasks.name, EXCLUDED.name), customer_id = coalesce(wa.call_tasks.customer_id, EXCLUDED.customer_id),
      lead_id = coalesce(wa.call_tasks.lead_id, EXCLUDED.lead_id), conversation_id = coalesce(wa.call_tasks.conversation_id, EXCLUDED.conversation_id), updated_at = EXCLUDED.updated_at
    RETURNING *, (xmax = 0) AS inserted`,
    [input.business_id, phone, name === 'WhatsApp contact' ? null : name, customer?.id ?? null, lead?.id ?? null, conv?.id ?? null, input.reason, detail, priority, due, ctx.now]);
  if (row.inserted) await emit(ctx, input.business_id, 'call.requested', row.id, { reason: input.reason, priority });
  return row;
}

/** The list reception works from: open cards due now first (by priority), then later ones. */
export async function listCalls(ctx: Ctx, bid: string, f: { status?: 'open' | 'done'; limit?: number } = {}) {
  requirePerm(ctx, bid, 'inbox.read');
  await closeSelfBooked(ctx, bid);
  const done = f.status === 'done';
  const rows = await q(ctx, `SELECT t.*, l.estimated_value_paise AS lead_value, l.status AS lead_status, c.total_spent_paise, c.visits_count,
      (SELECT body FROM wa.messages m WHERE m.conversation_id = t.conversation_id AND m.direction = 'in' ORDER BY m.created_at DESC LIMIT 1) AS last_message,
      (SELECT max(created_at) FROM wa.messages m WHERE m.conversation_id = t.conversation_id AND m.direction = 'in') AS last_message_at
    FROM wa.call_tasks t LEFT JOIN leads l ON l.id = t.lead_id LEFT JOIN customers c ON c.id = t.customer_id
    WHERE t.business_id = $1 AND t.status = $2
    ORDER BY ${done ? 't.done_at DESC' : '(t.due_at <= $4) DESC, t.priority, t.due_at'} LIMIT $3`,
    done ? [bid, 'done', Math.min(f.limit ?? 100, 300)] : [bid, 'open', Math.min(f.limit ?? 100, 300), ctx.now]);
  return rows.map((r) => ({ ...r, due_now: new Date(r.due_at) <= ctx.now, reason_labels: r.reasons.map((x: string) => CALL_REASONS[x]?.label ?? x), tel: `tel:${r.phone}` }));
}

export async function callStats(ctx: Ctx, bid: string, days = 30) {
  return one(ctx, `SELECT count(*) FILTER (WHERE status = 'open')::int AS open, count(*) FILTER (WHERE status = 'open' AND due_at <= $3)::int AS due_now,
      count(*) FILTER (WHERE status = 'done' AND done_at > $2)::int AS done, count(*) FILTER (WHERE outcome IN ('booked','booked_self') AND done_at > $2)::int AS booked
    FROM wa.call_tasks WHERE business_id = $1`, [bid, new Date(ctx.now.getTime() - days * 86400000), ctx.now]);
}

/** Staff add someone themselves (e.g. a walk-in who asked a price and left). */
export async function addCall(ctx: Ctx, bid: string, input: { phone: string; name?: string | null; note?: string | null; due_at?: string | null; priority?: 1 | 2 | 3 }) {
  requirePerm(ctx, bid, 'inbox.write');
  if (!normalizePhone(input.phone)) throw badRequest('A valid phone number is needed');
  const r = await requestCall(ctx, { business_id: bid, phone: input.phone, name: input.name ?? null, reason: 'manual', detail: input.note ?? null, due_at: input.due_at ? new Date(input.due_at) : null, priority: input.priority });
  if (!r) throw badRequest('The call list is switched off for this salon (whatsapp.call_list)');
  return r;
}

export type CallOutcome = 'booked' | 'callback' | 'not_interested' | 'no_answer' | 'wrong_number';

/**
 * One-tap outcome. No answer: a WhatsApp goes out at once ("we just tried calling") with tap replies, and the card
 * comes back tomorrow (3 tries). Not interested: the lead is lost with the reason. Booked: the lead is booked.
 */
export async function callOutcome(ctx: Ctx, bid: string, id: string, input: { outcome: CallOutcome; callback_at?: string | null; reason?: string | null; note?: string | null }) {
  requirePerm(ctx, bid, 'inbox.write');
  const t = await one(ctx, `SELECT * FROM wa.call_tasks WHERE id = $1 AND business_id = $2 FOR UPDATE`, [id, bid]);
  if (!t) throw notFound('Call');
  if (t.status !== 'open') throw badRequest('This call is already closed');
  const by = ctx.actor.name;
  const note = input.note ? concatNote(t.note, input.note, by) : t.note;
  const close = (outcome: string, reason: string | null = null) => q(ctx, `UPDATE wa.call_tasks SET status = 'done', outcome = $2, outcome_reason = $3, note = $4, attempts = attempts + 1, last_called_at = $5, done_at = $5, done_by = $6, updated_at = $5 WHERE id = $1`, [id, outcome, reason, note, ctx.now, by]);
  const leadTo = async (patch: Parameters<typeof updateLead>[3]) => { if (t.lead_id) await updateLead(ctx, bid, t.lead_id, patch); };
  switch (input.outcome) {
    case 'booked': await close('booked'); await leadTo({ status: 'booked' }); break;
    case 'not_interested': await close('not_interested', input.reason ?? null); await leadTo({ status: 'lost', lost_reason: input.reason ?? 'not interested (call)' }); break;
    case 'wrong_number':
      await close('wrong_number');
      if (t.conversation_id) await q(ctx, `UPDATE wa.conversations SET labels = array_append(array_remove(labels, 'wrong_number'), 'wrong_number') WHERE id = $1`, [t.conversation_id]);
      await leadTo({ status: 'lost', lost_reason: 'wrong number' });
      break;
    case 'callback': {
      if (!input.callback_at) throw badRequest('callback_at is needed');
      const at = new Date(input.callback_at);
      if (Number.isNaN(at.getTime()) || at <= ctx.now) throw badRequest('callback_at must be in the future');
      await q(ctx, `UPDATE wa.call_tasks SET outcome = 'callback', due_at = $2, note = $3, attempts = attempts + 1, last_called_at = $4, updated_at = $4 WHERE id = $1`, [id, at, note, ctx.now]);
      break;
    }
    case 'no_answer': {
      const attempts = t.attempts + 1;
      await triedCalling(ctx, t);
      if (attempts >= 3) await close('no_answer');
      else {
        const tomorrow = await nextCallableTime(ctx, bid, new Date(ctx.now.getTime() + 22 * 3600_000));
        await q(ctx, `UPDATE wa.call_tasks SET outcome = 'no_answer', attempts = $2, due_at = $3, note = $4, last_called_at = $5, updated_at = $5 WHERE id = $1`, [id, attempts, tomorrow, note, ctx.now]);
      }
      break;
    }
    default: throw badRequest('Unknown outcome');
  }
  await audit(ctx, { business_id: bid, action: 'wa.call.outcome', entity: 'call_task', entity_id: id, after: { outcome: input.outcome, reason: input.reason ?? null } });
  await emit(ctx, bid, 'call.outcome', id, { outcome: input.outcome });
  return one(ctx, 'SELECT * FROM wa.call_tasks WHERE id = $1', [id]);
}

const concatNote = (old: string | null, add: string, by: string) => [old, `${by}: ${add.slice(0, 500)}`].filter(Boolean).join('\n');

/** "We just tried calling you": the customer answers with a tap (call me later / book here / not now). */
async function triedCalling(ctx: Ctx, t: any) {
  const conv = await conversationFor(ctx, t.business_id, t.phone, null, t.name);
  if (conv.not_on_whatsapp || conv.blocked) return;
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [t.business_id]);
  const first = t.name ? ` ${String(t.name).split(' ')[0]}` : '';
  await queueOutgoing(ctx, { business_id: t.business_id, conversation: conv, source: 'staff', type: 'call_missed', ref: t.id,
    render: { kind: 'buttons', body: `Hi${first}, we just tried calling you from ${b?.name}. When is a good time?`, buttons: [{ id: 'act:call_me', title: 'Call me later' }, BTN.book, { id: 'act:call_not_now', title: 'Not now' }] },
    template: { key: 'call_missed', data: { name: t.name ? String(t.name).split(' ')[0] : 'there' } } });
}

/** A customer who booked by themselves after the card was opened: card closed as "booked by themselves". */
async function closeSelfBooked(ctx: Ctx, bid: string) {
  await q(ctx, `UPDATE wa.call_tasks t SET status = 'done', outcome = 'booked_self', done_at = $2, done_by = 'system', updated_at = $2
    WHERE t.business_id = $1 AND t.status = 'open' AND EXISTS (SELECT 1 FROM bookings b JOIN customers c ON c.id = b.customer_id
      WHERE b.business_id = $1 AND c.phone = t.phone AND b.created_at > t.created_at AND b.status IN ('confirmed','pending','arrived','completed'))`, [bid, ctx.now]);
}

/* ───────────── Customer side: "Call me back" with a time, all taps ───────────── */

registerAction('call_me', async ({ ctx, conv }) => {
  const h = await hoursInfo(ctx, conv.business_id);
  const opts = [...(h.open_now ? [{ id: 'now', title: 'Now' }] : []), { id: 'evening', title: 'This evening' }, { id: 'tomorrow', title: 'Tomorrow' }];
  const evening = await eveningOf(ctx, conv.business_id);
  const choices = opts.filter((o) => o.id !== 'evening' || (evening && evening > ctx.now));
  await setSession(ctx, conv, 'call.when', { options: choices });
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply',
    render: { kind: 'buttons', body: h.open_now ? 'Sure! When should we call you?' : `We're closed right now (open ${h.next_open ? `${h.next_open.label} at ${h.next_open.time}` : 'soon'}). When should we call you?`, buttons: choices.map((o, i) => ({ id: `opt:${i}`, title: o.title })) } });
});
registerAction('call_not_now', async ({ ctx, conv }) => {
  await q(ctx, `UPDATE wa.call_tasks SET status = 'done', outcome = 'closed', outcome_reason = 'customer: not now', done_at = $3, done_by = 'customer', updated_at = $3 WHERE business_id = $1 AND phone = $2 AND status = 'open'`, [conv.business_id, conv.phone, ctx.now]);
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'buttons', body: 'No problem! Whenever you are ready, book here in a few taps.', buttons: [BTN.book, BTN.menu] } });
});
registerNodeHandler('call.', async (ctx, conv, session, a) => {
  const opts: { id: string; title: string }[] = session.vars?.options ?? [];
  const pick = a.buttonId?.startsWith('opt:') ? opts[Number(a.buttonId.slice(4))] : opts.find((o) => o.title.toLowerCase() === a.text.trim().toLowerCase());
  if (!pick) return false;
  const when = pick.id === 'now' ? ctx.now : pick.id === 'evening' ? (await eveningOf(ctx, conv.business_id))! : await tomorrowMorning(ctx, conv.business_id);
  await requestCall(ctx, { business_id: conv.business_id, phone: conv.phone, conversation_id: conv.id, customer_id: conv.customer_id, lead_id: conv.lead_id, name: conv.name, reason: 'asked_call', detail: pick.title.toLowerCase(), due_at: when });
  await setSession(ctx, conv, 'idle', {}, { replaceVars: true });
  const label = pick.id === 'now' ? 'in the next few minutes' : pick.id === 'evening' ? 'this evening' : `tomorrow (${localTime(when, await tzOf(ctx, conv.business_id))})`;
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'buttons', body: `Done! We'll call you ${label}. Prefer to book yourself meanwhile?`, buttons: [BTN.book, BTN.menu] } });
  return true;
});

const tzOf = async (ctx: Ctx, bid: string) => (await one<{ timezone: string }>(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [bid]))!.timezone;
/** 6 pm today (or an hour before closing, if earlier), in the salon's time zone. */
async function eveningOf(ctx: Ctx, bid: string): Promise<Date | null> {
  const h = await hoursInfo(ctx, bid);
  if (!h.today) return null;
  const tz = await tzOf(ctx, bid);
  const closeMin = Number(h.today.close.slice(0, 2)) * 60 + Number(h.today.close.slice(3, 5)) - 60;
  const t = Math.min(18 * 60, closeMin);
  return zonedTime(localDate(ctx.now, tz), `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, tz);
}
/** An hour after the next opening day's opening time. */
async function tomorrowMorning(ctx: Ctx, bid: string): Promise<Date> {
  const h = await hoursInfo(ctx, bid);
  const tz = await tzOf(ctx, bid);
  const today = localDate(ctx.now, tz);
  const day = h.week.find((d) => d.date > today && d.hours) ?? { date: addDays(today, 1), hours: { open: '10:00' } };
  return new Date(zonedTime(day.date, day.hours!.open, tz).getTime() + 3600_000);
}

/* ───────────── Automatic reasons (engine job) ───────────── */

/**
 * Finds people who need a call: ad enquiries not booked within 5 minutes (opening hours), chats that started booking
 * twice and stopped, and leads who read our follow-ups but never replied. Other reasons are added where they happen
 * (asked for a call, high-value lead, unhappy rating, unanswered chat, expired AI proposal, not on WhatsApp, no-show).
 */
export async function callTriggers(ctx: Ctx) {
  let n = 0;
  const ads = await q(ctx, `SELECT l.id, l.business_id, l.phone, l.name, c.id AS conv FROM leads l JOIN wa.conversations c ON c.lead_id = l.id
    WHERE l.status IN ('new','contacted') AND c.source LIKE 'ad:%' AND l.created_at < $1 AND l.created_at > $2 AND l.phone IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM wa.call_tasks t WHERE t.business_id = l.business_id AND t.phone = l.phone AND 'ad_lead' = ANY(t.reasons)) LIMIT 200`,
    [new Date(ctx.now.getTime() - 5 * 60_000), new Date(ctx.now.getTime() - 3 * 86400000)]);
  for (const l of ads) { if (await requestCall(ctx, { business_id: l.business_id, phone: l.phone, lead_id: l.id, conversation_id: l.conv, name: l.name, reason: 'ad_lead' })) n++; }
  const stuck = await q(ctx, `SELECT s.conversation_id, c.business_id, c.phone, c.name, c.customer_id, c.lead_id FROM wa.bot_sessions s JOIN wa.conversations c ON c.id = s.conversation_id
    WHERE s.ended_at IS NULL AND s.node LIKE 'book.%' AND s.nudges >= 2 AND s.updated_at < $1 AND s.updated_at > $2 AND NOT c.private
      AND NOT EXISTS (SELECT 1 FROM wa.call_tasks t WHERE t.business_id = c.business_id AND t.phone = c.phone AND 'abandoned_booking' = ANY(t.reasons) AND t.created_at > s.started_at) LIMIT 200`,
    [new Date(ctx.now.getTime() - 2 * 3600_000), new Date(ctx.now.getTime() - 2 * 86400000)]);
  for (const s of stuck) { if (await requestCall(ctx, { business_id: s.business_id, phone: s.phone, conversation_id: s.conversation_id, customer_id: s.customer_id, lead_id: s.lead_id, name: s.name, reason: 'abandoned_booking' })) n++; }
  const silent = await q(ctx, `SELECT l.id, l.business_id, l.phone, l.name, r.conversation_id FROM wa.lead_runs r JOIN leads l ON l.id = r.lead_id
    WHERE r.status = 'done' AND l.status IN ('new','contacted') AND r.updated_at > $1 AND l.phone IS NOT NULL
      AND EXISTS (SELECT 1 FROM wa.messages m WHERE m.conversation_id = r.conversation_id AND m.direction = 'out' AND m.type = 'lead_followup' AND m.status = 'read')
      AND NOT EXISTS (SELECT 1 FROM wa.messages m WHERE m.conversation_id = r.conversation_id AND m.direction = 'in' AND m.created_at > r.started_at)
      AND NOT EXISTS (SELECT 1 FROM wa.call_tasks t WHERE t.business_id = l.business_id AND t.phone = l.phone AND 'read_no_reply' = ANY(t.reasons)) LIMIT 200`,
    [new Date(ctx.now.getTime() - 7 * 86400000)]);
  for (const l of silent) { if (await requestCall(ctx, { business_id: l.business_id, phone: l.phone, lead_id: l.id, conversation_id: l.conversation_id, name: l.name, reason: 'read_no_reply' })) n++; }
  return { added: n };
}

/** Conversation helper for hooks elsewhere (unanswered chats, unhappy ratings…). */
export async function requestCallFor(ctx: Ctx, conv: Pick<Conversation, 'business_id' | 'phone' | 'id' | 'customer_id' | 'lead_id' | 'name'>, reason: string, detail?: string | null) {
  return requestCall(ctx, { business_id: conv.business_id, phone: conv.phone, conversation_id: conv.id, customer_id: conv.customer_id, lead_id: conv.lead_id, name: conv.name, reason, detail: detail ?? null });
}
