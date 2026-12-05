import crypto from 'node:crypto';
import { hasAgencyPerm, one, q, requirePerm, SYSTEM, withTx, type Ctx } from '../context.ts';
import { registerApprovalExecutor, requestApproval } from '../services/approvals.ts';
import { agentNeedsApproval } from './policy.ts';
import { badRequest, forbidden, notFound } from '../errors.ts';
import { audit } from '../services/audit.ts';
import { emit } from '../services/events.ts';
import { allCoreTemplates, BTN, templateVars, TYPE_INFO, typeInfo, variantBody, type WaCategory } from './library.ts';
import { getNumber, numberForBusiness, numberRef, type NumberRow } from './numbers.ts';
import { FakeProvider, providerFor, ProviderError, type TemplateSpec, type TemplateVar } from './providers/index.ts';

export interface WaTemplate {
  id: string; business_id: string | null; key: string; variant: 'A' | 'B'; ab: string | null; version: number; name: string;
  category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION'; language: string; header_text: string | null; body: string; footer: string | null;
  buttons: TemplateSpec['buttons']; variables: string[]; status: 'active' | 'retired'; created_at: Date;
}

const CAT: Record<WaCategory, WaTemplate['category']> = { marketing: 'MARKETING', utility: 'UTILITY', authentication: 'AUTHENTICATION', service: 'UTILITY' };
const FROM_CAT: Record<WaTemplate['category'], WaCategory> = { MARKETING: 'marketing', UTILITY: 'utility', AUTHENTICATION: 'authentication' };

