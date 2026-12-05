import crypto from 'node:crypto';
import { parseMetaWebhook } from './chatsync.ts';
import { ProviderError, providerPhone, type AccountInfo, type CreatedTemplate, type InboundEvent, type NumberRef, type OutgoingMessage, type ProviderErrorCode, type TemplateSpec, type TemplateStatus, type WhatsAppProvider } from './types.ts';

/**
 * Direct Meta WhatsApp Cloud API adapter (no middleman). Same interface as ChatSync, so a salon can move between
 * providers by registering its number under `provider: 'meta'` and resubmitting templates; nothing else changes.
 *
 * Per number: `phone_number_id` (Meta's), `account` = the WhatsApp Business Account (WABA) id, `api_key_ref` = name of
 * the env var holding a permanent system-user access token, `webhook_secret_ref` = env var holding the app secret
 * (X-Hub-Signature-256). Graph version from META_GRAPH_VERSION (default v21.0).
 *
 * Meta has no "get message status" call and no inbound polling: statuses and messages arrive only by webhook.
 */
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
const BASE = () => `${process.env.META_GRAPH_BASE_URL ?? 'https://graph.facebook.com'}/${process.env.META_GRAPH_VERSION ?? 'v21.0'}`;

export function mapMetaError(code: number, httpStatus: number, message: string): ProviderErrorCode {
  if (code === 131047) return 'window_closed'; // re-engagement message: more than 24 h since the customer wrote
  if (code === 131049) return 'marketing_refused'; // healthy ecosystem
  if (code === 131026 || code === 131030) return 'not_on_whatsapp';
  if (code === 132001) return 'template_not_found';
  if (code === 132015 || code === 132016) return 'template_paused';
  if (code === 190 || code === 10 || code === 200 || httpStatus === 401) return 'auth';
  if (code === 4 || code === 80007 || code === 130429 || code === 131056 || httpStatus === 429) return 'rate_limited';
  if (code === 1 || code === 2 || code === 131000 || code === 131016 || httpStatus >= 500) return 'temporary';
  return /temporar|try again/i.test(message) ? 'temporary' : 'invalid_request';
}

/** Our {{name}} placeholders → Meta's positional {{1}}, {{2}}… plus the order of names. */
export function toPositional(text: string, order: string[] = []) {
  const out = text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, v: string) => {
    let i = order.indexOf(v);
    if (i < 0) { order.push(v); i = order.length - 1; }
    return `{{${i + 1}}}`;
  });
  return { text: out, order };
}

export class MetaCloudProvider implements WhatsAppProvider {
  readonly name = 'meta';
  constructor(private fetcher: Fetcher = fetch, private env: NodeJS.ProcessEnv = process.env) {}

  private token(n: NumberRef) {
    const t = n.api_key_ref ? this.env[n.api_key_ref] : undefined;
    if (!t) throw new ProviderError('auth', `Meta access token not configured (env var ${n.api_key_ref ?? '(api_key_ref not set)'})`);
    return t;
  }

