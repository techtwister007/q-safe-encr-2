import { one, q, type Ctx } from '../context.ts';
import { normalizePhone } from '../util.ts';
import { emit } from '../services/events.ts';

export interface Conversation {
  id: string; business_id: string; number_id: string | null; phone: string; name: string | null; customer_id: string | null; lead_id: string | null;
  status: 'open' | 'closed'; window_expires_at: Date | null; window_kind: string | null; last_inbound_at: Date | null; last_outbound_at: Date | null;
  awaiting_reply_since: Date | null; first_response_at: Date | null; unread: number; bot_paused_until: Date | null; bot_paused_reason: string | null;
  assigned_user_id: string | null; lock_user_id: string | null; lock_until: Date | null; labels: string[]; private: boolean; blocked: boolean; not_on_whatsapp: boolean;
  source: string | null; source_detail: any; alerted_at: Date | null; created_at: Date;
}

export const WINDOW_MS = 24 * 3600_000;
/** Click-to-WhatsApp ad conversations get a 72-hour free window. */
export const AD_WINDOW_MS = 72 * 3600_000;

export const windowOpen = (c: Pick<Conversation, 'window_expires_at'>, now: Date) => !!c.window_expires_at && new Date(c.window_expires_at).getTime() > now.getTime();

/** Find or start the conversation for a salon and a phone; links the core customer with that phone. */
export async function conversationFor(ctx: Ctx, businessId: string, phone: string, numberId: string | null, name?: string | null): Promise<Conversation> {
  const p = normalizePhone(phone) ?? phone;
  const existing = await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE business_id = $1 AND phone = $2', [businessId, p]);
  if (existing) {
    if (numberId && existing.number_id !== numberId) await q(ctx, 'UPDATE wa.conversations SET number_id = $2 WHERE id = $1', [existing.id, numberId]);
    if (!existing.customer_id) {
      const c = await customerByPhone(ctx, businessId, p);
      if (c) { await q(ctx, 'UPDATE wa.conversations SET customer_id = $2, name = coalesce(name, $3) WHERE id = $1', [existing.id, c.id, c.name]); existing.customer_id = c.id; existing.name = existing.name ?? c.name; }
    }
    return { ...existing, number_id: numberId ?? existing.number_id };
  }
  const c = await customerByPhone(ctx, businessId, p);
  const row = await one<Conversation>(ctx, `INSERT INTO wa.conversations (business_id, number_id, phone, name, customer_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (business_id, phone) DO UPDATE SET number_id = coalesce(EXCLUDED.number_id, wa.conversations.number_id) RETURNING *`,
    [businessId, numberId, p, c?.name ?? name ?? null, c?.id ?? null, ctx.now]);
  await emit(ctx, businessId, 'conversation.started', row!.id, { phone_last4: p.slice(-4), customer_id: c?.id ?? null });
  return row!;
}

export async function customerByPhone(ctx: Ctx, businessId: string, phone: string) {
  return one<{ id: string; name: string; tags: string[]; no_show_count: number; whatsapp_consent: string }>(ctx,
    `SELECT id, name, tags, no_show_count, whatsapp_consent FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY last_visit_at DESC NULLS LAST, created_at LIMIT 1`, [businessId, phone]);
}

export async function getConversation(ctx: Ctx, id: string) {
  return one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE id = $1', [id]);
}

/** A customer message arrived: open (or extend) the free service window and count it unread. */
export async function noteInbound(ctx: Ctx, conv: Conversation, at: Date, opts: { ad?: boolean } = {}) {
  const until = new Date(at.getTime() + (opts.ad ? AD_WINDOW_MS : WINDOW_MS));
  const current = conv.window_expires_at ? new Date(conv.window_expires_at) : null;
  const expires = current && current > until ? current : until;
  await q(ctx, `UPDATE wa.conversations SET last_inbound_at = $2, window_expires_at = $3, window_kind = CASE WHEN $4 THEN 'ad' ELSE coalesce(window_kind, 'service') END,
    unread = unread + 1, status = 'open', awaiting_reply_since = coalesce(awaiting_reply_since, $2) WHERE id = $1`, [conv.id, at, expires, !!opts.ad]);
  conv.window_expires_at = expires;
  conv.last_inbound_at = at;
  conv.awaiting_reply_since = conv.awaiting_reply_since ?? at;
}

export async function addMessage(ctx: Ctx, m: {
  business_id: string; conversation_id: string; number_id?: string | null; direction: 'in' | 'out' | 'note'; source: string; kind?: string; body?: string | null; payload?: unknown;
  status: string; provider_message_id?: string | null; reply_to_provider_id?: string | null; category?: string | null; type?: string | null; sent_by?: unknown; created_at?: Date;
}) {
  return one(ctx, `INSERT INTO wa.messages (business_id, conversation_id, number_id, direction, source, kind, body, payload, status, provider_message_id, reply_to_provider_id, category, type, sent_by, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT DO NOTHING RETURNING *`,
    [m.business_id, m.conversation_id, m.number_id ?? null, m.direction, m.source, m.kind ?? 'text', m.body ?? null, JSON.stringify(m.payload ?? {}), m.status, m.provider_message_id ?? null,
      m.reply_to_provider_id ?? null, m.category ?? null, m.type ?? null, m.sent_by ? JSON.stringify(m.sent_by) : null, m.created_at ?? ctx.now]);
}

/** Bot pause after a human (staff in the inbox, or the owner from the phone) replies. */
export async function pauseBot(ctx: Ctx, convId: string, hours: number, reason: string) {
  await q(ctx, 'UPDATE wa.conversations SET bot_paused_until = $2, bot_paused_reason = $3 WHERE id = $1', [convId, new Date(ctx.now.getTime() + hours * 3600_000), reason]);
}

export const botPaused = (c: Pick<Conversation, 'bot_paused_until'>, now: Date) => !!c.bot_paused_until && new Date(c.bot_paused_until) > now;
