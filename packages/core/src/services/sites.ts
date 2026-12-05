import { one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, forbidden, notFound } from '../errors.ts';
import { deepMerge, localDate } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { checkPalette, autoFixPalette, deriveTokens, CONTRAST_RULES } from '../palette.js';
import { publicStaff } from './staffPublic.ts';
import { mediaUrl } from './links.ts';
import { popularServices } from './availability.ts';

/**
 * A site = template (shared, versioned, edited centrally) + per-business overrides + content.
 * Overrides never copy the template, so template edits reach every site that has not overridden that value.
 *
 * draft / published shape:
 *   { overrides: { theme?: {...}, sections?: { [sectionId]: { enabled?, props?, order? } } },
 *     content: { about?, hero_image?, gallery?: string[], faq?: {q,a}[], testimonials?: {name,text,rating}[], announcement? },
 *     custom_css: string, custom_home_html: string | null, seo?: { title?, description? } }
 */
export interface SiteDoc {
  overrides: { theme?: Record<string, any>; sections?: Record<string, { enabled?: boolean; props?: Record<string, any>; order?: number }> };
  content: Record<string, any>;
  custom_css: string;
  custom_home_html: string | null;
  seo?: { title?: string; description?: string };
}
const EMPTY: SiteDoc = { overrides: {}, content: {}, custom_css: '', custom_home_html: null };

export function normalizeDoc(d: any): SiteDoc {
  return { ...EMPTY, ...(d ?? {}), overrides: d?.overrides ?? {}, content: d?.content ?? {} };
}

