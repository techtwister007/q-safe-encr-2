import { needsApproval, one, q, requireAgencyPerm, requirePerm, type Ctx } from '../context.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { normalizePhone } from '../util.ts';
import { audit } from './audit.ts';
import { setFlag } from './flags.ts';
import { overrideTemplate } from './messaging.ts';
import { registerApprovalExecutor, requestApproval } from './approvals.ts';
import { normalizeDoc, publishSite, setSiteTemplate, updateSiteDraft } from './sites.ts';
import { updateBusiness } from './tenancy.ts';

// ───────── Health table ─────────
/** One row per client business with the signals the agency needs to act on. */
export async function agencyHealth(ctx: Ctx, agencyId: string, f: { tag?: string; plan?: string; vertical?: string } = {}) {
  requireAgencyPerm(ctx, agencyId, 'agency.read');
  const now = ctx.now;
  const d7 = new Date(now.getTime() - 7 * 86400000), d14 = new Date(now.getTime() - 14 * 86400000);
  const params: unknown[] = [agencyId, now, d7, d14];
  let where = 'b.agency_id = $1';
  if (f.tag) { params.push(f.tag); where += ` AND $${params.length} = ANY(b.tags)`; }
  if (f.plan) { params.push(f.plan); where += ` AND b.plan = $${params.length}`; }
  if (f.vertical) { params.push(f.vertical); where += ` AND b.vertical = $${params.length}`; }
  const rows = await q(ctx, `SELECT b.id, b.name, b.slug, b.plan, b.vertical, b.status, b.tags, b.created_at,
      (SELECT max(created_at) FROM orders o WHERE o.business_id = b.id) AS last_bill_at,
      (SELECT count(*)::int FROM orders o WHERE o.business_id = b.id AND o.status = 'completed' AND o.created_at >= $3) AS bills_7d,
      (SELECT coalesce(sum(total_paise),0)::int FROM orders o WHERE o.business_id = b.id AND o.status = 'completed' AND o.created_at >= $3) AS sales_7d,
      (SELECT coalesce(sum(total_paise),0)::int FROM orders o WHERE o.business_id = b.id AND o.status = 'completed' AND o.created_at >= $4 AND o.created_at < $3) AS sales_prev_7d,
      (SELECT count(*)::int FROM closings c WHERE c.business_id = b.id AND c.submitted_at >= $3) AS closings_7d,
      (SELECT count(*)::int FROM message_requests m WHERE m.business_id = b.id AND m.status = 'pending' AND m.send_after < $2::timestamptz - interval '1 hour') AS outbox_stuck,
      (SELECT count(*)::int FROM message_requests m WHERE m.business_id = b.id AND m.status = 'failed' AND m.created_at >= $3) AS messages_failed_7d,
      (SELECT count(*)::int FROM message_requests m WHERE m.business_id = b.id AND m.status IN ('dispatched','sent','delivered','read') AND m.created_at >= $3) AS messages_sent_7d,
      (SELECT count(*)::int FROM complaints k WHERE k.business_id = b.id AND k.status <> 'resolved') AS open_complaints,
      (SELECT count(*)::int FROM approvals a WHERE a.business_id = b.id AND a.status = 'pending') AS pending_approvals,
      (SELECT count(*)::int FROM leads l WHERE l.business_id = b.id AND l.status = 'new') AS open_leads,
      (SELECT published_version FROM sites s WHERE s.business_id = b.id) AS site_version,
      (SELECT rating::float FROM reputation_snapshots r WHERE r.business_id = b.id ORDER BY date DESC, created_at DESC LIMIT 1) AS rating,
      (SELECT count(*)::int FROM link_events e WHERE e.business_id = b.id AND e.event = 'open' AND e.created_at >= $3) AS taps_7d
    FROM businesses b WHERE ${where} ORDER BY b.name`, params);
  const out = [];
  for (const r of rows) {
    const onboarding = await onboardingChecklist(ctx, r.id, { skipPerm: true });
    const alerts: string[] = [];
    if (r.status === 'paused') alerts.push('Paused');
    if (!r.last_bill_at) alerts.push('No bills yet');
    else if (new Date(r.last_bill_at) < new Date(now.getTime() - 3 * 86400000)) alerts.push('No bills in 3+ days');
    if (r.bills_7d > 0 && r.closings_7d < 3) alerts.push('Day closing not being done');
    if (r.outbox_stuck) alerts.push(`${r.outbox_stuck} messages stuck (WhatsApp system not pulling?)`);
    if (r.messages_failed_7d) alerts.push(`${r.messages_failed_7d} messages failed`);
    if (r.open_complaints) alerts.push(`${r.open_complaints} open complaints`);
    if (r.pending_approvals) alerts.push(`${r.pending_approvals} approvals waiting`);
    if (!r.site_version) alerts.push('Site not published');
    if (r.sales_prev_7d > 0 && r.sales_7d < r.sales_prev_7d * 0.7) alerts.push('Sales down 30%+ week on week');
    const score = Math.max(0, 100 - alerts.filter((a) => a !== 'Paused').length * 12 - (100 - onboarding.percent) / 4);
    out.push({ ...r, onboarding_percent: onboarding.percent, alerts, health_score: Math.round(score) });
  }
  return out;
}

