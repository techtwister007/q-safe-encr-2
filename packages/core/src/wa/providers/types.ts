/**
 * Everything provider-specific sits behind this interface (spec §1.3, §22.5). The engine only ever sees
 * normalised events and typed errors, so a Meta Cloud API adapter can be added without touching anything else.
 */

export interface NumberRef {
  id: string;
  /** adapter name from the provider registry: 'fake', 'chatsync', 'meta', or any adapter registered later (WATI, Gupshup…) */
  provider: string;
  phone_number_id: string;
  /** provider account: ChatSync account, or the Meta WhatsApp Business Account (WABA) id */
  account?: string | null;
  display_phone: string;
  api_key_ref: string | null;
  webhook_secret_ref?: string | null;
  coexistence: boolean;
  mode: 'A' | 'B';
}

export interface Button { id: string; title: string }

export type OutgoingMessage =
  | { kind: 'text'; to: string; body: string; client_id: string }
  | { kind: 'buttons'; to: string; body: string; buttons: Button[]; header?: string | null; client_id: string }
  | { kind: 'template'; to: string; template: { provider_id: string; name: string; variables: TemplateVar[]; quick_reply_ids?: string[] }; client_id: string }
  | { kind: 'media'; to: string; media_type: 'image' | 'video' | 'audio' | 'document'; url?: string; media_id?: string; filename?: string; caption?: string; client_id: string }
  | { kind: 'location'; to: string; latitude: number; longitude: number; name?: string; address?: string; client_id: string };

/** A template variable as the provider wants it: name + position (ChatSync numbers URL-button variables after body ones). */
export interface TemplateVar { name: string; position: number; value: string; button?: boolean }

export interface SendResult { provider_message_id: string }

/** Why a provider call failed, mapped so the engine can decide what to do next. */
export type ProviderErrorCode =
  | 'window_closed' // session message outside the 24-hour window → fall back to a template
  | 'marketing_refused' // Meta's per-user marketing cap ("healthy ecosystem") → never retry now
  | 'not_on_whatsapp' // the phone has no WhatsApp → mark, never retry
  | 'invalid_request' // our bug or bad data → no retry
  | 'template_not_found'
  | 'template_paused'
  | 'auth' // bad / disabled / not-permitted key, expired plan, number not connected on the provider
  | 'rate_limited'
  | 'temporary' // network, 5xx, timeouts → retry with backoff
  | 'unsupported';

export class ProviderError extends Error {
  constructor(public code: ProviderErrorCode, message: string, public raw?: unknown) { super(message); }
  /** auth = the account or key is broken (revoked key, expired plan, number not connected): fixable by a person, so messages wait and retry instead of failing for good. */
  get retryable() { return this.code === 'temporary' || this.code === 'rate_limited' || this.code === 'auth'; }
}

export interface TemplateSpec {
  name: string; // versioned, e.g. vs_booking_confirm_v2
  category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';
  language: string;
  header_text?: string | null;
  body: string; // with {{var}} placeholders
  footer?: string | null;
  buttons?: { type: 'quick_reply' | 'url' | 'phone' | 'copy_code'; text: string; url?: string; phone?: string; code_var?: string }[];
}

export interface TemplateStatus {
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED' | 'FLAGGED' | 'IN_APPEAL' | 'DELETED' | 'SUBMITTED';
  quality: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN';
  rejected_reason: string | null;
}

export interface CreatedTemplate { provider_id: string; meta_id: string | null; status: TemplateStatus['status']; variable_order: string[] }

/** Normalised inbound events (webhook or poller). */
export type InboundEvent =
  | { type: 'message'; event_id: string; from: string; name?: string | null; at: string; message: InboundMessage; reply_to?: string | null; referral?: AdReferral | null }
  | { type: 'echo'; event_id: string; to: string; at: string; body: string; provider_message_id: string }
  | { type: 'status'; event_id: string; provider_message_id: string; status: 'sent' | 'delivered' | 'read' | 'failed'; at: string; error_code?: ProviderErrorCode | null; error?: string | null }
  | { type: 'template_status'; event_id: string; template_name: string; meta_id?: string | null; status: TemplateStatus['status']; reason?: string | null; at: string }
  | { type: 'quality'; event_id: string; quality: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN'; tier?: string | null; at: string };

export type InboundMessage =
  | { kind: 'text'; text: string }
  | { kind: 'button'; id: string; title: string }
  | { kind: 'media'; media_type: 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker'; media_id?: string | null; url?: string | null; caption?: string | null; mime?: string | null }
  | { kind: 'location'; latitude: number; longitude: number; name?: string | null }
  | { kind: 'order'; items: { product_retailer_id: string; quantity: number; price_paise?: number }[] }
  | { kind: 'unsupported'; raw_type: string };

export interface AdReferral { source_type: string; source_id?: string | null; headline?: string | null; ctwa_clid?: string | null }

export interface AccountInfo { subscribers_used: number | null; subscribers_limit: number | null; credits_left: number | null; numbers: { phone_number_id: string; phone: string }[]; plan?: string | null; expires_at?: string | null }

export interface WhatsAppProvider {
  readonly name: string;
  send(number: NumberRef, msg: OutgoingMessage): Promise<SendResult>;
  messageStatus(number: NumberRef, providerMessageId: string): Promise<{ status: 'sent' | 'delivered' | 'read' | 'failed'; error?: string | null } | null>;
  uploadMedia(number: NumberRef, file: { filename: string; mime: string; data: Buffer }): Promise<{ media_id: string; media_type: string; media_name: string | null }>;
  createTemplate(number: NumberRef, spec: TemplateSpec): Promise<CreatedTemplate>;
  templateStatus(number: NumberRef, metaId: string): Promise<TemplateStatus>;
  listTemplates(number: NumberRef): Promise<{ provider_id: string; meta_id: string | null; name: string; status: string }[]>;
  /** Stop the provider's own bot / AI from answering this contact (ChatSync gap G5). */
  pauseAutomation(number: NumberRef, phone: string): Promise<void>;
  /** Recent inbound activity for the recovery poller (ChatSync gap G1). */
  pollInbound(number: NumberRef, since: Date): Promise<InboundEvent[]>;
  catalogSync(number: NumberRef, catalogId: string): Promise<{ ok: boolean; message: string }>;
  catalogOrders(number: NumberRef, catalogId?: string | null): Promise<{ order_id: string; phone: string; items: { retailer_id: string; quantity: number; price_paise: number }[]; at: string }[]>;
  markConversation(number: NumberRef, phone: string, action: 'resolved' | 'reopen' | 'archived' | 'unarchived' | 'blocked' | 'unblocked'): Promise<void>;
  accountInfo(number: NumberRef): Promise<AccountInfo>;
  /** Webhook: check the signature, then turn the body into normalised events. */
  verifyWebhook(number: NumberRef, rawBody: string, headers: Record<string, string>): boolean;
  parseWebhook(number: NumberRef, rawBody: string): InboundEvent[];
  /**
   * Optional: what in a webhook body this adapter does not know (fields outside the documented payload) and whether
   * a body that yields no events is expected to (e.g. events we deliberately ignore). Unknown shapes are kept raw.
   */
  inspectWebhook?(rawBody: string): { unknown_fields: string[]; ignorable: boolean };
}

/** Phone format most providers want: digits only, country code first, no '+'. */
export const providerPhone = (e164: string) => e164.replace(/\D/g, '');
export const e164 = (digits: string) => (digits.startsWith('+') ? digits : `+${digits.replace(/\D/g, '')}`);