export const templateName = (key: string, version: number, variant: 'A' | 'B', suffix = '') => `vs_${key}_v${version}${variant === 'A' ? '_a' : ''}${suffix}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');

function buttonsFor(key: string, category: WaTemplate['category']): NonNullable<TemplateSpec['buttons']> {
  if (category === 'AUTHENTICATION') return [{ type: 'copy_code', text: 'Copy code', code_var: 'code' }];
  const tb = (TYPE_INFO[key]?.buttons ?? []).map((b) => ({ type: 'quick_reply' as const, text: b.title }));
  // every marketing template carries the opt-out button
  if (category === 'MARKETING' && !tb.some((b) => b.text === BTN.stop.title)) tb.push({ type: 'quick_reply', text: BTN.stop.title });
  return tb.slice(0, 3);
}

/**
 * Seed / refresh VectorScale's library from core's message wording: one template per message type and mode
 * variant, text header or none (ChatSync cannot send media-header templates), version 1. Existing rows are kept.
 */
export async function syncLibrary(ctx: Ctx) {
  let created = 0;
  for (const t of allCoreTemplates()) {
    const info = typeInfo(t.key, t.category);
    const category = CAT[info.category];
    for (const variant of ['A', 'B'] as const) {
      const exists = await one(ctx, 'SELECT id FROM wa.templates WHERE business_id IS NULL AND key = $1 AND variant = $2 LIMIT 1', [t.key, variant]);
      if (exists) continue;
      const body = variantBody(t.body, variant);
      await q(ctx, `INSERT INTO wa.templates (key, variant, version, name, category, body, footer, buttons, variables, created_at) VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8,$9)`,
        [t.key, variant, templateName(t.key, 1, variant), category, body, category === 'MARKETING' ? 'Tap Stop offers to opt out' : null, JSON.stringify(buttonsFor(t.key, category)), templateVars(body), ctx.now]);
      created++;
    }
  }
  return { created };
}

export async function listLibrary(ctx: Ctx, f: { business_id?: string; key?: string } = {}) {
  const params: unknown[] = [];
  const where = [`status = 'active'`];
  if (f.business_id) { params.push(f.business_id); where.push(`(business_id IS NULL OR business_id = $${params.length})`); } else where.push('business_id IS NULL');
  if (f.key) { params.push(f.key); where.push(`key = $${params.length}`); }
  return q<WaTemplate>(ctx, `SELECT * FROM wa.templates WHERE ${where.join(' AND ')} ORDER BY key, variant, business_id NULLS FIRST, version DESC`, params);
}

/**
 * Check wording before it is saved: utility wording must stay factual (marketing words make Meta reclassify it and
 * charge more), every variable must be known, no URL-button variable with spaces, length limits (spec §21.6, G4).
 */
export function lintTemplate(spec: { body: string; category: WaTemplate['category']; header_text?: string | null; footer?: string | null }) {
  const problems: string[] = [];
  if (spec.body.length > 1024) problems.push('Body is longer than 1,024 characters');
  if ((spec.header_text ?? '').length > 60) problems.push('Header is longer than 60 characters');
  if ((spec.footer ?? '').length > 60) problems.push('Footer is longer than 60 characters');
  if (/\{\{\s*\}\}/.test(spec.body)) problems.push('Empty variable {{}}');
  if (spec.category === 'UTILITY' && /\b(offer|discount|% off|sale|free|deal|hurry|limited time|cashback)\b/i.test(spec.body)) problems.push('Utility wording contains marketing words (offer, discount, free…): Meta may reclassify it as marketing');
  if (/^\s*\{\{/.test(spec.body) && !/^\s*\{\{\s*business\s*\}\}/.test(spec.body)) problems.push('Meta rejects templates that start with a variable');
  if (/\{\{\s*\w+\s*\}\}\s*$/.test(spec.body.trim()) && !/https?:|url\}\}\s*$/.test(spec.body.trim())) problems.push('Meta rejects templates that end with a variable; add closing words');
  return problems;
}

/** Rejection helper: compliant wording suggestion (deterministic rules; the AI rewrite is optional and human-approved). */
export function suggestCompliantWording(body: string, reason: string | null, category: WaTemplate['category']) {
  let s = body;
  if (category === 'UTILITY') s = s.replace(/\b(special |exclusive )?(offer|discount|deal|sale)s?\b/gi, 'update').replace(/\bfree\b/gi, 'included');
  if (/^\s*\{\{/.test(s) && !/^\s*\{\{\s*business/.test(s)) s = `Hello, ${s}`;
  if (/\{\{\s*\w+\s*\}\}\s*$/.test(s.trim())) s = `${s.trim()} Thank you.`;
  s = s.replace(/!{2,}/g, '!').replace(/\s{2,}/g, ' ');
  return { suggestion: s, reason: reason ?? null, note: 'Review before submitting: a new template name (next version) is created, because templates cannot be edited.' };
}

/**
 * Change wording = a new version (templates cannot be edited at ChatSync/Meta). The old version keeps sending until
 * the new one is approved. With business_id it is a per-salon override (Mode B numbers only).
 */
export async function saveTemplateVersion(ctx: Ctx, input: { key: string; variant: 'A' | 'B'; body: string; business_id?: string | null; category?: WaTemplate['category']; header_text?: string | null; footer?: string | null; ab?: string | null; force?: boolean }) {
  if (input.business_id) requirePerm(ctx, input.business_id, 'campaigns.write');
  else if (!ctx.actor.platform) throw forbidden('Only VectorScale can change the shared template library');
  if (input.business_id && input.variant === 'A') throw badRequest('Per-salon wording overrides need the salon\'s own number (Mode B); Mode A uses the shared library');
  const base = await one<WaTemplate>(ctx, `SELECT * FROM wa.templates WHERE key = $1 AND variant = $2 AND (business_id IS NULL OR business_id = $3) ORDER BY version DESC LIMIT 1`, [input.key, input.variant, input.business_id ?? null]);
  const category = input.category ?? base?.category ?? CAT[typeInfo(input.key).category];
  const problems = lintTemplate({ body: input.body, category, header_text: input.header_text, footer: input.footer });
  if (problems.length && !input.force) throw badRequest(`Template wording problems: ${problems.join('; ')}`, { problems });
  const maxV = (await one<{ v: number }>(ctx, 'SELECT coalesce(max(version), 0)::int AS v FROM wa.templates WHERE key = $1 AND variant = $2', [input.key, input.variant]))!.v;
  const version = maxV + 1;
  const suffix = input.business_id ? `_${crypto.createHash('sha1').update(input.business_id).digest('hex').slice(0, 6)}` : '';
  const name = templateName(input.key, version, input.variant, `${suffix}${input.ab ? `_${input.ab}` : ''}`);
  const row = await one<WaTemplate>(ctx, `INSERT INTO wa.templates (business_id, key, variant, ab, version, name, category, header_text, body, footer, buttons, variables, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [input.business_id ?? null, input.key, input.variant, input.ab ?? null, version, name, category, input.header_text ?? null, input.body, input.footer ?? base?.footer ?? null,
      JSON.stringify(base?.buttons ?? buttonsFor(input.key, category)), templateVars(input.body), ctx.now]);
  await audit(ctx, { business_id: input.business_id ?? null, action: 'wa.template.version', entity: 'wa_template', entity_id: row!.id, before: base ? { name: base.name, body: base.body } : null, after: { name, body: input.body } });
  return row!;
}

