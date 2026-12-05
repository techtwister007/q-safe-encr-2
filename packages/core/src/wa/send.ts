import { one, q, SYSTEM, withTx, type Ctx } from '../context.ts';
import { localTime, localDate, zonedTime, addDays, normalizePhone } from '../util.ts';
import { flags } from '../services/flags.ts';
import { updateMessageStatus } from '../services/messaging.ts';
import { emit } from '../services/events.ts';
import { conversationFor, windowOpen, type Conversation } from './conversations.ts';
import { typeInfo, type WaCategory } from './library.ts';
import { getNumber, marketingDailyAllowance, marketingPerMinute, numberForBusiness, numberRef, salonMode, type NumberRow } from './numbers.ts';
import { fakeWa, providerFor, ProviderError, type Button, type OutgoingMessage } from './providers/index.ts';
import { resolveTemplate } from './templates.ts';
import { marketingGuard } from './guards.ts';

export type Render =
  | { kind: 'text'; body: string }
  | { kind: 'buttons'; body: string; buttons: Button[]; header?: string | null }
  | { kind: 'media'; media_type: 'image' | 'video' | 'audio' | 'document'; url?: string; media_id?: string; filename?: string; caption?: string }
  | { kind: 'location'; latitude: number; longitude: number; name?: string; address?: string };

export interface OutgoingSpec {
  business_id: string;
  conversation?: Conversation | null;
  phone?: string | null;
  source: 'bot' | 'ai' | 'staff' | 'system' | 'journey' | 'campaign' | 'agent';
  type?: string | null;
  /** free-form content (session message): free inside the window */
  render?: Render | null;
  /** template used when the window is closed (or when there is no free-form content) */
  template?: { key: string; data: Record<string, unknown> } | null;
  /** force the message to be treated as marketing (frequency caps, window, hold-out) */
  marketing?: boolean;
  priority?: number;
  outbox_id?: string | null;
  campaign_id?: string | null;
  /** id appended to button ids, e.g. the booking id */
  ref?: string | null;
  sent_by?: unknown;
  send_after?: Date | null;
  /** skip the salon-name prefix (Mode A) e.g. when the text already names the salon */
  raw?: boolean;
  /** A/B variant label (campaigns) */
  ab?: string | null;
  /** customer value: higher-value recipients go first within the same priority */
  value?: number;
}

/** Mode A: free-form text names the salon (shared number). */
export async function brand(ctx: Ctx, businessId: string, text: string, opts: { source?: string } = {}) {
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [businessId]);
  const mode = await salonMode(ctx, businessId);
  let out = text;
  if (mode === 'A' && b && !out.startsWith(`${b.name}:`) && !out.startsWith(b.name)) out = `${b.name}: ${out}`;
  if (opts.source === 'journey' || opts.source === 'campaign') {
    const sign = (await flags(ctx, businessId))['whatsapp.sign_off'];
    if (sign) out = `${out}\n${sign}`;
  }
  return out;
}