/** Merge template config with overrides. Returns the config and which paths were overridden. */
export function resolveConfig(templateConfig: any, doc: SiteDoc) {
  const overridden: string[] = [];
  const theme = deepMerge(templateConfig.theme ?? {}, doc.overrides.theme ?? {});
  const walk = (o: any, prefix: string) => { for (const [k, v] of Object.entries(o ?? {})) { if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${prefix}.${k}`); else overridden.push(`${prefix}.${k}`); } };
  walk(doc.overrides.theme, 'theme');
  const so = doc.overrides.sections ?? {};
  const sections = (templateConfig.sections ?? []).map((s: any, i: number) => {
    const o = so[s.id];
    if (o) walk(o, `sections.${s.id}`);
    return { ...s, enabled: o?.enabled ?? s.enabled, props: deepMerge(s.props ?? {}, o?.props ?? {}), order: o?.order ?? i };
  }).sort((a: any, b: any) => a.order - b.order);
  return { theme, sections, overridden };
}

async function siteRow(ctx: Ctx, businessId: string) {
  const s = await one(ctx, `SELECT s.*, t.key AS template_key, t.name AS template_name, t.config AS template_config, t.version AS template_version
    FROM sites s JOIN site_templates t ON t.id = s.template_id WHERE s.business_id = $1`, [businessId]);
  if (!s) throw notFound('Site');
  return s;
}

export async function getSite(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'site.read');
  const s = await siteRow(ctx, businessId);
  const draft = normalizeDoc(s.draft);
  const resolved = resolveConfig(s.template_config, draft);
  const versions = await q(ctx, 'SELECT version, note, actor, created_at FROM site_versions WHERE business_id = $1 ORDER BY version DESC LIMIT 20', [businessId]);
  const dirty = JSON.stringify(normalizeDoc(s.published)) !== JSON.stringify(draft) || !s.published;
  return { template: { id: s.template_id, key: s.template_key, name: s.template_name, version: s.template_version, ui: s.template_config?.ui_template ?? null }, draft, resolved, published_version: s.published_version, has_unpublished_changes: dirty, versions, palette: paletteReport(s.template_config, resolved.theme) };
}

/** Published (or, for preview, draft) site for rendering. */
export async function siteForRender(ctx: Ctx, businessId: string, opts: { preview?: boolean } = {}) {
  const s = await siteRow(ctx, businessId);
  const doc = normalizeDoc(opts.preview ? s.draft : s.published);
  if (!opts.preview && !s.published) return null;
  return { template_key: s.template_key, ui_template: (s.template_config?.ui_template ?? null) as string | null, doc, ...resolveConfig(s.template_config, doc) };
}

/** Contrast check, auto-fixed palette and derived tokens for a site that uses a UI template (null for the older templates). */
export function paletteReport(templateConfig: any, theme: any) {
  if (!templateConfig?.ui_template) return null;
  const rules = templateConfig.contrast_rules ?? CONTRAST_RULES;
  const colors = theme.colors ?? {};
  const check = checkPalette(colors, rules);
  const fixed = autoFixPalette(colors, rules);
  return { ok: check.ok, issues: check.issues, fixed: check.ok ? colors : fixed, derived: deriveTokens(check.ok ? colors : fixed), derived_current: deriveTokens(colors) };
}

export async function sitePalette(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'site.read');
  const s = await siteRow(ctx, businessId);
  return paletteReport(s.template_config, resolveConfig(s.template_config, normalizeDoc(s.draft)).theme);
}

/** Splash (loading screen) media must be the salon's own: a Lottie file and/or a logo image. */
async function validateSplash(ctx: Ctx, businessId: string, splash: any) {
  if (splash == null) return;
  if (typeof splash !== 'object') throw badRequest('Loading screen settings are invalid');
  if (splash.background !== undefined && splash.background !== null && !/^#[0-9a-fA-F]{6}$/.test(splash.background)) throw badRequest('Loading screen colour must be a hex value');
  for (const [key, mime] of [['lottie_media_id', 'application/json'], ['logo_media_id', null]] as const) {
    const id = splash[key];
    if (!id) continue;
    const m = await one(ctx, 'SELECT mime FROM media_assets WHERE id = $1 AND business_id = $2', [id, businessId]);
    if (!m) throw badRequest(`Upload for ${key} not found`);
    if (mime && m.mime !== mime) throw badRequest('The loading animation must be a Lottie JSON file');
    if (!mime && m.mime === 'application/json') throw badRequest('The logo must be an image');
  }
}

function validateDoc(doc: SiteDoc, f: Record<string, any>) {
  if ((doc.custom_css || doc.custom_home_html) && !f['site.custom_code']) throw forbidden('Custom code is not enabled for this plan');
  if (doc.custom_css && /<\/?script|expression\(|javascript:/i.test(doc.custom_css)) throw badRequest('Custom CSS cannot contain scripts');
  if (doc.custom_css.length > 50000) throw badRequest('Custom CSS too large');
  if (doc.custom_home_html && /<script|on\w+\s*=|javascript:/i.test(doc.custom_home_html)) throw badRequest('Custom homepage cannot contain scripts or inline handlers');
  for (const [k, v] of Object.entries(doc.overrides.theme?.colors ?? {})) if (typeof v !== 'string' || !/^#[0-9a-fA-F]{3,8}$/.test(v)) throw badRequest(`Colour ${k} must be a hex value`);
}

/** Patch the draft. `patch` is deep-merged; pass null for a key to reset it to the template value. */
export async function updateSiteDraft(ctx: Ctx, businessId: string, patch: Partial<SiteDoc>) {
  requirePerm(ctx, businessId, 'site.write');
  const s = await siteRow(ctx, businessId);
  const before = normalizeDoc(s.draft);
  const next = normalizeDoc(prune(deepMerge(before, patch)));
  validateDoc(next, await flags(ctx, businessId));
  await validateSplash(ctx, businessId, next.content?.splash);
  await q(ctx, 'UPDATE sites SET draft = $2, updated_at = $3 WHERE business_id = $1', [businessId, JSON.stringify(next), ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'site.draft', entity: 'site', entity_id: s.id, before, after: next });
  return getSite(ctx, businessId);
}

/** Remove keys explicitly set to null (= reset to template). */
function prune(o: any): any {
  if (Array.isArray(o) || o === null || typeof o !== 'object') return o;
  const out: any = {};
  for (const [k, v] of Object.entries(o)) { if (v === null && k !== 'custom_home_html') continue; out[k] = prune(v); }
  return out;
}

export async function publishSite(ctx: Ctx, businessId: string, note?: string) {
  requirePerm(ctx, businessId, 'site.write');
  const s = await siteRow(ctx, businessId);
  const doc = normalizeDoc(s.draft);
  const report = paletteReport(s.template_config, resolveConfig(s.template_config, doc).theme);
  if (report && !report.ok) throw badRequest(`Some colours are hard to read: ${report.issues.map((i) => i.message).join('; ')}. Use the auto-fix in the colour editor, or change the colours.`);
  const version = s.published_version + 1;
  await q(ctx, 'INSERT INTO site_versions (business_id, version, template_id, content, note, actor, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [businessId, version, s.template_id, JSON.stringify(doc), note ?? null, ctx.actor.name, ctx.now]);
  await q(ctx, 'UPDATE sites SET published = $2, published_version = $3, updated_at = $4 WHERE business_id = $1', [businessId, JSON.stringify(doc), version, ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'site.publish', entity: 'site', entity_id: s.id, before: s.published, after: doc, reason: note });
  await emit(ctx, businessId, 'site.published', s.id, { version });
  await q(ctx, `INSERT INTO onboarding_steps (business_id, step, done_at) VALUES ($1, 'site_published', $2) ON CONFLICT DO NOTHING`, [businessId, ctx.now]);
  return { version };
}

/** Re-publish an earlier version (also restores the draft and the template used then). */
export async function rollbackSite(ctx: Ctx, businessId: string, version: number) {
  requirePerm(ctx, businessId, 'site.write');
  const v = await one(ctx, 'SELECT * FROM site_versions WHERE business_id = $1 AND version = $2', [businessId, version]);
  if (!v) throw notFound('Site version');
  await q(ctx, 'UPDATE sites SET draft = $2, template_id = $3 WHERE business_id = $1', [businessId, JSON.stringify(v.content), v.template_id]);
  return publishSite(ctx, businessId, `Rollback to version ${version}`);
}

export async function discardSiteDraft(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'site.write');
  const s = await siteRow(ctx, businessId);
  await q(ctx, 'UPDATE sites SET draft = $2 WHERE business_id = $1', [businessId, JSON.stringify(normalizeDoc(s.published))]);
  return getSite(ctx, businessId);
}

/** Switch the business to another template (overrides kept; section overrides for missing sections are ignored). */
export async function setSiteTemplate(ctx: Ctx, businessId: string, templateKey: string) {
  requirePerm(ctx, businessId, 'site.write');
  const b = await one(ctx, 'SELECT vertical FROM businesses WHERE id = $1', [businessId]);
  const t = await one(ctx, 'SELECT * FROM site_templates WHERE key = $1', [templateKey]);
  if (!t) throw notFound('Template');
  if (t.vertical !== b.vertical && t.vertical !== '*') throw badRequest('Template is for another business type');
  const s = await siteRow(ctx, businessId);
  await q(ctx, 'UPDATE sites SET template_id = $2, updated_at = $3 WHERE business_id = $1', [businessId, t.id, ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'site.template', entity: 'site', entity_id: s.id, before: { template: s.template_key }, after: { template: t.key } });
  return getSite(ctx, businessId);
}

// ───────── Templates (platform, edited centrally; changes reach every site) ─────────
export async function listSiteTemplates(ctx: Ctx, vertical?: string) {
  return q(ctx, `SELECT t.id, t.key, t.name, t.vertical, t.version, t.updated_at, (SELECT count(*)::int FROM sites s WHERE s.template_id = t.id) AS sites
    FROM site_templates t ${vertical ? 'WHERE vertical = $1' : ''} ORDER BY vertical, name`, vertical ? [vertical] : []);
}

export async function getSiteTemplate(ctx: Ctx, key: string) {
  const t = await one(ctx, 'SELECT * FROM site_templates WHERE key = $1', [key]);
  if (!t) throw notFound('Template');
  t.versions = await q(ctx, 'SELECT version, actor, created_at FROM site_template_versions WHERE template_id = $1 ORDER BY version DESC', [t.id]);
  return t;
}

export async function updateSiteTemplate(ctx: Ctx, key: string, input: { config?: any; patch?: any; name?: string }) {
  if (!ctx.actor.platform) throw forbidden('Only VectorScale platform admins can edit shared templates');
  const t = await one(ctx, 'SELECT * FROM site_templates WHERE key = $1 FOR UPDATE', [key]);
  if (!t) throw notFound('Template');
  const config = input.config ?? deepMerge(t.config, input.patch ?? {});
  if (!config.theme || !Array.isArray(config.sections)) throw badRequest('Template config needs theme and sections');
  const ids = new Set<string>();
  for (const s of config.sections) { if (!s.id || !s.type) throw badRequest('Each section needs id and type'); if (ids.has(s.id)) throw badRequest(`Duplicate section ${s.id}`); ids.add(s.id); }
  const version = t.version + 1;
  await q(ctx, 'UPDATE site_templates SET config = $2, version = $3, name = $4, updated_at = $5 WHERE id = $1', [t.id, JSON.stringify(config), version, input.name ?? t.name, ctx.now]);
  await q(ctx, 'INSERT INTO site_template_versions (template_id, version, config, actor, created_at) VALUES ($1,$2,$3,$4,$5)', [t.id, version, JSON.stringify(config), ctx.actor.name, ctx.now]);
  await audit(ctx, { business_id: null, action: 'template.update', entity: 'site_template', entity_id: t.id, before: t.config, after: config });
  return { key, version };
}

export async function rollbackSiteTemplate(ctx: Ctx, key: string, version: number) {
  const t = await one(ctx, 'SELECT id FROM site_templates WHERE key = $1', [key]);
  if (!t) throw notFound('Template');
  const v = await one(ctx, 'SELECT config FROM site_template_versions WHERE template_id = $1 AND version = $2', [t.id, version]);
  if (!v) throw notFound('Template version');
  return updateSiteTemplate(ctx, key, { config: v.config });
}

// ───────── Public site data ─────────
/** Everything the public site renderer needs, read with the public actor. */
export async function publicSiteData(ctx: Ctx, businessId: string, opts: { preview?: boolean } = {}) {
  const b = await one(ctx, 'SELECT id, name, slug, vertical, plan, profile, status, timezone FROM businesses WHERE id = $1', [businessId]);
  if (!b) throw notFound('Business');
  const site = await siteForRender(ctx, businessId, opts);
  const f = await flags(ctx, businessId);
  const cats = await q(ctx, `SELECT id, name, kind, icon FROM catalogue_categories WHERE business_id = $1 ORDER BY sort, name`, [businessId]);
  const items = await q(ctx, `SELECT id, category_id, name, description, kind, price_type, price_paise, min_price_paise, max_price_paise, duration_min, photo_url FROM catalogue_items WHERE business_id = $1 AND active ORDER BY sort, name`, [businessId]);
  const variants = await q(ctx, `SELECT id, item_id, name, price_paise, duration_min FROM item_variants WHERE business_id = $1 AND active ORDER BY sort, name`, [businessId]);
  const menu = cats.map((c: any) => ({ ...c, items: items.filter((i: any) => i.category_id === c.id).map((i: any) => ({ ...i, variants: variants.filter((v: any) => v.item_id === i.id) })) })).filter((c: any) => c.items.length);
  const other = items.filter((i: any) => !i.category_id || !cats.some((c: any) => c.id === i.category_id));
  if (other.length) menu.push({ id: null, name: 'Other', kind: 'service', items: other.map((i: any) => ({ ...i, variants: variants.filter((v: any) => v.item_id === i.id) })) });
  const offers = await q(ctx, `SELECT id, name, code, kind, value, valid_to, min_bill_paise FROM offers WHERE business_id = $1 AND active AND show_on_site AND (valid_to IS NULL OR valid_to >= $2::date) AND (valid_from IS NULL OR valid_from <= $2::date) AND (max_uses IS NULL OR uses < max_uses)`, [businessId, localDate(ctx.now, b.timezone)]);
  const products = await q(ctx, `SELECT id, type, name, price_paise, credit_paise, validity_days, description FROM stored_value_products WHERE business_id = $1 AND active AND show_on_site ORDER BY type, price_paise`, [businessId]);
  const staff = await publicStaff(ctx, businessId);
  for (const x of staff) Object.assign(x, { role_label: x.title, level: x.level });
  const rep = await one(ctx, `SELECT rating::float AS rating, review_count FROM reputation_snapshots WHERE business_id = $1 ORDER BY date DESC, created_at DESC LIMIT 1`, [businessId]);
  const domain = await one(ctx, `SELECT host FROM domains WHERE business_id = $1 AND status = 'active' ORDER BY verified_at DESC LIMIT 1`, [businessId]);
  const splash = site ? await resolveSplash(ctx, businessId, site.doc.content?.splash) : null;
  const popular = site?.template_key && (site as any).ui_template ? await popularServices(ctx, businessId, 6) : [];
  return { business: b, site, flags: f, menu, offers, products, staff, reputation: rep, domain: domain?.host ?? null, splash, popular };
}

/** Loading-screen settings with media ids turned into URLs. */
export async function resolveSplash(ctx: Ctx, businessId: string, splash: any) {
  const url = async (id: string | undefined) => {
    if (!id) return null;
    const m = await one(ctx, 'SELECT storage_key FROM media_assets WHERE id = $1 AND business_id = $2', [id, businessId]);
    return m ? mediaUrl(m.storage_key) : null;
  };
  return { lottie_url: await url(splash?.lottie_media_id), logo_url: await url(splash?.logo_media_id), background: (splash?.background as string | undefined) ?? null };
}

/** Check any set of colours against the template's contrast rules (live colour editor). */
export async function checkColors(ctx: Ctx, businessId: string, colors: Record<string, string>) {
  requirePerm(ctx, businessId, 'site.read');
  for (const [k, v] of Object.entries(colors ?? {})) if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) throw badRequest(`Colour ${k} must be a hex value like #C0525A`);
  const s = await siteRow(ctx, businessId);
  const rules = s.template_config?.contrast_rules ?? CONTRAST_RULES;
  const check = checkPalette(colors, rules);
  return { ok: check.ok, issues: check.issues, fixed: check.ok ? colors : autoFixPalette(colors, rules), derived: deriveTokens(check.ok ? colors : autoFixPalette(colors, rules)) };
}