/** Submit every active template a number needs (and not yet submitted) for approval. */
export async function submitTemplatesForNumber(ctx: Ctx, numberId: string, opts: { keys?: string[] } = {}) {
  const n = await getNumber(ctx, numberId);
  const params: unknown[] = [n.mode, numberId, n.business_id];
  let where = `t.status = 'active' AND t.variant = $1 AND (t.business_id IS NULL OR t.business_id = $3) AND NOT EXISTS (SELECT 1 FROM wa.template_submissions s WHERE s.template_id = t.id AND s.number_id = $2)`;
  if (opts.keys?.length) { params.push(opts.keys); where += ` AND t.key = ANY($${params.length})`; }
  const todo = await q<WaTemplate>(ctx, `SELECT t.* FROM wa.templates t WHERE ${where} ORDER BY t.key, t.version`, params);
  const results: { name: string; ok: boolean; error?: string }[] = [];
  for (const t of todo) {
    try {
      const created = await providerFor(n).createTemplate(numberRef(n), { name: t.name, category: t.category, language: t.language, header_text: t.header_text, body: t.body, footer: t.footer, buttons: t.buttons });
      await q(ctx, `INSERT INTO wa.template_submissions (template_id, number_id, business_id, provider_id, meta_id, variable_order, status, submitted_at) VALUES ($1,$2,$3,$4,$5,$6,'SUBMITTED',$7)`,
        [t.id, numberId, n.business_id, created.provider_id, created.meta_id, created.variable_order, ctx.now]);
      results.push({ name: t.name, ok: true });
    } catch (e) {
      const msg = e instanceof ProviderError ? `${e.code}: ${e.message}` : (e as Error).message;
      results.push({ name: t.name, ok: false, error: msg });
    }
  }
  await audit(ctx, { business_id: n.business_id, action: 'wa.template.submit', entity: 'wa_number', entity_id: numberId, after: { submitted: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length } });
  return { number_id: numberId, submitted: results.filter((r) => r.ok).length, results };
}

export async function submitTemplatesForBusiness(ctx: Ctx, businessId: string, opts: { keys?: string[] } = {}) {
  requirePerm(ctx, businessId, 'campaigns.write');
  const n = await numberForBusiness(ctx, businessId);
  if (!n) throw badRequest('No WhatsApp number is connected for this salon yet');
  if (!n.business_id && !ctx.actor.platform) throw forbidden('The shared number\'s templates are managed by VectorScale');
  return submitTemplatesForNumber(ctx, n.id, opts);
}

