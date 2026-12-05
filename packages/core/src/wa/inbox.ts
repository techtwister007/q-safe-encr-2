import { hasPerm, one, q, requirePerm, type Ctx } from '../context.ts';
import { AppError, badRequest, forbidden, notFound } from '../errors.ts';
import { maskPhone } from '../util.ts';
import { audit } from '../services/audit.ts';
import { getCustomer } from '../services/customers.ts';
import { emit } from '../services/events.ts';
import { flags } from '../services/flags.ts';
import { enqueueMessage } from '../services/messaging.ts';
import { addMessage, botPaused, pauseBot, windowOpen, type Conversation } from './conversations.ts';
import { getNumber, numberRef, salonMode } from './numbers.ts';
import { agentNeedsApproval } from './policy.ts';
import { providerFor } from './providers/index.ts';
import { queueOutgoing } from './send.ts';

/**
 * Shared inbox (spec §5). Mode B: full inbox. Mode A: conversations are routed to the salon and visible, but replies
 * go from the salon's own phone (the shared number is VectorScale's), so the inbox is read-only there.
 * Private contacts (the owner's personal chats on a coexistence number) are visible to the owner only.
 */
const isOwnerish = (ctx: Ctx, bid: string) => ctx.actor.type === 'system' || ctx.actor.platform || ['owner', 'agency'].includes(ctx.actor.roles?.[bid] as string) || ctx.actor.type === 'api_key';

async function masker(ctx: Ctx, bid: string) {
  const f = await flags(ctx, bid);
  const mask = f['privacy.mask_phone_for_reception'] && ctx.actor.roles?.[bid] === 'receptionist';
  return (p: string | null) => (mask ? maskPhone(p) : p);
}

export async function loadConversation(ctx: Ctx, bid: string, id: string) {
  const c = await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE id = $1 AND business_id = $2', [id, bid]);
  if (!c) throw notFound('Conversation');
  if (c.private && !isOwnerish(ctx, bid)) throw notFound('Conversation');
  return c;
}

export type InboxFilter = 'all' | 'unassigned' | 'mine' | 'bot' | 'needs_reply' | 'leads' | 'complaints' | 'handover' | 'unread';

export async function listConversations(ctx: Ctx, bid: string, f: { filter?: InboxFilter; search?: string; limit?: number } = {}) {
  requirePerm(ctx, bid, 'inbox.read');
  const params: unknown[] = [bid];
  const where = ['c.business_id = $1'];
  if (!isOwnerish(ctx, bid)) where.push('NOT c.private');
  switch (f.filter) {
    case 'unassigned': where.push('c.assigned_user_id IS NULL'); break;
    case 'mine': params.push(ctx.actor.id); where.push(`c.assigned_user_id = $${params.length}`); break;
    case 'bot': params.push(ctx.now); where.push(`(c.bot_paused_until IS NULL OR c.bot_paused_until < $${params.length}) AND NOT ('handover' = ANY(c.labels))`); break;
    case 'needs_reply': where.push(`c.awaiting_reply_since IS NOT NULL AND ('handover' = ANY(c.labels) OR c.bot_paused_until IS NOT NULL)`); break;
    case 'handover': where.push(`'handover' = ANY(c.labels)`); break;
    case 'leads': where.push(`c.lead_id IS NOT NULL`); break;
    case 'complaints': where.push(`('complaint' = ANY(c.labels) OR EXISTS (SELECT 1 FROM complaints k WHERE k.customer_id = c.customer_id AND k.status <> 'resolved'))`); break;
    case 'unread': where.push('c.unread > 0'); break;
  }
  if (f.search?.trim()) {
    const s = f.search.trim();
    params.push(`%${s}%`, `%${s.replace(/\D/g, '') || '~'}`);
    where.push(`(c.name ILIKE $${params.length - 1} OR c.phone LIKE $${params.length} OR EXISTS (SELECT 1 FROM wa.messages m WHERE m.conversation_id = c.id AND m.body ILIKE $${params.length - 1}))`);
  }
  params.push(Math.min(f.limit ?? 50, 200));
  const rows = await q(ctx, `SELECT c.id, c.phone, c.name, c.customer_id, c.lead_id, c.unread, c.labels, c.assigned_user_id, c.bot_paused_until, c.window_expires_at, c.awaiting_reply_since, c.private, c.status,
      c.last_inbound_at, c.last_outbound_at, u.name AS assigned_to,
      (SELECT json_build_object('body', m.body, 'direction', m.direction, 'source', m.source, 'at', m.created_at) FROM wa.messages m WHERE m.conversation_id = c.id AND m.direction <> 'note' ORDER BY m.created_at DESC LIMIT 1) AS last_message
    FROM wa.conversations c LEFT JOIN users u ON u.id = c.assigned_user_id WHERE ${where.join(' AND ')}
    ORDER BY greatest(c.last_inbound_at, c.last_outbound_at) DESC NULLS LAST LIMIT $${params.length}`, params);
  const mask = await masker(ctx, bid);
  return rows.map((r) => ({ ...r, phone: mask(r.phone), window_open: windowOpen(r, ctx.now), bot_active: !botPaused(r, ctx.now) && !r.labels.includes('handover') }));
}

