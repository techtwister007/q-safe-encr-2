import crypto from 'node:crypto';
import { e164, ProviderError, providerPhone, type AccountInfo, type CreatedTemplate, type InboundEvent, type InboundMessage, type NumberRef, type OutgoingMessage, type ProviderErrorCode, type TemplateSpec, type TemplateStatus, type WhatsAppProvider } from './types.ts';

/**
 * ChatSync adapter (spec §22), written against https://developer.chatsyncs.com.
 *
 * Traps handled here:
 *  - failures come back as HTTP 200 with `status: "0"` (or `false`), so the body is always read;
 *  - "not found" can come back as `status: "1"` (Catalog Sync, Subscriber Get), so the message is checked too;
 *  - Order Status Change answers the boolean `false`;
 *  - a missing key redirects to an HTML login page unless `Accept: application/json` is sent;
 *  - `offset` is a page number starting at 1;
 *  - Bot Template Get returns `template_json`, which can contain the WhatsApp access token: it is dropped at once;
 *  - at most 3 reply buttons, titles up to 20 characters; templates with media headers cannot be sent by API.
 *
 * The API key is read from the environment variable named by the number's `api_key_ref`. It is never stored in
 * the database and never logged.
 */
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export const CHATSYNC_BASE = () => process.env.CHATSYNC_BASE_URL ?? 'https://platform.chatsyncs.com/api/v1';

export function mapChatSyncError(message: string, httpStatus = 200): ProviderErrorCode {
  const m = message.toLowerCase();
  if (httpStatus === 401 || m.includes('unauthenticated') || m.includes('not allowed to access this endpoint') || m.includes('api token field is required')
    || m.includes('whatsapp account not found') || m.includes('no business account exists')) return 'auth'; // number not connected on ChatSync (seen live)
  if (httpStatus === 429 || m.includes('too many') || m.includes('rate limit')) return 'rate_limited';
  if (httpStatus >= 500) return 'temporary';
  if (m.includes('outside 24 hour window') || m.includes('24 hour window')) return 'window_closed';
  if (m.includes('healthy ecosystem') || m.includes('131049')) return 'marketing_refused';
  if (m.includes('not a valid whatsapp') || m.includes('not on whatsapp') || m.includes('131026') || m.includes('invalid phone') || m.includes('recipient phone number not in allowed list')) return 'not_on_whatsapp';
  if (m.includes('template not found') || m.includes('message template not found')) return 'template_not_found';
  if (m.includes('paused') || m.includes('disabled')) return 'template_paused';
  if (m.includes('timeout') || m.includes('try again')) return 'temporary';
  return 'invalid_request';
}

/** Template text in ChatSync's placeholder syntax: our {{var}} becomes #!var!#. */
export const toChatSyncPlaceholders = (s: string) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, v) => `#!${v}!#`);

export class ChatSyncProvider implements WhatsAppProvider {
  readonly name = 'chatsync';
  constructor(private fetcher: Fetcher = fetch, private env: NodeJS.ProcessEnv = process.env) {}

  private key(number: NumberRef): string {
    const k = number.api_key_ref ? this.env[number.api_key_ref] : undefined;
    if (!k) throw new ProviderError('auth', `ChatSync API key not configured (set the environment variable named in api_key_ref${number.api_key_ref ? `: ${number.api_key_ref}` : ''})`);
    return k;
  }