/** Queue an outgoing message. Nothing is sent here: `processQueue` sends, picking the cheapest compliant route. */
export async function queueOutgoing(ctx: Ctx, spec: OutgoingSpec) {
  const phone = normalizePhone(spec.conversation?.phone ?? spec.phone ?? null);
  if (!phone) throw new Error('queueOutgoing needs a phone');
  const conv = spec.conversation ?? await conversationFor(ctx, spec.business_id, phone, null);
  const info = typeInfo(spec.type ?? 'service_reply');
  const marketing = spec.marketing ?? (spec.type ? info.category === 'marketing' : false);
  let render = spec.render ?? null;
  if (render && (render.kind === 'text' || render.kind === 'buttons') && !spec.raw) render = { ...render, body: await brand(ctx, spec.business_id, render.body, { source: spec.source }) };
  if (render?.kind === 'buttons') {
    render = { ...render, buttons: render.buttons.slice(0, 3).map((b) => ({ id: spec.ref && b.id.split(':').length === 2 ? `${b.id}:${spec.ref}` : b.id, title: b.title.slice(0, 20) })) };
  }
  const body = render && 'body' in render ? render.body : render?.kind === 'media' ? render.caption ?? `[${render.media_type}]` : render?.kind === 'location' ? `[location] ${render.name ?? ''}` : `[template ${spec.template?.key}]`;
  const priority = spec.priority ?? (spec.source === 'bot' || spec.source === 'ai' || spec.source === 'staff' || spec.source === 'agent' ? 2 : info.priority);
  const row = await one(ctx, `INSERT INTO wa.messages (business_id, conversation_id, number_id, direction, source, kind, body, payload, status, priority, outbox_id, campaign_id, type, category, sent_by, next_attempt_at, created_at)
    VALUES ($1,$2,$3,'out',$4,$5,$6,$7,'queued',$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [spec.business_id, conv.id, conv.number_id, spec.source, render?.kind ?? 'template', body, JSON.stringify({ render, template: spec.template ?? null, marketing, ref: spec.ref ?? null, ab: spec.ab ?? null, value: spec.value ?? 0 }),
      priority, spec.outbox_id ?? null, spec.campaign_id ?? null, spec.type ?? null, marketing ? 'marketing' : null, spec.sent_by ? JSON.stringify(spec.sent_by) : null, spec.send_after ?? ctx.now, ctx.now]);
  return row;
}

const BACKOFF_MIN = [1, 5, 30, 120, 360];
const MAX_ATTEMPTS = 5;

export async function priceOf(ctx: Ctx, category: WaCategory, inWindow: boolean) {
  const p = await one<{ paise: number; free_in_window: boolean }>(ctx, 'SELECT paise, free_in_window FROM wa.price_table WHERE category = $1', [category]);
  if (!p) return 0;
  return inWindow && p.free_in_window ? 0 : p.paise;
}

/** Send due messages in priority order (OTP > transactional > service replies > marketing). */
export async function processQueue(opts: { now?: Date; limit?: number; businessIds?: string[] } = {}) {
  const now = opts.now ?? new Date();
  const ids = await withTx(SYSTEM, (ctx) => q<{ id: string }>(ctx, `SELECT id FROM wa.messages WHERE status = 'queued' AND coalesce(next_attempt_at, created_at) <= $1 ${opts.businessIds ? 'AND business_id = ANY($3)' : ''}
    ORDER BY priority, coalesce(next_attempt_at, created_at) <= $1 DESC, coalesce((payload->>'value')::bigint, 0) DESC, coalesce(next_attempt_at, created_at), created_at LIMIT $2`, opts.businessIds ? [now, opts.limit ?? 200, opts.businessIds] : [now, opts.limit ?? 200]), { now });
  const counts: Record<string, number> = {};
  for (const { id } of ids) {
    const r = await withTx(SYSTEM, (ctx) => sendOne(ctx, id), { now });
    counts[r] = (counts[r] ?? 0) + 1;
  }
  return counts;
}

async function defer(ctx: Ctx, id: string, until: Date, code: string, msg: string) {
  await q(ctx, `UPDATE wa.messages SET next_attempt_at = $2, error_code = $3, error = $4 WHERE id = $1`, [id, until, code, msg]);
  return `deferred_${code}`;
}

async function finalFail(ctx: Ctx, m: any, code: string, error: string, status: 'failed' | 'dead' = 'failed') {
  await q(ctx, `UPDATE wa.messages SET status = $2, error_code = $3, error = $4, attempts = attempts + 1 WHERE id = $1`, [m.id, status, code, error]);
  if (m.outbox_id) await updateMessageStatus(ctx, m.outbox_id, 'failed', `${code}: ${error}`.slice(0, 300));
  if (code === 'not_on_whatsapp') {
    await q(ctx, 'UPDATE wa.conversations SET not_on_whatsapp = true WHERE id = $1', [m.conversation_id]);
    // a message that mattered (not marketing) could not reach them: reception calls instead
    const c = m.category !== 'marketing' && !m.campaign_id ? await one(ctx, 'SELECT * FROM wa.conversations WHERE id = $1 AND NOT private', [m.conversation_id]) : null;
    if (c) await (await import('./calls.ts')).requestCallFor(ctx, c, 'not_on_whatsapp', m.type ? String(m.type).replace(/_/g, ' ') : null);
  }
  if (status === 'dead') await emit(ctx, m.business_id, 'wa.message_dead', m.id, { code, error });
  return `failed_${code}`;
}

/** Try to send one queued message. Runs in its own transaction holding the row lock. */
export async function sendOne(ctx: Ctx, id: string): Promise<string> {
  const m = await one(ctx, `SELECT * FROM wa.messages WHERE id = $1 AND status = 'queued' FOR UPDATE SKIP LOCKED`, [id]);
  if (!m) return 'skipped';
  const conv = await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE id = $1', [m.conversation_id]);
  if (!conv) return finalFail(ctx, m, 'invalid_request', 'conversation missing');
  if (conv.not_on_whatsapp) return finalFail(ctx, m, 'not_on_whatsapp', 'This number is not on WhatsApp');
  if (conv.blocked && m.type !== 'block_notice') return finalFail(ctx, m, 'blocked', 'Conversation is blocked');
  // which number: the conversation's, unless the salon switched mode
  let number: NumberRow | null = conv.number_id ? await one<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE id = $1 AND status = 'connected'`, [conv.number_id]) : null;
  const current = await numberForBusiness(ctx, m.business_id);
  if (!number || (current && number.id !== current.id)) number = current;
  if (!number) {
    const ageH = (ctx.now.getTime() - new Date(m.created_at).getTime()) / 3600_000;
    if (ageH > 24) return finalFail(ctx, m, 'no_number', 'No WhatsApp number is connected for this salon', 'dead');
    return defer(ctx, m.id, new Date(ctx.now.getTime() + 3600_000), 'no_number', 'Waiting for a connected WhatsApp number');
  }
  if (conv.number_id !== number.id) await q(ctx, 'UPDATE wa.conversations SET number_id = $2 WHERE id = $1', [conv.id, number.id]);
  const p = m.payload ?? {};
  const marketing = !!p.marketing;
  const biz = await one(ctx, 'SELECT timezone, status FROM businesses WHERE id = $1', [m.business_id]);
  if (biz?.status === 'paused' && marketing) return finalFail(ctx, m, 'business_paused', 'Salon is paused');

  // per-number throughput (lower for coexistence numbers); marketing halved on yellow, stopped on red
  const lastMinute = (await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM wa.messages WHERE number_id = $1 AND direction = 'out' AND sent_at > $2`, [number.id, new Date(ctx.now.getTime() - 60_000)]))!.n;
  const cap = marketing ? marketingPerMinute(number, ctx.now) : number.per_minute;
  if (marketing && cap === 0) return finalFail(ctx, m, 'quality_red', 'Number quality is red: marketing is stopped');
  if (lastMinute >= cap) return defer(ctx, m.id, new Date(ctx.now.getTime() + 60_000), 'throttled', 'Per-number send budget reached');

  const inWindow = windowOpen(conv, ctx.now);
  if (marketing) {
    const f = await flags(ctx, m.business_id);
    const w = f['whatsapp.marketing_window'] as { start: string; end: string };
    const t = localTime(ctx.now, biz.timezone);
    if (w && (t < w.start || t >= w.end) && !inWindow) {
      const day = t >= w.end ? addDays(localDate(ctx.now, biz.timezone), 1) : localDate(ctx.now, biz.timezone);
      return defer(ctx, m.id, zonedTime(day, w.start, biz.timezone), 'send_window', 'Outside the marketing send window');
    }
    const allowance = marketingDailyAllowance(number, ctx.now);
    if (allowance !== null) {
      const today = zonedTime(localDate(ctx.now, biz.timezone), '00:00', biz.timezone);
      const sentToday = (await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM wa.messages WHERE number_id = $1 AND category = 'marketing' AND sent_at >= $2`, [number.id, today]))!.n;
      if (sentToday >= allowance) return defer(ctx, m.id, zonedTime(addDays(localDate(ctx.now, biz.timezone), 1), w?.start ?? '10:00', biz.timezone), 'warmup', `New number warm-up: ${allowance} marketing messages a day`);
    }
    const guard = await marketingGuard(ctx, m, conv, inWindow);
    if (guard) return finalFail(ctx, m, guard.code, guard.message);
  }

  // cheapest compliant route: free-form inside the window, else the template
  const render = p.render as Render | null;
  let out: OutgoingMessage;
  let category: WaCategory;
  let templateName: string | null = null;
  const typeCat = typeInfo(m.type ?? 'service_reply').category;
  if (render && inWindow) {
    out = { ...(render as any), to: conv.phone, client_id: m.id };
    category = 'service';
  } else if (p.template) {
    const t = await resolveTemplate(ctx, m.business_id, number, p.template.key, p.template.data ?? {});
    if ('error' in t) return finalFail(ctx, m, t.error, t.message);
    out = { kind: 'template', to: conv.phone, template: t.template, client_id: m.id };
    category = t.category;
    templateName = t.template.name;
  } else {
    return finalFail(ctx, m, 'window_closed', 'The 24-hour window is closed and this message has no template');
  }
  try {
    if (number.provider === 'fake') { const t = ctx.now.getTime(); fakeWa.now = () => t; }
    const res = await providerFor(number).send(numberRef(number), out);
    const cost = await priceOf(ctx, category, inWindow);
    await q(ctx, `UPDATE wa.messages SET status = 'sent', provider_message_id = $2, number_id = $3, category = $4, cost_paise = $5, template_name = $6, sent_at = $7, attempts = attempts + 1, error_code = NULL, error = NULL,
      kind = CASE WHEN $6::text IS NOT NULL THEN 'template' ELSE kind END WHERE id = $1`, [m.id, res.provider_message_id, number.id, category, cost, templateName, ctx.now]);
    await q(ctx, `UPDATE wa.conversations SET last_outbound_at = $2 WHERE id = $1`, [conv.id, ctx.now]);
    // a reply answers the customer; a bot acknowledgment after a hand-over does not (a person still has to answer)
    if (['staff', 'bot', 'ai', 'agent'].includes(m.source)) await q(ctx, `UPDATE wa.conversations SET first_response_at = coalesce(first_response_at, $2),
      awaiting_reply_since = CASE WHEN $3 OR NOT ('handover' = ANY(labels)) THEN NULL ELSE awaiting_reply_since END, unread = CASE WHEN $3 THEN 0 ELSE unread END WHERE id = $1 AND awaiting_reply_since IS NOT NULL`, [conv.id, ctx.now, ['staff', 'agent'].includes(m.source)]);
    if (m.outbox_id) await updateMessageStatus(ctx, m.outbox_id, 'sent');
    if (category === 'marketing' && cost > 0) { const { budgetAlert } = await import('./growth.ts'); await budgetAlert(ctx, m.business_id); }
    return `sent_${category}`;
  } catch (e) {
    if (!(e instanceof ProviderError)) {
      const attempts = m.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) return finalFail(ctx, m, 'temporary', (e as Error).message, 'dead');
      await q(ctx, `UPDATE wa.messages SET attempts = $2, next_attempt_at = $3, error_code = 'temporary', error = $4 WHERE id = $1`, [m.id, attempts, new Date(ctx.now.getTime() + BACKOFF_MIN[attempts - 1] * 60_000), (e as Error).message]);
      return 'retry_temporary';
    }
    if (e.code === 'window_closed' && render && p.template) {
      // our window clock disagreed with the provider's: close it and fall back to the template right away
      await q(ctx, `UPDATE wa.conversations SET window_expires_at = $2 WHERE id = $1`, [conv.id, ctx.now]);
      await q(ctx, `UPDATE wa.messages SET payload = payload || '{"render": null}'::jsonb, attempts = attempts + 1 WHERE id = $1`, [m.id]);
      return sendOneAgain(ctx, m.id);
    }
    if (e.retryable) {
      const attempts = m.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) return finalFail(ctx, m, e.code, e.message, 'dead');
      await q(ctx, `UPDATE wa.messages SET attempts = $2, next_attempt_at = $3, error_code = $4, error = $5 WHERE id = $1`, [m.id, attempts, new Date(ctx.now.getTime() + BACKOFF_MIN[attempts - 1] * 60_000), e.code, e.message]);
      return `retry_${e.code}`;
    }
    // permanent: marketing refused by Meta is recorded, never retried; not-on-WhatsApp marks the phone
    void typeCat;
    return finalFail(ctx, m, e.code, e.message);
  }
}