/** Thread view: messages, the 24-hour window timer, bot state, lock, and the customer side panel. */
export async function getThread(ctx: Ctx, bid: string, id: string, opts: { limit?: number } = {}) {
  requirePerm(ctx, bid, 'inbox.read');
  const c = await loadConversation(ctx, bid, id);
  const messages = await q(ctx, `SELECT id, direction, source, kind, body, payload->'render'->'buttons' AS buttons, payload->'message' AS inbound, status, category, cost_paise, template_name, error_code, sent_by, created_at, sent_at, delivered_at, read_at
    FROM wa.messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT $2`, [id, Math.min(opts.limit ?? 100, 500)]);
  let customer: any = null;
  if (c.customer_id && hasPerm(ctx, bid, 'customers.read')) {
    const full = await getCustomer(ctx, bid, c.customer_id);
    customer = { id: full.id, name: full.name, phone: full.phone, visits: full.visits_count, total_spent_paise: full.total_spent_paise, last_visit_at: full.last_visit_at, last_service: full.history?.[0]?.summary ?? null,
      favourite_staff_id: full.last_staff_id, balances: full.balances, badges: full.badges, upcoming: full.upcoming, open_complaints: (full.complaints ?? []).filter((k: any) => k.status !== 'resolved'), consent: full.whatsapp_consent, tags: full.tags };
  }
  const mode = await salonMode(ctx, bid);
  const expires = c.window_expires_at ? new Date(c.window_expires_at) : null;
  const open = windowOpen(c, ctx.now);
  const mask = await masker(ctx, bid);
  const lockedBy = c.lock_user_id && c.lock_until && new Date(c.lock_until) > ctx.now && c.lock_user_id !== ctx.actor.id ? await one(ctx, 'SELECT name FROM users WHERE id = $1', [c.lock_user_id]) : null;
  return {
    conversation: { ...c, phone: mask(c.phone) },
    window: { open, expires_at: expires, minutes_left: open && expires ? Math.floor((expires.getTime() - ctx.now.getTime()) / 60000) : 0, reply_mode: open ? 'free_form' : 'template' },
    bot: { active: !botPaused(c, ctx.now) && !c.labels.includes('handover'), paused_until: c.bot_paused_until, reason: c.bot_paused_reason },
    someone_replying: lockedBy ? lockedBy.name : null,
    can_reply: mode === 'B' && hasPerm(ctx, bid, 'inbox.write'),
    read_only_reason: mode === 'A' ? 'Mode A: this chat came in on VectorScale\'s shared number. Reply from the salon\'s own phone.' : null,
    messages: messages.reverse(), customer,
    templates_when_closed: open ? [] : await q(ctx, `SELECT DISTINCT key FROM wa.templates WHERE status = 'active' AND variant = $1 AND category = 'UTILITY' ORDER BY key`, [mode]),
  };
}

