import { one, q, requirePerm, SYSTEM, withTx, type Ctx } from '../context.ts';
import { AppError, forbidden, notFound } from '../errors.ts';
import { normalizePhone } from '../util.ts';
import { createCustomer } from '../services/customers.ts';
import { emit } from '../services/events.ts';
import { flags } from '../services/flags.ts';
import { setConsent } from '../services/messaging.ts';
import { addMessage, conversationFor, noteInbound, pauseBot, type Conversation } from './conversations.ts';
import { getNumber, numberRef, salonMode, setNumberQuality, type NumberRow } from './numbers.ts';
import { fakeWa, providerFor, type InboundEvent, type InboundMessage } from './providers/index.ts';
import { applyStatus, queueOutgoing } from './send.ts';
import { applyTemplateStatusEvent } from './templates.ts';

/**
 * Inbound side (spec §14, §22 G1): events from the webhook or the recovery poller are stored once (de-duplicated by
 * the provider's id), acknowledged fast, then processed in order.
 */
export type InboundContext = { ctx: Ctx; number: NumberRow; conv: Conversation; event: Extract<InboundEvent, { type: 'message' }>; text: string; buttonId: string | null; message: any };
type Handler = (a: InboundContext) => Promise<void>;
let handler: Handler | null = null;
/** The chatbot / AI / Mode A service replies register here (keeps this module free of bot code). */
export function setInboundHandler(h: Handler | null) { handler = h; }

export async function ingestEvents(ctx: Ctx, numberId: string, events: InboundEvent[], source: 'webhook' | 'poller' | 'simulator', businessId: string | null = null) {
  let accepted = 0;
  for (const e of events) {
    const phone = e.type === 'message' ? e.from : e.type === 'echo' ? e.to : null;
    const r = await q(ctx, `INSERT INTO wa.inbound_log (number_id, event_id, kind, phone, event, source, received_at, business_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (number_id, event_id) DO NOTHING RETURNING id`,
      [numberId, e.event_id, e.type, phone, JSON.stringify(e), source, ctx.now, businessId]);
    if (r.length) accepted++;
  }
  return { accepted, duplicates: events.length - accepted };
}

/**
 * Webhook entry point: verify the signature, store, acknowledge. Processing happens right after, asynchronously.
 * A body we cannot fully read is never lost: it is kept raw in wa.webhook_captures (and acknowledged with 200, so
 * the provider does not retry it forever); so is every body while the number is in capture mode.
 */