async function sendOneAgain(ctx: Ctx, id: string) {
  return sendOne(ctx, id);
}

/** Status from a webhook or the status poller: update our message and tell core (outbox status callback). */
export async function applyStatus(ctx: Ctx, numberId: string, providerMessageId: string, status: 'sent' | 'delivered' | 'read' | 'failed', at: Date, error?: { code?: string | null; message?: string | null }) {
  const m = await one(ctx, 'SELECT * FROM wa.messages WHERE number_id = $1 AND provider_message_id = $2', [numberId, providerMessageId]);
  if (!m) return null;
  const order = ['queued', 'sending', 'sent', 'delivered', 'read'];
  if (status !== 'failed' && order.indexOf(status) <= order.indexOf(m.status)) return m;
  if (status === 'failed') {
    await q(ctx, `UPDATE wa.messages SET status = 'failed', error_code = $2, error = $3 WHERE id = $1`, [m.id, error?.code ?? 'failed', error?.message ?? null]);
    if (error?.code === 'not_on_whatsapp') await q(ctx, 'UPDATE wa.conversations SET not_on_whatsapp = true WHERE id = $1', [m.conversation_id]);
  } else {
    await q(ctx, `UPDATE wa.messages SET status = $2, delivered_at = CASE WHEN $2 IN ('delivered','read') THEN coalesce(delivered_at, $3) ELSE delivered_at END, read_at = CASE WHEN $2 = 'read' THEN $3 ELSE read_at END WHERE id = $1`, [m.id, status, at]);
  }
  if (m.outbox_id) await updateMessageStatus(ctx, m.outbox_id, status, status === 'failed' ? `${error?.code ?? 'failed'}: ${error?.message ?? ''}` : null);
  return { ...m, status };
}

