import crypto from 'node:crypto';
import { e164, ProviderError, providerPhone, type InboundEvent, type NumberRef, type OutgoingMessage, type ProviderErrorCode, type TemplateSpec, type TemplateStatus, type WhatsAppProvider } from './types.ts';

/**
 * Fake WhatsApp provider: the simulator behind every test and the local demo. It behaves like ChatSync where it
 * matters to the engine: session messages are refused outside the 24-hour window, buttons are limited to 3 with
 * 20-character titles, templates must be approved and fully filled, and errors can be scripted per phone.
 */
export interface FakeSent { number_id: string; to: string; msg: OutgoingMessage; provider_message_id: string; at: Date }

class FakeState {
  sent: FakeSent[] = [];
  /** last customer message per number+phone (opens the 24h window on the provider side) */
  lastInbound = new Map<string, number>();
  templates = new Map<string, { spec: TemplateSpec; provider_id: string; meta_id: string; status: TemplateStatus['status']; reason: string | null }>();
  failures = new Map<string, ProviderErrorCode[]>();
  statuses = new Map<string, 'sent' | 'delivered' | 'read' | 'failed'>();
  /** template names containing one of these are rejected on review */
  rejectWords: string[] = [];
  autoApprove = true;
  pauses: { number_id: string; phone: string }[] = [];
  syncs: string[] = [];
  orders: { order_id: string; phone: string; items: { retailer_id: string; quantity: number; price_paise: number }[]; at: string }[] = [];
  pollQueue = new Map<string, InboundEvent[]>();
  now: () => number = () => Date.now();
  reset() {
    this.sent = []; this.lastInbound.clear(); this.templates.clear(); this.failures.clear(); this.statuses.clear();
    this.rejectWords = []; this.autoApprove = true; this.pauses = []; this.syncs = []; this.orders = []; this.pollQueue.clear();
  }
  /** make the next send(s) to this phone fail with the given code */
  failNext(phone: string, ...codes: ProviderErrorCode[]) { this.failures.set(providerPhone(phone), [...(this.failures.get(providerPhone(phone)) ?? []), ...codes]); }
  noteInbound(numberId: string, phone: string, at: Date) { this.lastInbound.set(`${numberId}:${providerPhone(phone)}`, at.getTime()); }
  sentTo(phone: string) { return this.sent.filter((s) => s.to === providerPhone(phone)); }
  lastTo(phone: string) { const l = this.sentTo(phone); return l[l.length - 1] ?? null; }
}

export const fakeWa = new FakeState();

const WINDOW_MS = 24 * 3600_000;
const textOf = (m: OutgoingMessage) => ('body' in m ? m.body : m.kind === 'template' ? `[template ${m.template.name}]` : m.kind);