  async call(n: NumberRef, path: string, init: { method?: string; json?: unknown; form?: FormData; query?: Record<string, string> } = {}): Promise<any> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.token(n)}`, accept: 'application/json' };
    let body: BodyInit | undefined;
    if (init.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(init.json); }
    if (init.form) body = init.form;
    const url = `${BASE()}${path}${init.query ? `?${new URLSearchParams(init.query)}` : ''}`;
    let res: Response;
    try { res = await this.fetcher(url, { method: init.method ?? (body ? 'POST' : 'GET'), headers, body }); }
    catch (e) { throw new ProviderError('temporary', `Meta unreachable: ${(e as Error).message}`); }
    const text = await res.text();
    let json: any = {};
    try { json = text ? JSON.parse(text) : {}; } catch { throw new ProviderError(res.status >= 500 ? 'temporary' : 'invalid_request', `Meta answered with non-JSON (HTTP ${res.status})`); }
    if (!res.ok || json.error) {
      const err = json.error ?? {};
      const msg = String(err.error_data?.details ?? err.message ?? `HTTP ${res.status}`);
      throw new ProviderError(mapMetaError(Number(err.code ?? 0), res.status, msg), msg, { code: err.code, subcode: err.error_subcode });
    }
    return json;
  }

  async send(n: NumberRef, msg: OutgoingMessage) {
    const to = providerPhone(msg.to);
    let payload: any;
    if (msg.kind === 'text') payload = { type: 'text', text: { body: msg.body, preview_url: true } };
    else if (msg.kind === 'buttons') {
      if (!msg.buttons.length || msg.buttons.length > 3) throw new ProviderError('invalid_request', 'Reply buttons: 1 to 3');
      payload = { type: 'interactive', interactive: { type: 'button', ...(msg.header ? { header: { type: 'text', text: msg.header } } : {}), body: { text: msg.body },
        action: { buttons: msg.buttons.map((b) => ({ type: 'reply', reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) } } };
    } else if (msg.kind === 'template') {
      if (msg.template.variables.some((v) => !v.value)) throw new ProviderError('invalid_request', 'Empty template variable');
      const body = msg.template.variables.filter((v) => !v.button).sort((a, b) => a.position - b.position).map((v) => ({ type: 'text', text: v.value }));
      const btn = msg.template.variables.filter((v) => v.button);
      payload = { type: 'template', template: { name: msg.template.name, language: { code: process.env.META_TEMPLATE_LANGUAGE ?? 'en' }, components: [
        ...(body.length ? [{ type: 'body', parameters: body }] : []),
        ...btn.map((v, i) => ({ type: 'button', sub_type: 'url', index: String(i), parameters: [{ type: 'text', text: v.value }] })),
      ] } };
    } else if (msg.kind === 'media') {
      const media: any = msg.media_id ? { id: msg.media_id } : { link: msg.url };
      if (msg.caption && msg.media_type !== 'audio') media.caption = msg.caption;
      if (msg.media_type === 'document') media.filename = msg.filename ?? 'file.pdf';
      payload = { type: msg.media_type, [msg.media_type]: media };
    } else if (msg.kind === 'location') payload = { type: 'location', location: { latitude: msg.latitude, longitude: msg.longitude, name: msg.name, address: msg.address } };
    else throw new ProviderError('unsupported', 'Unknown message kind');
    const r = await this.call(n, `/${n.phone_number_id}/messages`, { json: { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload } });
    const id = r.messages?.[0]?.id;
    if (!id) throw new ProviderError('temporary', 'Meta returned no message id');
    return { provider_message_id: String(id) };
  }

  /** Meta reports statuses only by webhook. */
  async messageStatus() { return null; }

  async uploadMedia(n: NumberRef, file: { filename: string; mime: string; data: Buffer }) {
    const fd = new FormData();
    fd.append('messaging_product', 'whatsapp');
    fd.append('type', file.mime);
    fd.append('file', new File([new Uint8Array(file.data)], file.filename, { type: file.mime }));
    const r = await this.call(n, `/${n.phone_number_id}/media`, { form: fd });
    return { media_id: String(r.id), media_type: file.mime.split('/')[0], media_name: file.mime.includes('pdf') ? file.filename : null };
  }

  private waba(n: NumberRef) {
    if (!n.account) throw new ProviderError('invalid_request', 'Set the number\'s account to the WhatsApp Business Account (WABA) id');
    return n.account;
  }

  async createTemplate(n: NumberRef, spec: TemplateSpec): Promise<CreatedTemplate> {
    const order: string[] = [];
    const header = spec.header_text ? toPositional(spec.header_text, []) : null;
    const body = toPositional(spec.body, order);
    const sample = (names: string[]) => names.map((v) => `sample ${v}`);
    const components: any[] = [];
    if (header) components.push({ type: 'HEADER', format: 'TEXT', text: header.text, ...(header.order.length ? { example: { header_text: sample(header.order) } } : {}) });
    components.push({ type: 'BODY', text: body.text, ...(order.length ? { example: { body_text: [sample(order)] } } : {}) });
    if (spec.footer && spec.category !== 'AUTHENTICATION') components.push({ type: 'FOOTER', text: spec.footer });
    const buttons = (spec.buttons ?? []).map((b) => b.type === 'url' ? { type: 'URL', text: b.text, url: b.url }
      : b.type === 'phone' ? { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone }
      : b.type === 'copy_code' ? (spec.category === 'AUTHENTICATION' ? { type: 'OTP', otp_type: 'COPY_CODE', text: b.text } : { type: 'COPY_CODE', example: 'CODE123' })
      : { type: 'QUICK_REPLY', text: b.text });
    if (buttons.length) components.push({ type: 'BUTTONS', buttons });
    const auth = spec.category === 'AUTHENTICATION';
    const r = await this.call(n, `/${this.waba(n)}/message_templates`, { json: {
      name: spec.name, category: spec.category, language: spec.language,
      components: auth ? [{ type: 'BODY', add_security_recommendation: true }, ...(buttons.length ? [{ type: 'BUTTONS', buttons }] : [])] : components,
    } });
    return { provider_id: String(r.id), meta_id: String(r.id), status: (String(r.status ?? 'PENDING').toUpperCase() as TemplateStatus['status']), variable_order: auth ? ['code'] : order };
  }

  async templateStatus(n: NumberRef, metaId: string): Promise<TemplateStatus> {
    const r = await this.call(n, `/${metaId}`, { query: { fields: 'status,quality_score,rejected_reason' } });
    const score = String(r.quality_score?.score ?? 'UNKNOWN').toUpperCase();
    const reason = r.rejected_reason && r.rejected_reason !== 'NONE' ? String(r.rejected_reason) : null;
    return { status: String(r.status ?? 'PENDING').toUpperCase() as TemplateStatus['status'], quality: (['GREEN', 'YELLOW', 'RED'].includes(score) ? score : 'UNKNOWN') as TemplateStatus['quality'], rejected_reason: reason };
  }

  async listTemplates(n: NumberRef) {
    const r = await this.call(n, `/${this.waba(n)}/message_templates`, { query: { fields: 'name,status,id', limit: '200' } });
    return (r.data ?? []).map((t: any) => ({ provider_id: String(t.id), meta_id: String(t.id), name: String(t.name), status: String(t.status) }));
  }

  /** No second bot runs on a direct Cloud API number. */
  async pauseAutomation() { /* nothing to pause */ }
  async pollInbound(): Promise<InboundEvent[]> { return []; }
  /** Meta reads the product feed URL itself on its schedule; nothing to trigger. */
  async catalogSync() { return { ok: true, message: 'Meta fetches the product feed on its own schedule' }; }
  async catalogOrders() { return []; }
  async markConversation() { /* inbox state lives in our database */ }

  async accountInfo(n: NumberRef): Promise<AccountInfo> {
    const r = await this.call(n, `/${n.phone_number_id}`, { query: { fields: 'display_phone_number,quality_rating,messaging_limit_tier' } });
    return { subscribers_used: null, subscribers_limit: null, credits_left: null, numbers: [{ phone_number_id: n.phone_number_id, phone: String(r.display_phone_number ?? n.display_phone) }] };
  }

  verifyWebhook(n: NumberRef, rawBody: string, headers: Record<string, string>) {
    const secret = n.webhook_secret_ref ? this.env[n.webhook_secret_ref] : undefined;
    if (!secret) return false;
    const got = (headers['x-hub-signature-256'] ?? '').replace(/^sha256=/, '');
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  }

  parseWebhook(_n: NumberRef, rawBody: string) { return parseMetaWebhook(JSON.parse(rawBody)); }
}