  /** One API call. `as`: form (default), json, multipart or GET query. Returns the parsed body when status is "1". */
  async call(number: NumberRef, path: string, params: Record<string, unknown>, as: 'form' | 'json' | 'multipart' | 'get' = 'form'): Promise<any> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.key(number)}`, accept: 'application/json' };
    let url = `${CHATSYNC_BASE()}${path}`;
    let body: BodyInit | undefined;
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null));
    if (as === 'get') url += `?${new URLSearchParams(Object.entries(clean).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))}`;
    else if (as === 'json') { headers['content-type'] = 'application/json'; body = JSON.stringify(clean); }
    else if (as === 'multipart') {
      const fd = new FormData();
      for (const [k, v] of Object.entries(clean)) { if (v instanceof File) fd.append(k, v, v.name); else fd.append(k, String(v)); }
      body = fd;
    } else {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(Object.entries(clean).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    }
    let res: Response;
    try {
      res = await this.fetcher(url, { method: as === 'get' ? 'GET' : 'POST', headers, body, redirect: 'manual' });
    } catch (e) {
      throw new ProviderError('temporary', `ChatSync unreachable: ${(e as Error).message}`);
    }
    if (res.status >= 300 && res.status < 400) throw new ProviderError('auth', 'ChatSync redirected to its login page: the API key is missing');
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch {
      throw new ProviderError(res.status >= 500 ? 'temporary' : 'auth', `ChatSync answered with a non-JSON page (HTTP ${res.status})`);
    }
    if (res.status === 401) throw new ProviderError('auth', json?.message ?? 'Unauthenticated.');
    if (res.status >= 400) throw new ProviderError(mapChatSyncError(String(json?.message ?? ''), res.status), String(json?.message ?? `HTTP ${res.status}`), safeRaw(json));
    const ok = json?.status === '1' || json?.status === 1 || json?.status === true;
    if (!ok) {
      const msg = typeof json?.message === 'string' ? json.message : JSON.stringify(json?.message ?? json);
      throw new ProviderError(mapChatSyncError(msg), msg, safeRaw(json));
    }
    return json;
  }

  async send(number: NumberRef, msg: OutgoingMessage) {
    const base = { phone_number_id: number.phone_number_id, phone_number: providerPhone(msg.to) };
    let r: any;
    if (msg.kind === 'text') r = await this.call(number, '/whatsapp/send', { ...base, message: msg.body });
    else if (msg.kind === 'buttons') {
      if (!msg.buttons.length || msg.buttons.length > 3) throw new ProviderError('invalid_request', 'ChatSync allows 1 to 3 reply buttons');
      const buttons = msg.buttons.map((b) => ({ id: b.id, title: b.title.slice(0, 20) }));
      r = await this.call(number, '/whatsapp/send/interactive-buttons', { ...base, message: msg.body, buttons: JSON.stringify(buttons), button_header_text: msg.header ?? undefined });
    } else if (msg.kind === 'template') {
      const vars: Record<string, string> = {};
      for (const v of msg.template.variables) {
        if (v.value === '' || v.value == null) throw new ProviderError('invalid_request', `Template variable ${v.name} is empty (ChatSync would send "-")`);
        if (v.button && /\s/.test(v.value)) throw new ProviderError('invalid_request', `URL button variable ${v.name} cannot contain spaces`);
        vars[`templateVariable-${v.name}-${v.position}`] = v.value;
      }
      r = await this.call(number, '/whatsapp/send/template', { ...base, template_id: msg.template.provider_id, ...vars, ...(msg.template.quick_reply_ids?.length ? { template_quick_reply_button_values: JSON.stringify(msg.template.quick_reply_ids) } : {}) });
    } else if (msg.kind === 'media') {
      if (msg.media_type === 'document' && !msg.filename) throw new ProviderError('invalid_request', 'media_name is required when media_type is document');
      r = await this.call(number, '/whatsapp/send/file', { ...base, media_type: msg.media_type, media_url: msg.url, media_id: msg.media_id, media_name: msg.media_type === 'document' ? msg.filename : undefined, caption: msg.caption });
    } else if (msg.kind === 'location') {
      // no location endpoint is documented: send a maps link as text instead
      r = await this.call(number, '/whatsapp/send', { ...base, message: `${msg.name ?? 'Our location'}${msg.address ? `\n${msg.address}` : ''}\nhttps://maps.google.com/?q=${msg.latitude},${msg.longitude}` });
    } else throw new ProviderError('unsupported', 'Unknown message kind');
    const id = r.wa_message_id ?? r.data?.wa_message_id ?? r.message_id;
    if (!id) throw new ProviderError('temporary', 'ChatSync accepted the message but returned no wa_message_id');
    return { provider_message_id: String(id) };
  }

  async messageStatus(number: NumberRef, providerMessageId: string) {
    const r = await this.call(number, '/whatsapp/get/message-status', { wa_message_id: providerMessageId }, 'get');
    const m = r.message;
    if (!m || typeof m !== 'object') return null;
    const s = String(m.message_status ?? '').toLowerCase();
    if (!['sent', 'delivered', 'read', 'failed'].includes(s)) return null;
    return { status: s as 'sent' | 'delivered' | 'read' | 'failed', error: m.failed_reason ?? null };
  }

  async uploadMedia(number: NumberRef, file: { filename: string; mime: string; data: Buffer }) {
    const blob = new File([new Uint8Array(file.data)], file.filename, { type: file.mime });
    const r = await this.call(number, '/whatsapp/upload/media', { phone_number_id: number.phone_number_id, file: blob }, 'multipart');
    const d = r.data ?? r;
    return { media_id: String(d.media_id), media_type: String(d.media_type ?? file.mime.split('/')[0]), media_name: d.media_name ?? null };
  }

  async createTemplate(number: NumberRef, spec: TemplateSpec): Promise<CreatedTemplate> {
    if (!/^[a-z0-9_]+$/.test(spec.name)) throw new ProviderError('invalid_request', 'Template names use lowercase letters, numbers and underscores');
    const buttons = (spec.buttons ?? []).map((b) => b.type === 'url' ? { type: 'url', text: b.text, url: toChatSyncPlaceholders(b.url ?? '') }
      : b.type === 'phone' ? { type: 'phone_number', text: b.text, phone_number: b.phone }
      : b.type === 'copy_code' ? { type: 'copy_code', code: `#!${b.code_var ?? 'code'}!#` }
      : { type: 'quick_reply', text: b.text });
    const r = await this.call(number, '/whatsapp/template/create', {
      phone_number_id: number.phone_number_id, name: spec.name, category: spec.category, language: spec.language,
      ...(spec.header_text ? { header: { type: 'text', text: toChatSyncPlaceholders(spec.header_text) } } : {}),
      body_text: toChatSyncPlaceholders(spec.body), ...(spec.footer ? { footer_text: spec.footer } : {}), ...(buttons.length ? { buttons } : {}),
    }, 'json');
    const d = r.data ?? {};
    const map = d.variable_map ?? {};
    const order: string[] = [];
    for (const part of ['header', 'body', 'button']) for (const [, v] of Object.entries(map[part] ?? {}).sort(([a], [b]) => Number(a) - Number(b))) order.push(String(v).replace(/^#!?|!?#$/g, ''));
    return { provider_id: String(d.id), meta_id: d.template_id ? String(d.template_id) : null, status: 'SUBMITTED', variable_order: order };
  }

  async templateStatus(number: NumberRef, metaId: string): Promise<TemplateStatus> {
    const r = await this.call(number, '/whatsapp/template/status', { phone_number_id: number.phone_number_id, template_id: metaId }, 'get');
    const d = r.data ?? {};
    const reason = d.rejected_reason && d.rejected_reason !== 'NONE' ? String(d.rejected_reason) : null;
    const score = String(d.quality_score?.score ?? 'UNKNOWN').toUpperCase();
    return { status: String(d.status ?? 'PENDING').toUpperCase() as TemplateStatus['status'], quality: (['GREEN', 'YELLOW', 'RED'].includes(score) ? score : 'UNKNOWN') as TemplateStatus['quality'], rejected_reason: reason };
  }

  async listTemplates(number: NumberRef) {
    const r = await this.call(number, '/whatsapp/get/template/list', { phone_number_id: number.phone_number_id }, 'get');
    const rows = Array.isArray(r.message) ? r.message : [];
    // template_json can carry the WhatsApp access token: never keep it
    return rows.map((t: any) => ({ provider_id: String(t.id), meta_id: t.template_id ? String(t.template_id) : null, name: String(t.template_name ?? t.name ?? ''), status: String(t.status ?? '') }));
  }

  async pauseAutomation(number: NumberRef, phone: string) {
    await this.call(number, '/whatsapp/subscriber/chat/automation-status', { phone_number_id: number.phone_number_id, phone_number: providerPhone(phone), bot_status: '0', ai_agent_status: '0' });
  }

  /**
   * Recovery poller (gap G1): subscribers ordered by latest message, then page 1 of each changed conversation.
   * Subscriber rows (Developer API "Subscriber Get"): subscriber_id, chat_id (the phone in digits, or "BD.…" for a
   * contact without a phone, which we skip), first_name, last_name, created_at, labels… and no last-message time.
   * So the walk stops at the first row older than `since` when a time is present, else after 3 conversations in a
   * row with nothing new (the list is ordered by latest message).
   */
  async pollInbound(number: NumberRef, since: Date): Promise<InboundEvent[]> {
    const out: InboundEvent[] = [];
    let quiet = 0;
    for (let page = 1; page <= 5; page++) {
      const r = await this.call(number, '/whatsapp/subscriber/list', { phone_number_id: number.phone_number_id, limit: '50', offset: String(page), orderBy: '1' }, 'get');
      const subs = Array.isArray(r.message) ? r.message : [];
      let older = false;
      for (const s of subs) {
        const lastAt = s.last_message_at ?? s.last_conversation_at;
        if (lastAt && new Date(lastAt) < since) { older = true; break; }
        const phone = String(s.chat_id ?? s.phone_number ?? '').replace(/^\+/, '');
        if (!/^\d{8,15}$/.test(phone)) continue;
        let found = false;
        const conv = await this.call(number, '/whatsapp/get/conversation', { phone_number_id: number.phone_number_id, phone_number: phone, limit: '20', offset: '1' }, 'get');
        for (const row of Array.isArray(conv.message) ? conv.message : []) {
          if (row.sender !== 'user') continue;
          let content: any = row.message_content;
          try { content = typeof content === 'string' ? JSON.parse(content) : content; } catch { continue; }
          const evs = parseMetaWebhook(content).filter((e) => e.type === 'message' && new Date(e.at) >= since);
          if (evs.length) found = true;
          out.push(...evs);
        }
        quiet = found ? 0 : quiet + 1;
        if (!lastAt && quiet >= 3) { older = true; break; }
      }
      if (older || subs.length < 50 || r.nextOffset == null) break;
    }
    return out;
  }

  async catalogSync(number: NumberRef, catalogId: string) {
    const r = await this.call(number, '/whatsapp/catalog/sync', { whatsapp_catalog_id: catalogId });
    const msg = String(r.message ?? '');
    // "Catalog not found" arrives with status "1"
    if (/not found/i.test(msg)) throw new ProviderError('invalid_request', msg);
    return { ok: true, message: msg };
  }

  async catalogOrders(number: NumberRef, catalogId?: string | null) {
    const r = await this.call(number, '/whatsapp/catalog/order/list', { whatsapp_catalog_id: catalogId ?? undefined }, 'get');
    const rows = Array.isArray(r.message) ? r.message : [];
    return rows.map((o: any) => ({
      order_id: String(o.order_unique_id ?? o.id), phone: e164(String(o.phone_number ?? o.subscriber_id ?? '')),
      items: (o.products ?? o.items ?? []).map((i: any) => ({ retailer_id: String(i.product_retailer_id ?? i.retailer_id ?? i.id), quantity: Number(i.quantity ?? 1), price_paise: Math.round(Number(i.item_price ?? i.price ?? 0) * 100) })),
      at: String(o.created_at ?? new Date().toISOString()),
    }));
  }

  async updateOrderStatus(number: NumberRef, orderId: string, status: 'Approved' | 'Completed' | 'Shipped' | 'Delivered' | 'Refunded') {
    try {
      await this.call(number, '/whatsapp/catalog/order/status-change', { order_unique_id: orderId, cart_status: status });
    } catch (e) {
      // this endpoint answers `false` (a boolean) for an unknown order
      if (e instanceof ProviderError) throw e;
      throw new ProviderError('invalid_request', 'Order not found');
    }
  }

  async markConversation(number: NumberRef, phone: string, action: 'resolved' | 'reopen' | 'archived' | 'unarchived' | 'blocked' | 'unblocked') {
    await this.call(number, '/whatsapp/subscriber/chat/mark-conversation', { phone_number_id: number.phone_number_id, phone_number: providerPhone(phone), action });
  }

  async accountInfo(number: NumberRef): Promise<AccountInfo> {
    const r = await this.call(number, '/user/myInfo', {}, 'get');
    const m = r.message ?? r.data ?? {};
    const bots = m.whatsapp_bots_details ?? [];
    const num = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
    // live shape (checked 2026-12-05): bot_subscriber_data {limit, count}, message_credit_data {limit: number | "unlimited", used}
    const subs = m.bot_subscriber_data ?? {}, credits = m.message_credit_data ?? {};
    const creditLimit = num(credits.limit), creditUsed = num(credits.used) ?? 0;
    return {
      subscribers_used: num(subs.count ?? m.subscriber_used), subscribers_limit: num(subs.limit ?? m.subscriber_limit),
      credits_left: creditLimit != null ? Math.max(0, creditLimit - creditUsed) : num(m.message_credit_left),
      numbers: (Array.isArray(bots) ? bots : []).map((b: any) => ({ phone_number_id: String(b.phone_number_id), phone: String(b.display_phone_number ?? b.phone_number ?? '') })),
      plan: m.package_name ?? null, expires_at: m.expired_date ? csTime(m.expired_date) : null,
    };
  }

  /**
   * Webhook authentication. ChatSync's bot webhooks (Bot Settings → Webhook) are not signed and have no secret or
   * custom-header setting (help.chatsyncs.com/docs/webhooks, checked 2026-12-05). So the URL itself carries a secret:
   * `/api/v1/wa/webhooks/{number_id}/{token}` (or `?token=`), compared in constant time with the value of the env var
   * named by the number's `webhook_secret_ref`. If ChatSync later signs requests, an HMAC-SHA256 of the raw body in
   * `x-chatsync-signature` (hex) or `x-hub-signature-256: sha256=<hex>` is accepted too. No secret: nothing accepted.
   */
  verifyWebhook(number: NumberRef, rawBody: string, headers: Record<string, string>) {
    const secret = number.webhook_secret_ref ? this.env[number.webhook_secret_ref] : undefined;
    if (!secret) return false;
    const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
    const urlToken = headers['x-vs-url-token'] ?? '';
    if (urlToken && same(urlToken, secret)) return true;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const got = (headers['x-chatsync-signature'] ?? headers['x-hub-signature-256'] ?? '').replace(/^sha256=/, '');
    return !!got && same(got, expected);
  }

  inspectWebhook(rawBody: string) {
    const body = JSON.parse(rawBody);
    const items: any[] = (Array.isArray(body) ? body : [body]).filter((x) => x && typeof x === 'object');
    const unknown = new Set<string>();
    for (const it of items) if (!it.entry) for (const k of Object.keys(it)) if (!CHATSYNC_FIELDS.has(k)) unknown.add(k);
    const ignorable = items.length > 0 && items.every((it) => it.event || it.action || (it.chat_id != null && !/^\+?\d{8,15}$/.test(String(it.chat_id))));
    return { unknown_fields: [...unknown].sort(), ignorable };
  }

  /** ChatSync's own flat payloads (one object or an array of them); Meta-shaped bodies are understood as well. */
  parseWebhook(_number: NumberRef, rawBody: string): InboundEvent[] {
    const body = JSON.parse(rawBody);
    return (Array.isArray(body) ? body : [body]).flatMap((item: any) => (item?.entry ? parseMetaWebhook(item) : parseChatSyncEvent(item)));
  }
}

/** Every field ChatSync documents on its bot webhooks; anything else means a shape we have not seen (kept raw). */
const CHATSYNC_FIELDS = new Set(['whatsapp_bot_name', 'whatsapp_bot_id', 'whatsapp_bot_username', 'subscriber_id', 'wa_message_id', 'label_names', 'first_name', 'last_name',
  'email', 'gender', 'chat_id', 'created_at', 'assigned_agent_id', 'assigned_agent', 'bot_reply_label', 'ai_reply_label', 'custom_fields', 'user_message',
  'webhook_type', 'message_status', 'status_time', 'failed_reason', 'event', 'action', 'action_status', 'agent_name', 'changed_at', 'object']);

/** ChatSync times ("2026-08-20 02:15:05") are in the account's local time: Indian accounts, so IST unless a zone is given. */
function csTime(v: unknown): string {
  if (!v) return new Date().toISOString();
  const s = String(v).trim();
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}+05:30`);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/**
 * One ChatSync bot-webhook event (help.chatsyncs.com/docs/webhooks, /docs/webhook-message-status-events). All carry
 * whatsapp_bot_id, subscriber_id, chat_id (phone digits, or "BD.…" without a phone), first_name, wa_message_id.
 * - message status change: webhook_type "message_status_change", message_status, status_time, failed_reason;
 * - conversation status change: event "conversation.*", action (resolved/reopen/archived/blocked…): not used;
 * - incoming message: user_message (text only: a button tap arrives as its title, matched back to the button later);
 * - outgoing message: the same fields without user_message. The text is not included. Ours are recognised by
 *   wa_message_id; anything else was sent from the ChatSync inbox or the phone and is treated like an echo.
 */
export function parseChatSyncEvent(e: any): InboundEvent[] {
  if (!e || typeof e !== 'object') return [];
  const id = String(e.wa_message_id ?? '');
  const chat = String(e.chat_id ?? '').replace(/^\+/, '');
  const phone = /^\d{8,15}$/.test(chat) ? e164(chat) : null;
  if (e.webhook_type === 'message_status_change') {
    const status = String(e.message_status ?? '').toLowerCase();
    if (!id || !['sent', 'delivered', 'read', 'failed'].includes(status)) return [];
    const reason = e.failed_reason ? String(e.failed_reason) : null;
    const code: ProviderErrorCode | null = status !== 'failed' ? null : !reason ? 'invalid_request'
      : /131049|healthy ecosystem|marketing/i.test(reason) ? 'marketing_refused' : /131026|undeliverable|not.*whatsapp/i.test(reason) ? 'not_on_whatsapp'
      : /131047|24.hour|re-?engagement/i.test(reason) ? 'window_closed' : /131056|130429|rate|throughput/i.test(reason) ? 'rate_limited' : mapChatSyncError(reason);
    return [{ type: 'status', event_id: `st:${id}:${status}`, provider_message_id: id, status: status as any, at: csTime(e.status_time), error_code: code, error: reason }];
  }
  if (e.event || e.action) return [];
  if (!phone || !id) return [];
  if (e.user_message != null) {
    const name = [e.first_name, e.last_name].filter(Boolean).join(' ').trim() || null;
    return [{ type: 'message', event_id: id, from: phone, name, at: csTime(e.status_time ?? e.created_at), message: { kind: 'text', text: String(e.user_message) }, reply_to: null, referral: null }];
  }
  return [{ type: 'echo', event_id: `echo:${id}`, to: phone, at: csTime(e.status_time ?? e.created_at), body: '(sent from the ChatSync inbox or the phone; text not shared by ChatSync)', provider_message_id: id }];
}

function safeRaw(json: any) {
  if (!json || typeof json !== 'object') return json;
  const { template_json: _drop, ...rest } = json;
  return rest;
}

const ts = (v: unknown) => (v ? new Date(Number(v) * 1000).toISOString() : new Date().toISOString());

/** Meta Cloud API webhook → normalised events (messages, statuses, coexistence echoes, template status, quality). */
export function parseMetaWebhook(body: any): InboundEvent[] {
  const out: InboundEvent[] = [];
  const changes = (body?.entry ?? []).flatMap((e: any) => e.changes ?? []);
  if (!changes.length && body?.messages) changes.push({ field: 'messages', value: body });
  for (const ch of changes) {
    const v = ch.value ?? {};
    if (ch.field === 'message_template_status_update') {
      out.push({ type: 'template_status', event_id: `tpl:${v.message_template_id}:${v.event}:${body?.entry?.[0]?.time ?? ''}`, template_name: v.message_template_name, meta_id: v.message_template_id ? String(v.message_template_id) : null, status: String(v.event ?? '').toUpperCase() as any, reason: v.reason && v.reason !== 'NONE' ? v.reason : null, at: new Date().toISOString() });
      continue;
    }
    if (ch.field === 'phone_number_quality_update') {
      const q = String(v.current_limit ? (v.event === 'DOWNGRADE' ? 'YELLOW' : 'GREEN') : 'UNKNOWN');
      out.push({ type: 'quality', event_id: `q:${v.display_phone_number}:${v.event}:${body?.entry?.[0]?.time ?? Date.now()}`, quality: (v.quality ?? q) as any, tier: v.current_limit ?? null, at: new Date().toISOString() });
      continue;
    }
    const names = new Map<string, string>((v.contacts ?? []).map((c: any) => [String(c.wa_id), c.profile?.name ?? null]));
    for (const m of v.messages ?? []) {
      const message = metaMessage(m);
      out.push({ type: 'message', event_id: String(m.id), from: e164(String(m.from)), name: names.get(String(m.from)) ?? null, at: ts(m.timestamp), message, reply_to: m.context?.id ?? null,
        referral: m.referral ? { source_type: m.referral.source_type, source_id: m.referral.source_id ?? null, headline: m.referral.headline ?? null, ctwa_clid: m.referral.ctwa_clid ?? null } : null });
    }
    // coexistence: messages the owner sent from the WhatsApp Business app
    for (const m of v.message_echoes ?? v.smb_message_echoes ?? []) {
      out.push({ type: 'echo', event_id: `echo:${m.id}`, to: e164(String(m.to)), at: ts(m.timestamp), body: m.text?.body ?? `[${m.type}]`, provider_message_id: String(m.id) });
    }
    for (const s of v.statuses ?? []) {
      const err = s.errors?.[0];
      const code: ProviderErrorCode | null = err ? (err.code === 131049 ? 'marketing_refused' : err.code === 131026 ? 'not_on_whatsapp' : err.code === 131047 ? 'window_closed' : 'invalid_request') : null;
      out.push({ type: 'status', event_id: `st:${s.id}:${s.status}`, provider_message_id: String(s.id), status: s.status, at: ts(s.timestamp), error_code: code, error: err?.title ?? err?.message ?? null });
    }
  }
  return out;
}

function metaMessage(m: any): InboundMessage {
  switch (m.type) {
    case 'text': return { kind: 'text', text: String(m.text?.body ?? '') };
    case 'button': return { kind: 'button', id: String(m.button?.payload ?? m.button?.text ?? ''), title: String(m.button?.text ?? '') };
    case 'interactive': {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      return r ? { kind: 'button', id: String(r.id), title: String(r.title ?? '') } : { kind: 'unsupported', raw_type: 'interactive' };
    }
    case 'image': case 'video': case 'audio': case 'document': case 'sticker': {
      const media = m[m.type] ?? {};
      return { kind: 'media', media_type: m.type === 'audio' && media.voice ? 'voice' : m.type, media_id: media.id ?? null, caption: media.caption ?? null, mime: media.mime_type ?? null };
    }
    case 'location': return { kind: 'location', latitude: Number(m.location?.latitude), longitude: Number(m.location?.longitude), name: m.location?.name ?? null };
    case 'order': return { kind: 'order', items: (m.order?.product_items ?? []).map((i: any) => ({ product_retailer_id: String(i.product_retailer_id), quantity: Number(i.quantity ?? 1), price_paise: Math.round(Number(i.item_price ?? 0) * 100) })) };
    default: return { kind: 'unsupported', raw_type: String(m.type) };
  }
}