export class FakeProvider implements WhatsAppProvider {
  readonly name = 'fake';
  async send(number: NumberRef, msg: OutgoingMessage) {
    const to = providerPhone(msg.to);
    const queue = fakeWa.failures.get(to);
    if (queue?.length) {
      const code = queue.shift()!;
      throw new ProviderError(code, `fake failure: ${code}`);
    }
    if (msg.kind === 'text' || msg.kind === 'buttons' || msg.kind === 'media' || msg.kind === 'location') {
      const last = fakeWa.lastInbound.get(`${number.id}:${to}`);
      if (!last || fakeWa.now() - last > WINDOW_MS) throw new ProviderError('window_closed', 'Sending message outside 24 hour window is not allowed. You can only send template message to this user.');
    }
    if (msg.kind === 'buttons') {
      if (!msg.buttons.length || msg.buttons.length > 3) throw new ProviderError('invalid_request', 'Between 1 and 3 buttons are allowed.');
      const long = msg.buttons.find((b) => b.title.length > 20);
      if (long) throw new ProviderError('invalid_request', 'Button title may not be greater than 20 characters.');
    }
    if (msg.kind === 'template') {
      const t = [...fakeWa.templates.values()].find((x) => x.provider_id === msg.template.provider_id);
      if (!t) throw new ProviderError('template_not_found', 'Message template not found');
      if (t.status === 'PAUSED' || t.status === 'DISABLED') throw new ProviderError('template_paused', 'Template is paused');
      if (t.status !== 'APPROVED' && t.status !== 'FLAGGED') throw new ProviderError('invalid_request', 'Template not approved');
      if (msg.template.variables.some((v) => v.value === '' || v.value == null)) throw new ProviderError('invalid_request', 'Empty template variable');
    }
    const provider_message_id = `wamid.fake.${crypto.randomUUID()}`;
    fakeWa.sent.push({ number_id: number.id, to, msg, provider_message_id, at: new Date(fakeWa.now()) });
    fakeWa.statuses.set(provider_message_id, 'sent');
    if (process.env.WA_FAKE_LOG === '1') console.log(`[fake wa] → ${to}: ${textOf(msg)}`);
    return { provider_message_id };
  }
  async messageStatus(_n: NumberRef, id: string) {
    const s = fakeWa.statuses.get(id);
    return s ? { status: s } : null;
  }
  async uploadMedia(_n: NumberRef, file: { filename: string; mime: string; data: Buffer }) {
    return { media_id: `media.fake.${crypto.createHash('sha1').update(file.data).digest('hex').slice(0, 12)}`, media_type: file.mime.split('/')[0], media_name: file.mime.includes('pdf') ? file.filename : null };
  }
  async createTemplate(number: NumberRef, spec: TemplateSpec) {
    const key = `${number.id}:${spec.name}`;
    if (fakeWa.templates.has(key)) throw new ProviderError('invalid_request', 'WhatsApp template name already exists.');
    if (!/^[a-z0-9_]+$/.test(spec.name)) throw new ProviderError('invalid_request', 'The template name can only contain lowercase alphanumeric characters and underscores.');
    const provider_id = String(100 + fakeWa.templates.size);
    const meta_id = String(1_000_000_000_000 + fakeWa.templates.size);
    fakeWa.templates.set(key, { spec, provider_id, meta_id, status: 'PENDING', reason: null });
    return { provider_id, meta_id, status: 'SUBMITTED' as const, variable_order: [...spec.body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]) };
  }
  async templateStatus(_n: NumberRef, metaId: string): Promise<TemplateStatus> {
    const t = [...fakeWa.templates.values()].find((x) => x.meta_id === metaId);
    if (!t) throw new ProviderError('template_not_found', 'Unsupported get request.');
    if (t.status === 'PENDING' && fakeWa.autoApprove) {
      const bad = fakeWa.rejectWords.find((w) => t.spec.name.includes(w) || t.spec.body.toLowerCase().includes(w));
      t.status = bad ? 'REJECTED' : 'APPROVED';
      t.reason = bad ? 'INVALID_FORMAT' : null;
    }
    return { status: t.status, quality: 'UNKNOWN', rejected_reason: t.reason };
  }
  async listTemplates(number: NumberRef) {
    return [...fakeWa.templates.entries()].filter(([k]) => k.startsWith(`${number.id}:`)).map(([, t]) => ({ provider_id: t.provider_id, meta_id: t.meta_id, name: t.spec.name, status: t.status }));
  }
  async pauseAutomation(number: NumberRef, phone: string) { fakeWa.pauses.push({ number_id: number.id, phone: providerPhone(phone) }); }
  async pollInbound(number: NumberRef) {
    const q = fakeWa.pollQueue.get(number.id) ?? [];
    fakeWa.pollQueue.set(number.id, []);
    return q;
  }
  async catalogSync(_n: NumberRef, catalogId: string) { fakeWa.syncs.push(catalogId); return { ok: true, message: 'Catalog synced successfully.' }; }
  async catalogOrders() { return fakeWa.orders.splice(0); }
  async markConversation() { /* nothing to do */ }
  async accountInfo(number: NumberRef) { return { subscribers_used: 10, subscribers_limit: 1000, credits_left: null, numbers: [{ phone_number_id: number.phone_number_id, phone: number.display_phone }] }; }
  verifyWebhook(number: NumberRef, rawBody: string, headers: Record<string, string>) {
    const sig = headers['x-fake-signature'];
    const secret = (number.webhook_secret_ref && process.env[number.webhook_secret_ref]) || 'fake-webhook-secret';
    return !!sig && sig === crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  }
  /** The fake webhook body is already a list of normalised events. */
  parseWebhook(_n: NumberRef, rawBody: string): InboundEvent[] {
    const body = JSON.parse(rawBody);
    return (Array.isArray(body) ? body : [body]).map((e: any) => ({ ...e, ...(e.from ? { from: e164(e.from) } : {}) }));
  }
}

export function signFakeWebhook(rawBody: string, secret = 'fake-webhook-secret') {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}
