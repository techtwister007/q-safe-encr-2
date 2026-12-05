import { hasAgencyPerm, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, forbidden, notFound } from '../errors.ts';
import { normalizePhone } from '../util.ts';
import { audit } from '../services/audit.ts';
import { emit } from '../services/events.ts';
import { flags } from '../services/flags.ts';
import { enqueueMessage } from '../services/messaging.ts';
import type { NumberRef } from './providers/types.ts';
import { providerNames } from './providers/index.ts';

export interface NumberRow extends NumberRef { business_id: string | null; status: string; quality: string; tier: string | null; per_minute: number; warmup_started_at: Date | null; health: any; account: string | null; capture_until: Date | null; created_at: Date }

export const numberRef = (n: NumberRow): NumberRef => ({ id: n.id, provider: n.provider, account: n.account, phone_number_id: n.phone_number_id, display_phone: n.display_phone, api_key_ref: n.api_key_ref, webhook_secret_ref: n.webhook_secret_ref, coexistence: n.coexistence, mode: n.mode });

export async function getNumber(ctx: Ctx, id: string) {
  const n = await one<NumberRow>(ctx, 'SELECT * FROM wa.numbers WHERE id = $1', [id]);
  if (!n) throw notFound('WhatsApp number');
  return n;
}

/** 'A' (shared VectorScale number) or 'B' (salon's own number), from the core switch `messaging.whatsapp_mode`. */
export async function salonMode(ctx: Ctx, businessId: string): Promise<'A' | 'B'> {
  return (await flags(ctx, businessId))['messaging.whatsapp_mode'] === 'own' ? 'B' : 'A';
}

/** The number a salon sends from right now: its own (Mode B) or the shared one (Mode A). Null while none is connected. */
export async function numberForBusiness(ctx: Ctx, businessId: string): Promise<NumberRow | null> {
  const mode = await salonMode(ctx, businessId);
  if (mode === 'B') return one<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE business_id = $1 AND status = 'connected' ORDER BY created_at DESC LIMIT 1`, [businessId]);
  return one<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE business_id IS NULL AND mode = 'A' AND status = 'connected' ORDER BY created_at LIMIT 1`, []);
}

export interface NumberInput {
  business_id?: string | null; mode: 'A' | 'B'; provider?: string; display_phone: string; phone_number_id: string; account?: string | null;
  api_key_ref?: string | null; webhook_secret_ref?: string | null; coexistence?: boolean; per_minute?: number; status?: 'pending' | 'connected';
}

/**
 * Register a number (spec §3 step 1). Mode A shared numbers are VectorScale's (platform admins only). The API key
 * itself is never accepted here: `api_key_ref` names the environment variable that holds it.
 */
export async function registerNumber(ctx: Ctx, input: NumberInput) {
  if (input.mode === 'A' && input.business_id) throw badRequest('A Mode A number is shared: leave business_id empty');
  if (input.mode === 'B' && !input.business_id) throw badRequest('A Mode B number belongs to one salon: business_id is required');
  if (input.mode === 'A' && !ctx.actor.platform) throw forbidden('Only VectorScale platform admins can add the shared number');
  if (input.business_id) requirePerm(ctx, input.business_id, 'flags.write');
  if (input.api_key_ref && !/^[A-Z][A-Z0-9_]{2,63}$/.test(input.api_key_ref)) throw badRequest('api_key_ref is the NAME of an environment variable holding the key (e.g. CHATSYNC_KEY_GLAMOUR), never the key itself');
  if (input.provider && !providerNames().includes(input.provider)) throw badRequest(`Unknown provider '${input.provider}'. Registered: ${providerNames().join(', ')}`);
  if (input.provider === 'meta' && !input.account) throw badRequest('A Meta Cloud API number needs account = the WhatsApp Business Account (WABA) id');
  const phone = normalizePhone(input.display_phone);
  if (!phone) throw badRequest('Enter the WhatsApp number in full');
  const coexistence = input.coexistence ?? input.mode === 'B';
  const row = await one<NumberRow>(ctx, `INSERT INTO wa.numbers (business_id, mode, provider, display_phone, phone_number_id, account, api_key_ref, webhook_secret_ref, coexistence, per_minute, status, warmup_started_at, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [input.business_id ?? null, input.mode, input.provider ?? 'fake', phone, input.phone_number_id, input.account ?? null, input.api_key_ref ?? null, input.webhook_secret_ref ?? null,
      coexistence, input.per_minute ?? (coexistence ? 120 : 600), input.status ?? 'connected', input.provider === 'fake' ? null : ctx.now, ctx.now]);
  await audit(ctx, { business_id: input.business_id ?? null, action: 'wa.number.register', entity: 'wa_number', entity_id: row!.id, after: { mode: input.mode, provider: row!.provider, phone } });
  return row!;
}

export async function listNumbers(ctx: Ctx, f: { business_id?: string } = {}) {
  if (f.business_id) return q<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE business_id = $1 OR (business_id IS NULL AND mode = 'A') ORDER BY created_at`, [f.business_id]);
  return q<NumberRow>(ctx, 'SELECT * FROM wa.numbers ORDER BY created_at');
}