/** Template status sync (pending / approved / rejected with reason / paused). Run by the engine job. */
export async function syncTemplateStatuses(opts: { now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const subs = await withTx(SYSTEM, (ctx) => q(ctx, `SELECT s.*, t.name, t.key, t.body, t.category FROM wa.template_submissions s JOIN wa.templates t ON t.id = s.template_id
    WHERE s.status NOT IN ('REJECTED','DISABLED','DELETED') AND s.meta_id IS NOT NULL AND (s.checked_at IS NULL OR s.checked_at < $1) LIMIT 300`, [new Date(now.getTime() - 10 * 60_000)]), { now });
  let changed = 0;
  for (const s of subs) {
    await withTx(SYSTEM, async (ctx) => {
      const n = await getNumber(ctx, s.number_id);
      let st;
      try { st = await providerFor(n).templateStatus(numberRef(n), s.meta_id); } catch { await q(ctx, 'UPDATE wa.template_submissions SET checked_at = $2 WHERE id = $1', [s.id, now]); return; }
      const status = st.status === 'SUBMITTED' ? 'PENDING' : st.status;
      await q(ctx, 'UPDATE wa.template_submissions SET status = $2, quality = $3, rejected_reason = $4, checked_at = $5 WHERE id = $1', [s.id, status, st.quality, st.rejected_reason, now]);
      if (status !== s.status) { changed++; await templateStatusChanged(ctx, s, status, st.rejected_reason); }
    }, { now });
  }
  return { checked: subs.length, changed };
}

export async function templateStatusChanged(ctx: Ctx, s: { id: string; business_id: string | null; name: string; number_id: string }, status: string, reason: string | null) {
  const bid = s.business_id ?? (await one(ctx, `SELECT business_id FROM wa.conversations WHERE number_id = $1 LIMIT 1`, [s.number_id]))?.business_id ?? null;
  if (bid) await emit(ctx, bid, 'template.status_changed', s.id, { name: s.name, status, reason });
}

/** Apply a template status that arrived by webhook. */
export async function applyTemplateStatusEvent(ctx: Ctx, numberId: string, ev: { template_name: string; meta_id?: string | null; status: string; reason?: string | null }) {
  const s = await one(ctx, `SELECT s.*, t.name FROM wa.template_submissions s JOIN wa.templates t ON t.id = s.template_id WHERE s.number_id = $1 AND (t.name = $2 OR s.meta_id = $3)`, [numberId, ev.template_name, ev.meta_id ?? '']);
  if (!s) return null;
  await q(ctx, 'UPDATE wa.template_submissions SET status = $2, rejected_reason = $3, checked_at = $4 WHERE id = $1', [s.id, ev.status, ev.reason ?? null, ctx.now]);
  if (s.status !== ev.status) await templateStatusChanged(ctx, s, ev.status, ev.reason ?? null);
  return s;
}

export async function templateStatusBoard(ctx: Ctx, f: { business_id?: string; number_id?: string }) {
  const params: unknown[] = [];
  let where = '1=1';
  if (f.number_id) { params.push(f.number_id); where += ` AND s.number_id = $${params.length}`; }
  else if (f.business_id) {
    const n = await numberForBusiness(ctx, f.business_id);
    params.push(n?.id ?? '00000000-0000-0000-0000-000000000000'); where += ` AND s.number_id = $${params.length}`;
  }
  return q(ctx, `SELECT t.key, t.variant, t.version, t.name, t.category, t.ab, t.business_id IS NOT NULL AS salon_override, s.status, s.quality, s.rejected_reason, s.submitted_at, s.checked_at, s.number_id
    FROM wa.template_submissions s JOIN wa.templates t ON t.id = s.template_id WHERE ${where} ORDER BY t.key, t.version DESC`, params);
}

/**
 * The approved template for a message type on a number, with every variable filled. Prefers a salon override, then
 * the newest approved version; an A/B label in data.__ab picks that variant. Refuses to send with an empty variable
 * (ChatSync would deliver "-").
 */
export async function resolveTemplate(ctx: Ctx, businessId: string, number: NumberRow, key: string, data: Record<string, unknown>):
  Promise<{ template: { provider_id: string; name: string; variables: TemplateVar[] }; category: WaCategory } | { error: string; message: string }> {
  const ab = typeof data.__ab === 'string' ? data.__ab : null;
  const rows = await q(ctx, `SELECT t.*, s.provider_id, s.variable_order, s.status AS sub_status FROM wa.templates t JOIN wa.template_submissions s ON s.template_id = t.id AND s.number_id = $1
    WHERE t.key = $2 AND t.variant = $3 AND t.status = 'active' AND (t.business_id IS NULL OR t.business_id = $4) AND s.status IN ('APPROVED','FLAGGED')
    ORDER BY (t.ab IS NOT DISTINCT FROM $5) DESC, (t.business_id IS NOT NULL) DESC, t.version DESC LIMIT 1`, [number.id, key, number.mode, businessId, ab]);
  const t = rows[0];
  if (!t) {
    const paused = await one(ctx, `SELECT 1 FROM wa.templates t JOIN wa.template_submissions s ON s.template_id = t.id AND s.number_id = $1 WHERE t.key = $2 AND s.status IN ('PAUSED','DISABLED') LIMIT 1`, [number.id, key]);
    return paused ? { error: 'template_paused', message: `The ${key} template is paused on this number` } : { error: 'no_template', message: `No approved ${key} template on this number yet` };
  }
  const order: string[] = t.variable_order?.length ? t.variable_order : t.variables;
  const vars: TemplateVar[] = [];
  for (let i = 0; i < order.length; i++) {
    const name = order[i];
    const raw = data[name];
    const value = raw === undefined || raw === null ? '' : String(raw).trim();
    if (!value) return { error: 'missing_variable', message: `Template ${t.name} needs a value for {{${name}}}` };
    vars.push({ name, position: i + 1, value });
  }
  return { template: { provider_id: t.provider_id, name: t.name, variables: vars }, category: FROM_CAT[t.category as WaTemplate['category']] };
}

/** Make templates instantly "approved" on the fake provider (local demo and tests). */
export async function approveAllOnFake(ctx: Ctx, numberId: string) {
  const n = await getNumber(ctx, numberId);
  if (!(providerFor(n) instanceof FakeProvider)) throw badRequest('Only for the fake provider');
  await submitTemplatesForNumber(ctx, numberId);
  const subs = await q(ctx, 'SELECT id, meta_id FROM wa.template_submissions WHERE number_id = $1', [numberId]);
  for (const s of subs) {
    const st = await providerFor(n).templateStatus(numberRef(n), s.meta_id);
    await q(ctx, 'UPDATE wa.template_submissions SET status = $2, checked_at = $3 WHERE id = $1', [s.id, st.status, ctx.now]);
  }
  return { approved: subs.length };
}

export async function getTemplateByName(ctx: Ctx, name: string) {
  const t = await one<WaTemplate>(ctx, 'SELECT * FROM wa.templates WHERE name = $1', [name]);
  if (!t) throw notFound('Template');
  return t;
}

/**
 * Bulk submit across salons (spec §4.1), same shape as core's bulk operations: preview with dry_run, apply
 * (AI agents need approval when the policy says so, or for more than 5 salons), results per number.
 */
export async function bulkSubmitTemplates(ctx: Ctx, agencyId: string, input: { business_ids?: string[]; keys?: string[]; include_shared?: boolean }) {
  if (!hasAgencyPerm(ctx, agencyId, 'agency.write') && !ctx.actor.platform) throw forbidden();
  const bizs = await q(ctx, `SELECT id, name FROM businesses WHERE agency_id = $1 AND status = 'active' ${input.business_ids?.length ? 'AND id = ANY($2)' : ''} ORDER BY name`, input.business_ids?.length ? [agencyId, input.business_ids] : [agencyId]);
  const numbers: { number_id: string; label: string }[] = [];
  for (const b of bizs) {
    const n = await one<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE business_id = $1 AND status IN ('connected','pending') ORDER BY status = 'connected' DESC LIMIT 1`, [b.id]);
    if (n) numbers.push({ number_id: n.id, label: b.name });
  }
  if (input.include_shared && ctx.actor.platform) for (const n of await q(ctx, `SELECT id FROM wa.numbers WHERE business_id IS NULL AND status IN ('connected','pending')`)) numbers.push({ number_id: n.id, label: 'Shared number (Mode A)' });
  if (await agentNeedsApproval(ctx, agencyId, 'template.submit', numbers.length)) {
    const ap = await requestApproval(ctx, { agency_id: agencyId, type: 'wa.templates.bulk_submit', approver_level: 'agency', summary: `Submit WhatsApp templates${input.keys?.length ? ` (${input.keys.join(', ')})` : ''} to ${numbers.length} numbers`, payload: { agency_id: agencyId, input } });
    return { approval_required: true, approval_id: ap.id, numbers: numbers.length };
  }
  const results = [];
  for (const n of numbers) results.push({ ...n, ...(await submitTemplatesForNumber(ctx, n.number_id, { keys: input.keys })) });
  return { numbers: numbers.length, submitted: results.reduce((a, r) => a + r.submitted, 0), results };
}
registerApprovalExecutor('wa.templates.bulk_submit', (ctx, p: any) => bulkSubmitTemplates(ctx, p.agency_id, p.input));