// ───────── Onboarding checklist ─────────
type OnboardingCheck = (ctx: Ctx, businessId: string) => Promise<{ key: string; label: string; done: boolean; required?: boolean }[]>;
const extraOnboarding: OnboardingCheck[] = [];
/** Add checklist items (or auto-complete existing ones) from another module. */
export function registerOnboardingSteps(fn: OnboardingCheck) { extraOnboarding.push(fn); }

const STEPS = [
  { key: 'profile', label: 'Profile: address, phone, hours, review link', auto: true },
  { key: 'menu', label: 'Services & prices added', auto: true },
  { key: 'staff', label: 'Stylists added', auto: true },
  { key: 'team_logins', label: 'Owner & reception logins / PINs', auto: true },
  { key: 'customers_imported', label: 'Existing customers imported', auto: true },
  { key: 'cards', label: 'Prepaid / package / membership set up (optional)', auto: true },
  { key: 'site_published', label: 'Website published', auto: true },
  { key: 'links_created', label: 'NFC / QR cards created', auto: true },
  { key: 'whatsapp_connected', label: 'WhatsApp connected (shared or own number)', auto: false },
  { key: 'first_bill', label: 'First bill made', auto: true },
  { key: 'first_closing', label: 'First day closing', auto: true },
  { key: 'training', label: 'Team trained', auto: false },
];

export async function onboardingChecklist(ctx: Ctx, businessId: string, opts: { skipPerm?: boolean } = {}) {
  if (!opts.skipPerm) requirePerm(ctx, businessId, 'business.read');
  const b = await one(ctx, 'SELECT profile FROM businesses WHERE id = $1', [businessId]);
  if (!b) throw notFound('Business');
  const p = b.profile ?? {};
  const c = await one(ctx, `SELECT
      (SELECT count(*)::int FROM catalogue_items WHERE business_id = $1 AND active) AS items,
      (SELECT count(*)::int FROM staff WHERE business_id = $1 AND active) AS staff,
      (SELECT count(*)::int FROM business_members WHERE business_id = $1 AND active) AS members,
      (SELECT count(*)::int FROM customers WHERE business_id = $1 AND source = 'import') AS imported,
      (SELECT count(*)::int FROM stored_value_products WHERE business_id = $1) AS products,
      (SELECT published_version FROM sites WHERE business_id = $1) AS site,
      (SELECT count(*)::int FROM smart_links WHERE business_id = $1) AS links,
      (SELECT count(*)::int FROM orders WHERE business_id = $1) AS orders,
      (SELECT count(*)::int FROM closings WHERE business_id = $1) AS closings`, [businessId]);
  const manual = new Set((await q(ctx, 'SELECT step FROM onboarding_steps WHERE business_id = $1', [businessId])).map((r: any) => r.step));
  const auto: Record<string, boolean> = {
    profile: !!(p.address && p.phone && p.google_review_url), menu: c.items > 0, staff: c.staff > 0, team_logins: c.members >= 1,
    customers_imported: c.imported > 0, cards: c.products > 0, site_published: c.site > 0, links_created: c.links > 0, first_bill: c.orders > 0, first_closing: c.closings > 0,
  };
  const steps: { key: string; label: string; auto: boolean; done: boolean; required?: boolean }[] = STEPS.map((s) => ({ ...s, done: !!auto[s.key] || manual.has(s.key) }));
  // other modules (the WhatsApp engine) add their own checks, or complete existing ones automatically
  for (const fn of extraOnboarding) {
    for (const x of await fn(ctx, businessId)) {
      const i = steps.findIndex((s) => s.key === x.key);
      if (i >= 0) steps[i] = { ...steps[i], done: steps[i].done || x.done, auto: true };
      else steps.push({ ...x, auto: true, done: x.done || manual.has(x.key) });
    }
  }
  return { steps, percent: Math.round((steps.filter((s) => s.done).length / steps.length) * 100) };
}