export async function updateNumber(ctx: Ctx, id: string, patch: { status?: 'pending' | 'connected' | 'disconnected'; per_minute?: number; api_key_ref?: string | null; webhook_secret_ref?: string | null; coexistence?: boolean }) {
  const n = await getNumber(ctx, id);
  if (n.business_id) requirePerm(ctx, n.business_id, 'flags.write'); else if (!ctx.actor.platform) throw forbidden();
  if (patch.api_key_ref && !/^[A-Z][A-Z0-9_]{2,63}$/.test(patch.api_key_ref)) throw badRequest('api_key_ref is the name of an environment variable, not the key');
  const row = await one<NumberRow>(ctx, `UPDATE wa.numbers SET status = coalesce($2, status), per_minute = coalesce($3, per_minute), api_key_ref = CASE WHEN $4::boolean THEN $5 ELSE api_key_ref END,
    webhook_secret_ref = CASE WHEN $6::boolean THEN $7 ELSE webhook_secret_ref END, coexistence = coalesce($8, coexistence) WHERE id = $1 RETURNING *`,
    [id, patch.status ?? null, patch.per_minute ?? null, patch.api_key_ref !== undefined, patch.api_key_ref ?? null, patch.webhook_secret_ref !== undefined, patch.webhook_secret_ref ?? null, patch.coexistence ?? null]);
  await audit(ctx, { business_id: n.business_id, action: 'wa.number.update', entity: 'wa_number', entity_id: id, before: { status: n.status, per_minute: n.per_minute }, after: patch });
  return row;
}

/**
 * Number quality changed (webhook or health poll). Yellow halves marketing throughput, red stops marketing;
 * both alert the agency (spec §3 automatic protection).
 */
export async function setNumberQuality(ctx: Ctx, numberId: string, quality: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN', tier?: string | null) {
  const n = await getNumber(ctx, numberId);
  if (n.quality === quality && (tier == null || tier === n.tier)) return n;
  await q(ctx, `UPDATE wa.numbers SET quality = $2, tier = coalesce($3, tier), health = health || $4 WHERE id = $1`, [numberId, quality, tier ?? null, JSON.stringify({ quality_changed_at: ctx.now.toISOString(), previous_quality: n.quality })]);
  const salons = n.business_id ? [n.business_id] : (await q(ctx, `SELECT DISTINCT business_id FROM wa.conversations WHERE number_id = $1 LIMIT 500`, [numberId])).map((r) => r.business_id as string);
  for (const bid of salons.slice(0, 1)) {
    await emit(ctx, bid, 'number.quality_changed', numberId, { quality, previous: n.quality, tier: tier ?? n.tier });
    if (quality === 'YELLOW' || quality === 'RED') {
      await enqueueMessage(ctx, { business_id: bid, recipient: 'agency', type: 'owner_alert', category: 'transactional', data: { message: `WhatsApp number ${n.display_phone} quality is ${quality}. ${quality === 'RED' ? 'Marketing is stopped.' : 'Marketing throughput is halved.'}` }, dedupe_key: `quality:${numberId}:${quality}:${ctx.now.toISOString().slice(0, 10)}` });
    }
  }
  await audit(ctx, { business_id: n.business_id, action: 'wa.number.quality', entity: 'wa_number', entity_id: numberId, before: n.quality, after: quality });
  return getNumber(ctx, numberId);
}

/** Marketing messages a number may send per minute right now (quality throttle + warm-up for new numbers). */
export function marketingPerMinute(n: NumberRow, now: Date) {
  if (n.quality === 'RED') return 0;
  let cap = n.per_minute;
  if (n.quality === 'YELLOW') cap = Math.floor(cap / 2);
  return Math.max(0, cap);
}

/** Warm-up: a new number ramps marketing volume over its first two weeks (50 a day, doubling every 3 days). */
export function marketingDailyAllowance(n: NumberRow, now: Date): number | null {
  if (!n.warmup_started_at) return null;
  const days = Math.max(0, Math.floor((now.getTime() - new Date(n.warmup_started_at).getTime()) / 86400000));
  if (days >= 14) return null;
  return 50 * 2 ** Math.floor(days / 3);
}

export const canManageNumbers = (ctx: Ctx, agencyId: string) => ctx.actor.platform || hasAgencyPerm(ctx, agencyId, 'agency.write');

/**
 * Switch provider without downtime (no vendor lock-in): register the new number as `pending`, submit the template
 * library to it, and once its templates are approved activate it here. The old number is disconnected in the same
 * transaction; conversations move to the new number on their next message. Mode A shared numbers switch the same way.
 */
export async function activateNumber(ctx: Ctx, id: string, opts: { min_approved?: number } = {}) {
  const n = await getNumber(ctx, id);
  if (n.business_id) requirePerm(ctx, n.business_id, 'flags.write'); else if (!ctx.actor.platform) throw forbidden();
  const approved = (await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM wa.template_submissions WHERE number_id = $1 AND status IN ('APPROVED','FLAGGED')`, [id]))!.n;
  const need = opts.min_approved ?? 1;
  if (approved < need) throw badRequest(`Only ${approved} templates are approved on the new number yet; activate once the template library is approved (or pass min_approved: 0 to force)`);
  const old = n.business_id
    ? await q<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE business_id = $1 AND status = 'connected' AND id <> $2`, [n.business_id, id])
    : await q<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE business_id IS NULL AND mode = 'A' AND status = 'connected' AND id <> $1`, [id]);
  for (const o of old) await q(ctx, `UPDATE wa.numbers SET status = 'disconnected' WHERE id = $1`, [o.id]);
  await q(ctx, `UPDATE wa.numbers SET status = 'connected', warmup_started_at = coalesce(warmup_started_at, $2) WHERE id = $1`, [id, ctx.now]);
  await audit(ctx, { business_id: n.business_id, action: 'wa.number.activate', entity: 'wa_number', entity_id: id, before: old.map((o) => ({ id: o.id, provider: o.provider })), after: { id, provider: n.provider } });
  return { activated: id, provider: n.provider, disconnected: old.map((o) => ({ id: o.id, provider: o.provider })), approved_templates: approved };
}