/** "Someone is replying" lock (receptionist and owner never answer the same chat at once). Held 2 minutes, renewed while typing. */
export async function lockConversation(ctx: Ctx, bid: string, id: string) {
  requirePerm(ctx, bid, 'inbox.write');
  const c = await loadConversation(ctx, bid, id);
  if (c.lock_user_id && c.lock_user_id !== ctx.actor.id && c.lock_until && new Date(c.lock_until) > ctx.now) {
    const who = await one(ctx, 'SELECT name FROM users WHERE id = $1', [c.lock_user_id]);
    throw new AppError(409, 'locked', `${who?.name ?? 'Someone'} is replying to this chat`);
  }
  await q(ctx, 'UPDATE wa.conversations SET lock_user_id = $2, lock_until = $3 WHERE id = $1', [id, ctx.actor.type === 'user' ? ctx.actor.id : null, new Date(ctx.now.getTime() + 120_000)]);
  return { locked_until: new Date(ctx.now.getTime() + 120_000) };
}

/**
 * Staff (or an allowed AI agent) replies. Inside the window: free-form text. Outside: a template with variables
 * pre-filled. A human reply pauses the bot for `whatsapp.handover_pause_hours`.
 */
export async function replyToConversation(ctx: Ctx, bid: string, id: string, input: { text?: string; template_key?: string; data?: Record<string, unknown>; force?: boolean }) {
  requirePerm(ctx, bid, 'inbox.write');
  const c = await loadConversation(ctx, bid, id);
  if ((await salonMode(ctx, bid)) === 'A') throw badRequest('Mode A: replies to this chat go from the salon\'s own phone (the shared number is read-only in the inbox)');
  if (c.blocked) throw badRequest('This chat is blocked');
  const f = await flags(ctx, bid);
  const agent = ctx.actor.type === 'api_key';
  if (agent) {
    if (!f['whatsapp.agent_replies']) throw forbidden('AI agents may not reply to customers for this salon (switch whatsapp.agent_replies is off)');
    const agencyId = (await one(ctx, 'SELECT agency_id FROM businesses WHERE id = $1', [bid]))!.agency_id;
    if (await agentNeedsApproval(ctx, agencyId, 'inbox.reply')) throw forbidden('The approval policy requires a human for agent replies');
  }
  if (!input.force && c.lock_user_id && ctx.actor.type === 'user' && c.lock_user_id !== ctx.actor.id && c.lock_until && new Date(c.lock_until) > ctx.now) {
    const who = await one(ctx, 'SELECT name FROM users WHERE id = $1', [c.lock_user_id]);
    throw new AppError(409, 'locked', `${who?.name ?? 'Someone'} is replying to this chat. Send anyway with force.`);
  }
  const open = windowOpen(c, ctx.now);
  if (!open && !input.template_key) throw badRequest('The 24-hour window is closed: choose a template to send');
  if (!input.text && !input.template_key) throw badRequest('Write a reply');
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
  const data = { business: b?.name, name: c.name ?? 'there', ...(input.data ?? {}) };
  const m = await queueOutgoing(ctx, {
    business_id: bid, conversation: c, source: agent ? 'agent' : 'staff', type: input.template_key ?? 'staff_reply', raw: true,
    render: open && input.text ? { kind: 'text', body: input.text } : null, template: input.template_key ? { key: input.template_key, data } : null,
    sent_by: { type: ctx.actor.type, id: ctx.actor.id, name: ctx.actor.name, ai_agent: agent },
  });
  if (!agent) await pauseBot(ctx, id, Number(f['whatsapp.handover_pause_hours'] ?? 12), 'staff replied');
  await q(ctx, `UPDATE wa.conversations SET labels = array_remove(labels, 'handover'), lock_user_id = NULL, lock_until = NULL, unread = 0 WHERE id = $1`, [id]);
  await audit(ctx, { business_id: bid, action: agent ? 'wa.agent_reply' : 'wa.reply', entity: 'wa_conversation', entity_id: id, after: { template: input.template_key ?? null, chars: input.text?.length ?? 0 } });
  return m;
}

export async function takeOver(ctx: Ctx, bid: string, id: string) {
  requirePerm(ctx, bid, 'inbox.write');
  await loadConversation(ctx, bid, id);
  const hours = Number((await flags(ctx, bid))['whatsapp.handover_pause_hours'] ?? 12);
  await pauseBot(ctx, id, hours, `taken over by ${ctx.actor.name}`);
  if (ctx.actor.type === 'user') await q(ctx, 'UPDATE wa.conversations SET assigned_user_id = coalesce(assigned_user_id, $2) WHERE id = $1', [id, ctx.actor.id]);
  await audit(ctx, { business_id: bid, action: 'wa.takeover', entity: 'wa_conversation', entity_id: id });
  return { bot_paused_hours: hours };
}