/**
 * Status poller (ChatSync gap G2), used while the webhook does not carry statuses: transactional messages at
 * 1 min, 10 min, 1 h and 24 h; marketing once at 24 h.
 */
export async function pollStatuses(opts: { now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const due = await withTx(SYSTEM, (ctx) => q(ctx, `SELECT m.id, m.number_id, m.provider_message_id, m.category, m.sent_at, m.status_checked_at FROM wa.messages m
    WHERE m.direction = 'out' AND m.status IN ('sent','delivered') AND m.provider_message_id IS NOT NULL AND m.sent_at > $1 LIMIT 500`, [new Date(now.getTime() - 26 * 3600_000)]), { now });
  const steps = [60_000, 600_000, 3600_000, 86_400_000];
  let checked = 0;
  for (const m of due) {
    const age = now.getTime() - new Date(m.sent_at).getTime();
    const lastAge = m.status_checked_at ? new Date(m.status_checked_at).getTime() - new Date(m.sent_at).getTime() : -1;
    const marks = m.category === 'marketing' ? [86_400_000] : steps;
    const step = [...marks].reverse().find((s) => age >= s);
    if (step === undefined || lastAge >= step) continue;
    await withTx(SYSTEM, async (ctx) => {
      const n = await getNumber(ctx, m.number_id);
      const s = await providerFor(n).messageStatus(numberRef(n), m.provider_message_id).catch(() => null);
      await q(ctx, 'UPDATE wa.messages SET status_checked_at = $2 WHERE id = $1', [m.id, now]);
      if (s) await applyStatus(ctx, n.id, m.provider_message_id, s.status, now, { code: s.status === 'failed' ? 'failed' : null, message: s.error ?? null });
    }, { now });
    checked++;
  }
  return { checked };
}