export async function receiveWebhook(numberId: string, rawBody: string, headers: Record<string, string>, now = new Date()) {
  return withTx(SYSTEM, async (ctx) => {
    const n = await one<NumberRow>(ctx, 'SELECT * FROM wa.numbers WHERE id = $1', [numberId]);
    if (!n) throw notFound('Number');
    const provider = providerFor(n);
    if (!provider.verifyWebhook(numberRef(n), rawBody, headers)) throw new AppError(401, 'bad_signature', 'Webhook signature check failed');
    const capture = (reason: string, events: number, unknown: string[] = []) => q(ctx,
      `INSERT INTO wa.webhook_captures (number_id, business_id, received_at, reason, body, content_type, events, unknown_fields) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [n.id, n.business_id, ctx.now, reason, rawBody.slice(0, 65536), headers['content-type'] ?? null, events, unknown]);
    let events: InboundEvent[];
    try { events = provider.parseWebhook(numberRef(n), rawBody); } catch {
      await capture('bad_payload', 0);
      return { accepted: 0, duplicates: 0, captured: 'bad_payload' };
    }
    let look = { unknown_fields: [] as string[], ignorable: false };
    try { look = provider.inspectWebhook?.(rawBody) ?? look; } catch { /* parse already succeeded */ }
    const reason = look.unknown_fields.length ? 'new_fields' : !events.length && !look.ignorable && rawBody.trim().length > 2 ? 'unrecognised'
      : n.capture_until && new Date(n.capture_until) > ctx.now ? 'capture' : null;
    if (reason) await capture(reason, events.length, look.unknown_fields);
    const r = await ingestEvents(ctx, n.id, events, 'webhook');
    return reason ? { ...r, captured: reason } : r;
  }, { now });
}

/** Keep every raw webhook body for a while (to see a provider's real payloads). Minutes 0 stops it. */
export async function setWebhookCapture(ctx: Ctx, numberId: string, minutes: number) {
  const num = await getNumber(ctx, numberId);
  if (num.business_id) requirePerm(ctx, num.business_id, 'flags.write'); else if (!ctx.actor.platform) throw forbidden();
  const n = await one(ctx, `UPDATE wa.numbers SET capture_until = $2 WHERE id = $1 RETURNING id, capture_until`, [numberId, minutes > 0 ? new Date(ctx.now.getTime() + Math.min(minutes, 7 * 1440) * 60_000) : null]);
  if (!n) throw notFound('WhatsApp number');
  return n;
}

/** Raw webhook bodies kept for a number, newest first; `parsed` shows what the adapter makes of each today. */
export async function listWebhookCaptures(ctx: Ctx, numberId: string, opts: { reason?: string; limit?: number } = {}) {
  const n = await getNumber(ctx, numberId);
  // raw bodies hold customer phones and names: owners / agency admins of that salon, or the platform
  if (n.business_id) requirePerm(ctx, n.business_id, 'flags.write'); else if (!ctx.actor.platform) throw forbidden();
  const rows = await q(ctx, `SELECT id, received_at, reason, body, content_type, events, unknown_fields FROM wa.webhook_captures WHERE number_id = $1 AND ($2::text IS NULL OR reason = $2)
    ORDER BY received_at DESC, id DESC LIMIT $3`, [numberId, opts.reason ?? null, Math.min(opts.limit ?? 50, 200)]);
  const provider = providerFor(n);
  return rows.map((r) => {
    let parsed: unknown;
    try { parsed = provider.parseWebhook(numberRef(n), r.body); } catch (e) { parsed = { error: (e as Error).message }; }
    let body: unknown = r.body;
    try { body = JSON.parse(r.body); } catch { /* keep text */ }
    return { ...r, body, parsed };
  });
}

export async function pruneWebhookCaptures(ctx: Ctx) {
  const r = await q(ctx, `DELETE FROM wa.webhook_captures WHERE received_at < $1::timestamptz - interval '14 days' RETURNING id`, [ctx.now]);
  return { pruned: r.length };
}

/** Recovery poller (G1 fallback): catches anything the webhook missed. Runs every few minutes, not seconds. */
export async function pollInbound(opts: { now?: Date; sinceMinutes?: number } = {}) {
  const now = opts.now ?? new Date();
  const numbers = await withTx(SYSTEM, (ctx) => q<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE status = 'connected'`), { now });
  let accepted = 0;
  for (const n of numbers) {
    try {
      const since = new Date(now.getTime() - (opts.sinceMinutes ?? 15) * 60_000);
      const events = await providerFor(n).pollInbound(numberRef(n), since);
      if (events.length) accepted += (await withTx(SYSTEM, (ctx) => ingestEvents(ctx, n.id, events, 'poller'), { now })).accepted;
    } catch (e) { console.error('[wa] poll failed', n.id, (e as Error).message); }
  }
  return { accepted };
}

/** Process stored events in arrival order (one transaction each; a failure is recorded, not retried forever). */
export async function processInbound(opts: { now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const rows = await withTx(SYSTEM, (ctx) => q(ctx, 'SELECT id FROM wa.inbound_log WHERE processed_at IS NULL ORDER BY id LIMIT $1', [opts.limit ?? 200]), { now });
  let done = 0, failed = 0;
  for (const { id } of rows) {
    try {
      await withTx(SYSTEM, async (ctx) => {
        const row = await one(ctx, 'SELECT * FROM wa.inbound_log WHERE id = $1 AND processed_at IS NULL FOR UPDATE SKIP LOCKED', [id]);
        if (!row) return;
        const bid = await handleEvent(ctx, row.number_id, row.event as InboundEvent);
        await q(ctx, 'UPDATE wa.inbound_log SET processed_at = $2, business_id = $3 WHERE id = $1', [id, ctx.now, bid ?? null]);
      }, { now });
      done++;
    } catch (e) {
      failed++;
      await withTx(SYSTEM, (ctx) => q(ctx, 'UPDATE wa.inbound_log SET processed_at = $2, error = $3 WHERE id = $1', [id, now, String((e as Error).stack ?? e).slice(0, 1000)]), { now });
      console.error('[wa] inbound event failed', id, (e as Error).message);
    }
  }
  return { processed: done, failed };
}

async function handleEvent(ctx: Ctx, numberId: string, e: InboundEvent): Promise<string | null> {
  const n = await getNumber(ctx, numberId);
  switch (e.type) {
    case 'status': {
      const m = await applyStatus(ctx, n.id, e.provider_message_id, e.status, new Date(e.at), { code: e.error_code ?? null, message: e.error ?? null });
      return m?.business_id ?? null;
    }
    case 'template_status': await applyTemplateStatusEvent(ctx, n.id, e); return n.business_id;
    case 'quality': await setNumberQuality(ctx, n.id, e.quality, e.tier ?? null); return n.business_id;
    case 'echo': return handleEcho(ctx, n, e);
    case 'message': return handleMessage(ctx, n, e);
  }
}

/** Coexistence echo: the owner replied from the WhatsApp Business app. Shown in the thread, pauses the bot, never triggers it. */
async function handleEcho(ctx: Ctx, n: NumberRow, e: Extract<InboundEvent, { type: 'echo' }>) {
  if (!n.business_id) return null;
  // providers that report every outgoing message (ChatSync's "outgoing message" webhook) include our own sends:
  // known by provider id, or still in flight (sent in the last 2 minutes, provider id not saved yet)
  const ours = await one(ctx, `SELECT m.id FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id
    WHERE m.number_id = $1 AND m.direction = 'out' AND (m.provider_message_id = $2
      OR (m.provider_message_id IS NULL AND c.phone = $3 AND m.source <> 'phone' AND m.status IN ('queued','sending')
        AND coalesce(m.next_attempt_at, m.created_at) BETWEEN $4::timestamptz - interval '10 minutes' AND $4::timestamptz))
    LIMIT 1`, [n.id, e.provider_message_id, e.to, ctx.now]);
  if (ours) return n.business_id;
  const conv = await conversationFor(ctx, n.business_id, e.to, n.id);
  await addMessage(ctx, { business_id: n.business_id, conversation_id: conv.id, number_id: n.id, direction: 'out', source: 'phone', body: e.body, status: 'sent', provider_message_id: e.provider_message_id, category: 'service', sent_by: { type: 'phone', name: 'Sent from phone' }, created_at: new Date(e.at) });
  const hours = Number((await flags(ctx, n.business_id))['whatsapp.handover_pause_hours'] ?? 12);
  await pauseBot(ctx, conv.id, hours, 'owner replied from the phone');
  await q(ctx, `UPDATE wa.conversations SET awaiting_reply_since = NULL, unread = 0, last_outbound_at = $2, first_response_at = coalesce(first_response_at, $2) WHERE id = $1`, [conv.id, new Date(e.at)]);
  return n.business_id;
}

const STOP_WORDS = /^\s*(stop|stop all|unsubscribe|opt ?out|band karo|band kar do|band kardo|mat bhejo|no more messages)\s*[.!]*\s*$/i;
const START_WORDS = /^\s*(start|subscribe|resume|unstop|opt ?in)\s*[.!]*\s*$/i;

export function messageText(m: InboundMessage): string {
  switch (m.kind) {
    case 'text': return m.text;
    case 'button': return m.title;
    case 'media': return m.caption ?? `[${m.media_type}]`;
    case 'location': return `[location ${m.latitude},${m.longitude}]`;
    case 'order': return `[order: ${m.items.length} item(s)]`;
    default: return `[${m.raw_type}]`;
  }
}

/**
 * Providers that pass a button tap on as plain text (ChatSync's flat webhook sends only the title) lose the button id.
 * Match the text to a button of our latest messages to this phone (last 24 h): interactive buttons give their id back;
 * template quick replies give the title as id, as Meta does.
 */
async function recoverButton(ctx: Ctx, numberId: string, phone: string, text: string): Promise<InboundMessage | null> {
  const t = text.trim().toLowerCase();
  if (!t || t.length > 25) return null;
  const rows = await q(ctx, `SELECT m.payload FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id
    WHERE m.number_id = $1 AND c.phone = $2 AND m.direction = 'out' AND m.created_at > $3::timestamptz - interval '24 hours'
    ORDER BY m.created_at DESC LIMIT 3`, [numberId, phone, ctx.now]);
  for (const r of rows) {
    const render = r.payload?.render;
    if (render?.kind === 'buttons') {
      const b = (render.buttons ?? []).find((x: any) => String(x.title).trim().toLowerCase() === t);
      if (b) return { kind: 'button', id: String(b.id), title: String(b.title) };
    }
    const key = r.payload?.template?.key;
    if (key) {
      const tpl = await one(ctx, `SELECT buttons FROM wa.templates WHERE key = $1 AND jsonb_path_exists(buttons, '$[*] ? (@.type == "quick_reply")') LIMIT 1`, [key]);
      const b = (tpl?.buttons ?? []).find((x: any) => x.type === 'quick_reply' && String(x.text).trim().toLowerCase() === t);
      if (b) return { kind: 'button', id: String(b.text), title: String(b.text) };
    }
  }
  return null;
}

async function handleMessage(ctx: Ctx, n: NumberRow, e: Extract<InboundEvent, { type: 'message' }>): Promise<string | null> {
  if (e.message.kind === 'text' && n.provider === 'chatsync') {
    const b = await recoverButton(ctx, n.id, e.from, e.message.text);
    if (b) e = { ...e, message: b };
  }
  let text = messageText(e.message);
  const buttonId = e.message.kind === 'button' ? e.message.id : null;
  let businessId = n.business_id;
  if (!businessId) {
    const routed = await routeShared(ctx, n, e, text);
    if (!routed) return null;
    businessId = routed.business_id;
    // the customer answered "which salon?": carry on with what they first asked
    if (routed.replay_text) text = routed.replay_text;
  }
  const conv = await conversationFor(ctx, businessId, e.from, n.id, e.name ?? null);
  const firstContact = !conv.last_inbound_at;
  const at = new Date(e.at);
  await noteInbound(ctx, conv, at > ctx.now ? ctx.now : at, { ad: !!e.referral && e.referral.source_type === 'ad' });
  if (n.provider === 'fake') fakeWa.noteInbound(n.id, e.from, ctx.now);
  if (e.referral && !conv.source) await q(ctx, `UPDATE wa.conversations SET source = $2, source_detail = $3 WHERE id = $1`, [conv.id, `ad:${e.referral.source_id ?? 'unknown'}`, JSON.stringify(e.referral)]);
  const message = await addMessage(ctx, { business_id: businessId, conversation_id: conv.id, number_id: n.id, direction: 'in', source: 'customer', kind: e.message.kind, body: text, payload: { message: e.message, referral: e.referral ?? null }, status: 'received', provider_message_id: e.event_id, reply_to_provider_id: e.reply_to ?? null, created_at: at > ctx.now ? ctx.now : at });
  if (!message) return businessId; // duplicate
  await emit(ctx, businessId, 'message.received', message.id, { conversation_id: conv.id, kind: e.message.kind });
  // safety net for two bots on one number (G5): pause the provider's own bot/AI for new contacts
  if (firstContact) await providerFor(n).pauseAutomation(numberRef(n), e.from).catch(() => {});
  if (conv.blocked) return businessId;
  // STOP / START work at any step and never reach the bot
  if (buttonId?.startsWith('act:stop_offers') || STOP_WORDS.test(text) || (e.message.kind === 'button' && /^stop offers$/i.test(e.message.title))) {
    await handleStop(ctx, n, businessId, conv, /stop all/i.test(text));
    return businessId;
  }
  if (START_WORDS.test(text)) { await handleStart(ctx, businessId, conv); return businessId; }
  if (buttonId?.startsWith('act:stopscope_')) { await stopScope(ctx, n, businessId, conv, buttonId); return businessId; }
  if (handler) await handler({ ctx, number: n, conv: (await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE id = $1', [conv.id]))!, event: e, text, buttonId, message });
  return businessId;
}

export async function ensureCustomer(ctx: Ctx, businessId: string, conv: Conversation, source = 'whatsapp') {
  if (conv.customer_id) return conv.customer_id;
  const c = await createCustomer(ctx, businessId, { name: conv.name || 'WhatsApp contact', phone: conv.phone, source, force: true } as any);
  await q(ctx, 'UPDATE wa.conversations SET customer_id = $2 WHERE id = $1', [conv.id, c.id]);
  conv.customer_id = c.id;
  return c.id as string;
}

async function handleStop(ctx: Ctx, n: NumberRow, businessId: string, conv: Conversation, all: boolean) {
  const cid = await ensureCustomer(ctx, businessId, conv);
  await setConsent(ctx, businessId, cid, 'opted_out', 'whatsapp_stop');
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [businessId]);
  // Mode A: consent is per salon; ask whether to stop the other salons on this shared number too
  const others = n.mode === 'A' ? await otherSalonsOnShared(ctx, n, conv.phone, businessId) : [];
  if (all && others.length) { for (const o of others) await optOutPhone(ctx, o, conv.phone); }
  if (others.length && !all) {
    await q(ctx, `INSERT INTO wa.shared_routing (number_id, phone, options, purpose, created_at) VALUES ($1,$2,$3,'stop_scope',$4) ON CONFLICT (number_id, phone) DO UPDATE SET options = EXCLUDED.options, purpose = 'stop_scope', created_at = EXCLUDED.created_at`, [n.id, conv.phone, others, ctx.now]);
    await queueOutgoing(ctx, { business_id: businessId, conversation: conv, source: 'system', type: 'service_reply', raw: true,
      render: { kind: 'buttons', body: `${b?.name}: you will not get any more WhatsApp messages from ${b?.name}. Reply START to subscribe again.\n\nThis number also sends messages for other salons you visit. Stop those too?`, buttons: [{ id: 'act:stopscope_one', title: `Only ${b?.name}`.slice(0, 20) }, { id: 'act:stopscope_all', title: 'All salons' }] } });
  } else {
    await queueOutgoing(ctx, { business_id: businessId, conversation: conv, source: 'system', type: 'service_reply', render: { kind: 'text', body: `You will not get any more WhatsApp messages from ${b?.name}${all && others.length ? ' or the other salons on this number' : ''}. Reply START to subscribe again.` } });
  }
}

async function stopScope(ctx: Ctx, n: NumberRow, businessId: string, conv: Conversation, buttonId: string) {
  const pending = await one(ctx, `SELECT * FROM wa.shared_routing WHERE number_id = $1 AND phone = $2 AND purpose = 'stop_scope'`, [n.id, conv.phone]);
  await q(ctx, `DELETE FROM wa.shared_routing WHERE number_id = $1 AND phone = $2 AND purpose = 'stop_scope'`, [n.id, conv.phone]);
  if (buttonId.startsWith('act:stopscope_all') && pending) for (const o of pending.options) await optOutPhone(ctx, o, conv.phone);
  await queueOutgoing(ctx, { business_id: businessId, conversation: conv, source: 'system', type: 'service_reply', render: { kind: 'text', body: buttonId.startsWith('act:stopscope_all') ? 'Done: messages from all salons on this number are stopped. Reply START to any of them to subscribe again.' : 'Done: only this salon is stopped.' } });
}

/** A plain STOP on the shared number with no answer in 24 hours stops all salons (spec §27). */
export async function expireStopScopes(ctx: Ctx) {
  const rows = await q(ctx, `DELETE FROM wa.shared_routing WHERE purpose = 'stop_scope' AND created_at < $1 RETURNING *`, [new Date(ctx.now.getTime() - 86400000)]);
  for (const r of rows) for (const o of r.options) await optOutPhone(ctx, o, r.phone);
  return rows.length;
}

async function optOutPhone(ctx: Ctx, businessId: string, phone: string) {
  const c = await one(ctx, `SELECT id FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL`, [businessId, phone]);
  if (c) await setConsent(ctx, businessId, c.id, 'opted_out', 'whatsapp_stop_all');
}

async function handleStart(ctx: Ctx, businessId: string, conv: Conversation) {
  const cid = await ensureCustomer(ctx, businessId, conv);
  await setConsent(ctx, businessId, cid, 'opted_in', 'whatsapp_start');
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [businessId]);
  await queueOutgoing(ctx, { business_id: businessId, conversation: conv, source: 'system', type: 'service_reply', render: { kind: 'text', body: `Welcome back! You will get updates and offers from ${b?.name} on WhatsApp again. Reply STOP any time.` } });
}

/** Salons using this shared number that know this phone. */
async function otherSalonsOnShared(ctx: Ctx, n: NumberRow, phone: string, except: string | null) {
  const rows = await q(ctx, `SELECT DISTINCT c.business_id FROM customers c JOIN businesses b ON b.id = c.business_id
    WHERE c.phone = $1 AND c.merged_into IS NULL AND b.status = 'active' AND c.business_id IS DISTINCT FROM $2`, [phone, except]);
  const out: string[] = [];
  for (const r of rows) if ((await flags(ctx, r.business_id))['messaging.whatsapp_mode'] !== 'own') out.push(r.business_id);
  return out;
}

/**
 * Mode A routing (spec §6.9): which salon did the customer mean?
 *  1. the salon of the message they replied to;
 *  2. the salon of their most recent outbound message in the last 30 days;
 *  3. otherwise ask, with the salons they belong to (numbered, because only 3 buttons are allowed).
 */
export async function routeShared(ctx: Ctx, n: NumberRow, e: Extract<InboundEvent, { type: 'message' }>, text: string): Promise<{ business_id: string; replay_text?: string | null } | null> {
  const phone = normalizePhone(e.from) ?? e.from;
  if (e.reply_to) {
    const m = await one(ctx, 'SELECT business_id FROM wa.messages WHERE number_id = $1 AND provider_message_id = $2', [n.id, e.reply_to]);
    if (m) return { business_id: m.business_id };
  }
  // "LOGIN 4821 <salon>" from the customer app's Login with WhatsApp button
  const login = text.match(/^\s*login\s*(\d{4})\b/i);
  if (login) {
    const cands = await q(ctx, `SELECT i.business_id, b.name FROM wa.login_intents i JOIN businesses b ON b.id = i.business_id WHERE i.code = $1 AND i.status = 'waiting' AND i.expires_at > $2`, [login[1], ctx.now]);
    const hit = cands.length === 1 ? cands[0] : cands.find((c) => text.toLowerCase().includes(String(c.name).toLowerCase()));
    if (hit) return { business_id: hit.business_id };
  }
  const pending = await one(ctx, `SELECT * FROM wa.shared_routing WHERE number_id = $1 AND phone = $2 AND purpose = 'route'`, [n.id, phone]);
  if (pending) {
    const pick = Number((text.match(/^\s*(\d{1,2})\b/) ?? [])[1]);
    const chosen = pick >= 1 && pick <= pending.options.length ? pending.options[pick - 1] : (e.message.kind === 'button' && e.message.id.startsWith('route:') ? e.message.id.slice(6) : null);
    if (chosen && pending.options.includes(chosen)) {
      await q(ctx, `DELETE FROM wa.shared_routing WHERE number_id = $1 AND phone = $2 AND purpose = 'route'`, [n.id, phone]);
      return { business_id: chosen, replay_text: pending.pending_text };
    }
  }
  // a tagged chat link naming the salon ("(ref:website@glamour-studio)"): a new customer reaches the right salon
  const tagged = (await import('./chatlinks.ts')).parseRef(text).salon;
  if (tagged) {
    const b = await one(ctx, `SELECT id FROM businesses WHERE slug = $1 AND status = 'active'`, [tagged]);
    if (b && (await salonMode(ctx, b.id)) === 'A') return { business_id: b.id };
  }
  // the owner of a Mode A salon writing to the shared number (owner assistant, approvals)
  const owned = await q(ctx, `SELECT id FROM businesses WHERE status = 'active' AND profile->>'owner_phone' IS NOT NULL AND regexp_replace(profile->>'owner_phone', '\\D', '', 'g') LIKE '%' || right($1, 10)`, [phone]);
  if (owned.length === 1) return { business_id: owned[0].id };
  const recent = await one(ctx, `SELECT m.business_id FROM wa.messages m WHERE m.number_id = $1 AND m.direction = 'out' AND m.created_at > $2
    AND m.conversation_id IN (SELECT id FROM wa.conversations WHERE phone = $3) ORDER BY m.created_at DESC LIMIT 1`, [n.id, new Date(ctx.now.getTime() - 30 * 86400000), phone]);
  if (recent) return { business_id: recent.business_id };
  const salons = await otherSalonsOnShared(ctx, n, phone, null);
  if (salons.length === 1) return { business_id: salons[0] };
  if (salons.length === 0) {
    await emit(ctx, null, 'wa.unroutable', null, { number_id: n.id, phone_last4: phone.slice(-4) }, null);
    return null;
  }
  const names = await q(ctx, 'SELECT id, name FROM businesses WHERE id = ANY($1) ORDER BY name', [salons]);
  await q(ctx, `INSERT INTO wa.shared_routing (number_id, phone, options, pending_text, purpose, created_at) VALUES ($1,$2,$3,$4,'route',$5)
    ON CONFLICT (number_id, phone) DO UPDATE SET options = EXCLUDED.options, pending_text = EXCLUDED.pending_text, purpose = 'route', created_at = EXCLUDED.created_at`, [n.id, phone, names.map((x) => x.id), text, ctx.now]);
  // ask in the first salon's conversation (the question names every salon)
  const conv = await conversationFor(ctx, names[0].id, phone, n.id, e.name ?? null);
  if (n.provider === 'fake') fakeWa.noteInbound(n.id, phone, ctx.now);
  await noteInbound(ctx, conv, ctx.now);
  await queueOutgoing(ctx, { business_id: names[0].id, conversation: conv, source: 'system', type: 'service_reply', raw: true,
    render: names.length <= 3
      ? { kind: 'buttons', body: 'Hi! This number sends messages for several salons. Which one is this about?', buttons: names.map((x) => ({ id: `route:${x.id}`, title: String(x.name).slice(0, 20) })) }
      : { kind: 'text', body: `Hi! This number sends messages for several salons. Which one is this about? Reply with the number:\n${names.map((x, i) => `${i + 1}. ${x.name}`).join('\n')}` } });
  return null;
}