export async function handBack(ctx: Ctx, bid: string, id: string) {
  requirePerm(ctx, bid, 'inbox.write');
  await loadConversation(ctx, bid, id);
  await q(ctx, `UPDATE wa.conversations SET bot_paused_until = NULL, bot_paused_reason = NULL, labels = array_remove(labels, 'handover') WHERE id = $1`, [id]);
  await audit(ctx, { business_id: bid, action: 'wa.handback', entity: 'wa_conversation', entity_id: id });
  return { bot_active: true };
}

export async function updateConversation(ctx: Ctx, bid: string, id: string, patch: { assigned_user_id?: string | null; labels_add?: string[]; labels_remove?: string[]; status?: 'open' | 'closed'; private?: boolean; blocked?: boolean; read?: boolean }) {
  requirePerm(ctx, bid, 'inbox.write');
  const c = await loadConversation(ctx, bid, id);
  if (patch.private !== undefined && !isOwnerish(ctx, bid)) throw forbidden('Only the owner can mark a contact private');
  if (patch.assigned_user_id) {
    const member = await one(ctx, 'SELECT 1 FROM business_members WHERE business_id = $1 AND user_id = $2 AND active', [bid, patch.assigned_user_id]);
    if (!member) throw badRequest('Assign to a team member of this salon');
  }
  const labels = [...new Set([...c.labels.filter((l) => !(patch.labels_remove ?? []).includes(l)), ...(patch.labels_add ?? [])])].slice(0, 20);
  await q(ctx, `UPDATE wa.conversations SET assigned_user_id = CASE WHEN $2::boolean THEN $3::uuid ELSE assigned_user_id END, labels = $4, status = coalesce($5, status), private = coalesce($6, private), blocked = coalesce($7, blocked),
    unread = CASE WHEN $8 THEN 0 ELSE unread END WHERE id = $1`, [id, patch.assigned_user_id !== undefined, patch.assigned_user_id ?? null, labels, patch.status ?? null, patch.private ?? null, patch.blocked ?? null, !!patch.read]);
  if (patch.blocked !== undefined && c.number_id) {
    const n = await getNumber(ctx, c.number_id);
    await providerFor(n).markConversation(numberRef(n), c.phone, patch.blocked ? 'blocked' : 'unblocked').catch(() => {});
  }
  await audit(ctx, { business_id: bid, action: 'wa.conversation.update', entity: 'wa_conversation', entity_id: id, after: patch });
  return loadConversation(ctx, bid, id);
}

export async function addNote(ctx: Ctx, bid: string, id: string, text: string) {
  requirePerm(ctx, bid, 'inbox.write');
  const c = await loadConversation(ctx, bid, id);
  return addMessage(ctx, { business_id: bid, conversation_id: c.id, direction: 'note', source: 'staff', body: text.slice(0, 4000), status: 'received', sent_by: { type: ctx.actor.type, id: ctx.actor.id, name: ctx.actor.name } });
}

/**
 * Hand a chat to a person (bot or AI decided it needs a human). Pauses the bot, labels the chat, emits
 * `handover.requested`, and alerts the owner on WhatsApp for hot cases (complaint, high-value lead).
 */
export async function requestHandover(ctx: Ctx, conv: Conversation, reason: string, opts: { alert_owner?: boolean } = {}) {
  const f = await flags(ctx, conv.business_id);
  await pauseBot(ctx, conv.id, Number(f['whatsapp.handover_pause_hours'] ?? 12), `handover: ${reason}`);
  await q(ctx, `UPDATE wa.conversations SET labels = array_append(array_remove(labels, 'handover'), 'handover') WHERE id = $1`, [conv.id]);
  await emit(ctx, conv.business_id, 'handover.requested', conv.id, { reason });
  if (opts.alert_owner) await alertOwner(ctx, conv, `${conv.name ?? 'A customer'} needs a person: ${reason}`, `handover:${conv.id}:${ctx.now.toISOString().slice(0, 13)}`);
}