export async function setOnboardingStep(ctx: Ctx, businessId: string, step: string, done: boolean) {
  requirePerm(ctx, businessId, 'business.settings');
  if (!STEPS.some((s) => s.key === step)) throw badRequest('Unknown step');
  if (done) await q(ctx, 'INSERT INTO onboarding_steps (business_id, step, done_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [businessId, step, ctx.now]);
  else await q(ctx, 'DELETE FROM onboarding_steps WHERE business_id = $1 AND step = $2', [businessId, step]);
  return onboardingChecklist(ctx, businessId);
}

// ───────── Bulk operations (preview → apply → rollback) ─────────
export interface BulkFilter { business_ids?: string[]; tags?: string[]; plan?: string; vertical?: string; status?: string }
export type BulkChange =
  | { kind: 'flag'; key: string; value: unknown }
  | { kind: 'site'; patch: any; publish?: boolean }
  | { kind: 'message_template'; key: string; body: string | null }
  | { kind: 'site_template'; template_key: string; palette?: Record<string, string | null>; publish?: boolean }
  | { kind: 'business'; patch: { plan?: string; tags_add?: string[]; tags_remove?: string[]; status?: 'active' | 'paused' } };

export async function bulkTargets(ctx: Ctx, agencyId: string, f: BulkFilter) {
  requireAgencyPerm(ctx, agencyId, 'agency.read');
  const params: unknown[] = [agencyId];
  let where = 'agency_id = $1';
  if (f.business_ids?.length) { params.push(f.business_ids); where += ` AND id = ANY($${params.length})`; }
  if (f.tags?.length) { params.push(f.tags); where += ` AND tags && $${params.length}`; }
  if (f.plan) { params.push(f.plan); where += ` AND plan = $${params.length}`; }
  if (f.vertical) { params.push(f.vertical); where += ` AND vertical = $${params.length}`; }
  if (f.status) { params.push(f.status); where += ` AND status = $${params.length}`; }
  return q(ctx, `SELECT id, name, slug, plan, tags, status FROM businesses WHERE ${where} ORDER BY name`, params);
}

async function currentValue(ctx: Ctx, businessId: string, ch: BulkChange) {
  switch (ch.kind) {
    case 'flag': return (await one(ctx, `SELECT value FROM flag_values WHERE scope_type = 'business' AND scope_key = $1 AND key = $2`, [businessId, ch.key]))?.value ?? null;
    case 'site': { const s = await one(ctx, 'SELECT draft, published_version FROM sites WHERE business_id = $1', [businessId]); return { draft: normalizeDoc(s?.draft), published_version: s?.published_version ?? 0 }; }
    case 'site_template': { const s = await one(ctx, 'SELECT s.draft, s.published_version, t.key AS template_key FROM sites s JOIN site_templates t ON t.id = s.template_id WHERE s.business_id = $1', [businessId]); return { draft: normalizeDoc(s?.draft), published_version: s?.published_version ?? 0, template_key: s?.template_key }; }
    case 'message_template': return (await one(ctx, 'SELECT body FROM message_templates WHERE business_id = $1 AND key = $2', [businessId, ch.key]))?.body ?? null;
    case 'business': { const b = await one(ctx, 'SELECT plan, tags, status FROM businesses WHERE id = $1', [businessId]); return { plan: b.plan, tags: b.tags, status: b.status }; }
  }
}

async function applyOne(ctx: Ctx, businessId: string, ch: BulkChange) {
  switch (ch.kind) {
    case 'flag': await setFlag(ctx, { type: 'business', key: businessId }, ch.key, ch.value); return;
    case 'site': await updateSiteDraft(ctx, businessId, ch.patch); if (ch.publish) await publishSite(ctx, businessId, 'Bulk update'); return;
    case 'message_template': await overrideTemplate(ctx, businessId, ch.key, ch.body); return;
    case 'site_template':
      await setSiteTemplate(ctx, businessId, ch.template_key);
      if (ch.palette) await updateSiteDraft(ctx, businessId, { overrides: { theme: { colors: ch.palette } } } as any);
      if (ch.publish) await publishSite(ctx, businessId, `Bulk template ${ch.template_key}`);
      return;
    case 'business': {
      const b = await one(ctx, 'SELECT tags FROM businesses WHERE id = $1', [businessId]);
      const tags = [...new Set([...(b.tags as string[]).filter((t) => !(ch.patch.tags_remove ?? []).includes(t)), ...(ch.patch.tags_add ?? [])])];
      await updateBusiness(ctx, businessId, { plan: ch.patch.plan, status: ch.patch.status, tags });
    }
  }
}

async function restoreOne(ctx: Ctx, businessId: string, ch: BulkChange, before: any) {
  switch (ch.kind) {
    case 'flag': await setFlag(ctx, { type: 'business', key: businessId }, ch.key, before); return;
    case 'site': {
      await q(ctx, 'UPDATE sites SET draft = $2 WHERE business_id = $1', [businessId, JSON.stringify(before.draft)]);
      if (ch.publish) {
        const v = await one(ctx, 'SELECT content FROM site_versions WHERE business_id = $1 AND version = $2', [businessId, before.published_version]);
        if (v) { await q(ctx, 'UPDATE sites SET draft = $2 WHERE business_id = $1', [businessId, JSON.stringify(v.content)]); await publishSite(ctx, businessId, 'Bulk rollback'); }
        await q(ctx, 'UPDATE sites SET draft = $2 WHERE business_id = $1', [businessId, JSON.stringify(before.draft)]);
      }
      return;
    }
    case 'message_template': await overrideTemplate(ctx, businessId, ch.key, before); return;
    case 'site_template': {
      await setSiteTemplate(ctx, businessId, before.template_key);
      await q(ctx, 'UPDATE sites SET draft = $2 WHERE business_id = $1', [businessId, JSON.stringify(before.draft)]);
      if (ch.publish) {
        const v = await one(ctx, 'SELECT content FROM site_versions WHERE business_id = $1 AND version = $2', [businessId, before.published_version]);
        if (v) { await q(ctx, 'UPDATE sites SET draft = $2 WHERE business_id = $1', [businessId, JSON.stringify(v.content)]); await publishSite(ctx, businessId, 'Bulk rollback'); }
        await q(ctx, 'UPDATE sites SET draft = $2 WHERE business_id = $1', [businessId, JSON.stringify(before.draft)]);
      }
      return;
    }
    case 'business': await updateBusiness(ctx, businessId, { plan: before.plan, tags: before.tags, status: before.status }); return;
  }
}

function validateChange(ch: BulkChange) {
  if (!ch || !['flag', 'site', 'site_template', 'message_template', 'business'].includes((ch as any).kind)) throw badRequest('change.kind must be flag, site, site_template, message_template or business');
}

/** Dry run: per-business before/after and any errors, nothing saved. */
export async function previewBulk(ctx: Ctx, agencyId: string, filter: BulkFilter, change: BulkChange) {
  requireAgencyPerm(ctx, agencyId, 'bulk.write');
  validateChange(change);
  const targets = await bulkTargets(ctx, agencyId, filter);
  const results = [];
  for (const t of targets) {
    await q(ctx, 'SAVEPOINT bulk_preview');
    try {
      const before = await currentValue(ctx, t.id, change);
      await applyOne(ctx, t.id, change);
      const after = await currentValue(ctx, t.id, change);
      results.push({ business_id: t.id, name: t.name, ok: true, before, after, changed: JSON.stringify(before) !== JSON.stringify(after) });
    } catch (e: any) {
      results.push({ business_id: t.id, name: t.name, ok: false, error: e.message });
    } finally {
      await q(ctx, 'ROLLBACK TO SAVEPOINT bulk_preview');
    }
  }
  return { targets: targets.length, will_change: results.filter((r: any) => r.ok && r.changed).length, errors: results.filter((r) => !r.ok).length, results };
}

/** Apply to all targets. Each business succeeds or fails on its own; before-values are kept for rollback. Agents need approval. */
export async function applyBulk(ctx: Ctx, agencyId: string, filter: BulkFilter, change: BulkChange, opts: { skipApproval?: boolean } = {}) {
  requireAgencyPerm(ctx, agencyId, 'bulk.write');
  validateChange(change);
  if (needsApproval(ctx) && !opts.skipApproval) {
    const preview = await previewBulk(ctx, agencyId, filter, change);
    const ap = await requestApproval(ctx, { agency_id: agencyId, type: 'bulk.apply', approver_level: 'agency', summary: `Bulk ${change.kind} change on ${preview.will_change} businesses`, payload: { agency_id: agencyId, filter, change, preview } });
    return { approval_required: true, approval_id: ap.id, preview };
  }
  const targets = await bulkTargets(ctx, agencyId, filter);
  const results = [], rollback = [];
  for (const t of targets) {
    await q(ctx, 'SAVEPOINT bulk_apply');
    try {
      const before = await currentValue(ctx, t.id, change);
      await applyOne(ctx, t.id, change);
      await q(ctx, 'RELEASE SAVEPOINT bulk_apply');
      results.push({ business_id: t.id, name: t.name, ok: true });
      rollback.push({ business_id: t.id, before });
    } catch (e: any) {
      await q(ctx, 'ROLLBACK TO SAVEPOINT bulk_apply');
      results.push({ business_id: t.id, name: t.name, ok: false, error: e.message });
    }
  }
  const op = await one(ctx, `INSERT INTO bulk_operations (agency_id, kind, filter, changes, results, rollback, actor, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [agencyId, change.kind, JSON.stringify(filter), JSON.stringify(change), JSON.stringify(results), JSON.stringify(rollback), ctx.actor.name, ctx.now]);
  await audit(ctx, { business_id: null, agency_id: agencyId, action: 'bulk.apply', entity: 'bulk_operation', entity_id: op.id, after: { change, applied: rollback.length, failed: results.length - rollback.length } });
  return { id: op.id, applied: rollback.length, failed: results.length - rollback.length, results };
}

registerApprovalExecutor('bulk.apply', (ctx, p: any) => applyBulk(ctx, p.agency_id, p.filter, p.change, { skipApproval: true }));

export async function rollbackBulk(ctx: Ctx, agencyId: string, id: string) {
  requireAgencyPerm(ctx, agencyId, 'bulk.write');
  const op = await one(ctx, 'SELECT * FROM bulk_operations WHERE id = $1 AND agency_id = $2 FOR UPDATE', [id, agencyId]);
  if (!op) throw notFound('Bulk operation');
  if (op.status === 'rolled_back') throw conflict('Already rolled back');
  const results = [];
  for (const r of op.rollback) {
    await q(ctx, 'SAVEPOINT bulk_rb');
    try { await restoreOne(ctx, r.business_id, op.changes, r.before); await q(ctx, 'RELEASE SAVEPOINT bulk_rb'); results.push({ business_id: r.business_id, ok: true }); }
    catch (e: any) { await q(ctx, 'ROLLBACK TO SAVEPOINT bulk_rb'); results.push({ business_id: r.business_id, ok: false, error: e.message }); }
  }
  await q(ctx, `UPDATE bulk_operations SET status = 'rolled_back', rolled_back_at = $2 WHERE id = $1`, [id, ctx.now]);
  await audit(ctx, { business_id: null, agency_id: agencyId, action: 'bulk.rollback', entity: 'bulk_operation', entity_id: id });
  return { id, restored: results.filter((r) => r.ok).length, results };
}

export async function listBulkOperations(ctx: Ctx, agencyId: string) {
  requireAgencyPerm(ctx, agencyId, 'agency.read');
  return q(ctx, 'SELECT id, kind, filter, changes, status, actor, created_at, rolled_back_at, jsonb_array_length(results) AS targets FROM bulk_operations WHERE agency_id = $1 ORDER BY created_at DESC LIMIT 100', [agencyId]);
}

// ───────── Network view (all clients together) ─────────
export async function networkSummary(ctx: Ctx, agencyId: string, days = 30) {
  requireAgencyPerm(ctx, agencyId, 'agency.read');
  const since = new Date(ctx.now.getTime() - days * 86400000);
  const totals = await one(ctx, `SELECT count(*)::int AS businesses, count(*) FILTER (WHERE status = 'active')::int AS active,
      count(*) FILTER (WHERE plan = 'premium')::int AS premium FROM businesses WHERE agency_id = $1`, [agencyId]);
  const activity = await one(ctx, `SELECT count(*)::int AS bills, coalesce(sum(o.total_paise),0)::bigint AS sales, count(DISTINCT o.customer_id)::int AS customers
    FROM orders o JOIN businesses b ON b.id = o.business_id WHERE b.agency_id = $1 AND o.status = 'completed' AND o.created_at >= $2`, [agencyId, since]);
  const messages = await one(ctx, `SELECT count(*) FILTER (WHERE m.status IN ('dispatched','sent','delivered','read'))::int AS sent, count(*) FILTER (WHERE m.status = 'failed')::int AS failed,
      count(*) FILTER (WHERE m.status = 'pending')::int AS pending FROM message_requests m JOIN businesses b ON b.id = m.business_id WHERE b.agency_id = $1 AND m.created_at >= $2`, [agencyId, since]);
  const byVertical = await q(ctx, `SELECT b.vertical, count(DISTINCT b.id)::int AS businesses, coalesce(sum(o.total_paise),0)::bigint AS sales FROM businesses b
    LEFT JOIN orders o ON o.business_id = b.id AND o.status = 'completed' AND o.created_at >= $2 WHERE b.agency_id = $1 GROUP BY 1`, [agencyId, since]);
  const top = await q(ctx, `SELECT b.id, b.name, coalesce(sum(o.total_paise),0)::bigint AS sales, count(o.id)::int AS bills FROM businesses b
    LEFT JOIN orders o ON o.business_id = b.id AND o.status = 'completed' AND o.created_at >= $2 WHERE b.agency_id = $1 GROUP BY 1,2 ORDER BY 3 DESC LIMIT 10`, [agencyId, since]);
  const persons = (await one(ctx, `SELECT count(DISTINCT c.person_id)::int AS n FROM customers c JOIN businesses b ON b.id = c.business_id WHERE b.agency_id = $1`, [agencyId])).n;
  return { days, ...totals, ...activity, unique_people: persons, messages, by_vertical: byVertical, top_businesses: top };
}

// ───────── Data export (the client owns their data) ─────────
const EXPORT_TABLES = ['customers', 'catalogue_categories', 'catalogue_items', 'item_variants', 'item_addons', 'staff', 'offers', 'stored_value_products', 'customer_entitlements',
  'ledger_entries', 'orders', 'order_lines', 'payments', 'bookings', 'booking_lines', 'closings', 'leads', 'feedback', 'complaints', 'consent_events', 'campaigns', 'smart_links'];

export async function exportBusinessData(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'data.export');
  const business = await one(ctx, 'SELECT id, name, slug, vertical, plan, profile, created_at FROM businesses WHERE id = $1', [businessId]);
  const data: Record<string, unknown[]> = {};
  for (const t of EXPORT_TABLES) data[t] = await q(ctx, `SELECT * FROM ${t} WHERE business_id = $1`, [businessId]);
  await audit(ctx, { business_id: businessId, action: 'data.export', entity: 'business', entity_id: businessId });
  return { exported_at: ctx.now.toISOString(), business, ...data } as { exported_at: string; business: any } & Record<string, any[]>;
}

export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // spreadsheet formula injection
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n';
}

export async function exportCustomersCsv(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'data.export');
  const rows = await q(ctx, `SELECT name, phone, gender, birthday, anniversary, whatsapp_consent, visits_count, total_spent_paise / 100.0 AS total_spent, first_visit_at, last_visit_at, tags, notes, source
    FROM customers WHERE business_id = $1 AND merged_into IS NULL ORDER BY name`, [businessId]);
  return toCsv(rows.map((r: any) => ({ ...r, tags: (r.tags ?? []).join(' ') })));
}


// ───────── Agency settings ─────────
/** Agency-wide settings. `alert_phone` receives low-rating and complaint alerts from every client (WhatsApp, via the outbox). */
export async function getAgencySettings(ctx: Ctx, agencyId: string) {
  requireAgencyPerm(ctx, agencyId, 'agency.read');
  const a = await one<{ id: string; name: string; settings: any }>(ctx, 'SELECT id, name, settings FROM agencies WHERE id = $1', [agencyId]);
  if (!a) throw notFound('Agency');
  return { id: a.id, name: a.name, alert_phone: a.settings?.alert_phone ?? null };
}

export async function updateAgencySettings(ctx: Ctx, agencyId: string, patch: { alert_phone?: string | null }) {
  requireAgencyPerm(ctx, agencyId, 'agency.write');
  const before = await getAgencySettings(ctx, agencyId);
  const next: Record<string, unknown> = {};
  if (patch.alert_phone !== undefined) {
    const p = patch.alert_phone ? normalizePhone(patch.alert_phone) : null;
    if (patch.alert_phone && !p) throw badRequest('Enter a valid mobile number for alerts');
    next.alert_phone = p;
  }
  // agencies rows are only writable by platform admins under RLS, so this goes through the owner-side helper
  await one(ctx, 'SELECT vs_set_agency_settings($1, $2::jsonb) AS ok', [agencyId, JSON.stringify(next)]);
  await audit(ctx, { agency_id: agencyId, action: 'agency.settings', entity: 'agency', entity_id: agencyId, before, after: next });
  return getAgencySettings(ctx, agencyId);
}