export async function alertOwner(ctx: Ctx, conv: Pick<Conversation, 'business_id' | 'id'>, message: string, dedupe: string) {
  await enqueueMessage(ctx, { business_id: conv.business_id, recipient: 'owner', type: 'owner_alert', category: 'transactional', data: { message }, dedupe_key: dedupe });
}

/** Chats needing a person and unanswered for longer than `whatsapp.unanswered_alert_minutes` alert the owner (once per wait). */
export async function alertUnanswered(ctx: Ctx) {
  const rows = await q(ctx, `SELECT c.*, b.name AS business_name FROM wa.conversations c JOIN businesses b ON b.id = c.business_id
    WHERE c.awaiting_reply_since IS NOT NULL AND NOT c.private AND ('handover' = ANY(c.labels) OR c.bot_paused_until > $1) AND (c.alerted_at IS NULL OR c.alerted_at < c.awaiting_reply_since) LIMIT 500`, [ctx.now]);
  let n = 0;
  for (const c of rows) {
    const mins = Number((await flags(ctx, c.business_id))['whatsapp.unanswered_alert_minutes'] ?? 15);
    if (ctx.now.getTime() - new Date(c.awaiting_reply_since).getTime() < mins * 60_000) continue;
    await alertOwner(ctx, c, `Chat with ${c.name ?? `…${String(c.phone).slice(-4)}`} has waited ${mins}+ minutes for a reply`, `unanswered:${c.id}:${new Date(c.awaiting_reply_since).toISOString()}`);
    await q(ctx, 'UPDATE wa.conversations SET alerted_at = $2 WHERE id = $1', [c.id, ctx.now]);
    await (await import('./calls.ts')).requestCallFor(ctx, c, 'no_reply', `waited ${mins}+ minutes`);
    n++;
  }
  return { alerted: n };
}

export async function listSavedReplies(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'inbox.read');
  return q(ctx, 'SELECT * FROM wa.saved_replies WHERE business_id = $1 ORDER BY title', [bid]);
}
export async function saveReply(ctx: Ctx, bid: string, input: { id?: string; title: string; body: string }) {
  requirePerm(ctx, bid, 'inbox.write');
  if (input.id) return one(ctx, 'UPDATE wa.saved_replies SET title = $3, body = $4 WHERE id = $1 AND business_id = $2 RETURNING *', [input.id, bid, input.title, input.body]);
  return one(ctx, 'INSERT INTO wa.saved_replies (business_id, title, body, created_at) VALUES ($1,$2,$3,$4) RETURNING *', [bid, input.title, input.body, ctx.now]);
}
export async function deleteSavedReply(ctx: Ctx, bid: string, id: string) {
  requirePerm(ctx, bid, 'inbox.write');
  await q(ctx, 'DELETE FROM wa.saved_replies WHERE id = $1 AND business_id = $2', [id, bid]);
  return { deleted: true };
}

/** Response-time figures (feed G1): first response, average, unanswered now. */
export async function inboxStats(ctx: Ctx, bid: string, days = 30) {
  requirePerm(ctx, bid, 'inbox.read');
  const since = new Date(ctx.now.getTime() - days * 86400000);
  const r = await one(ctx, `SELECT count(*)::int AS conversations,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (first_response_at - created_at))) AS median_first_response_s,
      count(*) FILTER (WHERE awaiting_reply_since IS NOT NULL)::int AS awaiting_reply
    FROM wa.conversations WHERE business_id = $1 AND created_at >= $2 AND NOT private`, [bid, since]);
  const avg = await one(ctx, `SELECT avg(extract(epoch FROM (o.sent_at - i.created_at)))::int AS avg_response_s FROM wa.messages i
    JOIN LATERAL (SELECT sent_at FROM wa.messages o WHERE o.conversation_id = i.conversation_id AND o.direction = 'out' AND o.source IN ('bot','ai','staff','phone','agent') AND o.created_at >= i.created_at ORDER BY o.created_at LIMIT 1) o ON true
    WHERE i.business_id = $1 AND i.direction = 'in' AND i.created_at >= $2`, [bid, since]);
  return { ...r, median_first_response_s: r?.median_first_response_s == null ? null : Math.round(r.median_first_response_s), avg_response_s: avg?.avg_response_s ?? null };
}
