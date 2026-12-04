import { hasAgencyPerm, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, conflict, forbidden, notFound } from '../errors.ts';
import { slugify } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { VERTICALS } from '../verticals/index.ts';

export const RESERVED_SLUGS = new Set(['api', 'app', 't', 'static', 'media', 'admin', 'login', 'mcp', 'health', 'sitemap.xml', 'robots.txt', 'favicon.ico', 'counter', 'owner', 'agency', 'manifest.json', 'sw.js', 'assets', 'docs']);

export async function createAgency(ctx: Ctx, input: { name: string; slug?: string }) {
  if (!ctx.actor.platform) throw forbidden('Only platform admins create agencies');
  const slug = input.slug ?? slugify(input.name);
  const row = await one(ctx, 'INSERT INTO agencies (name, slug) VALUES ($1,$2) RETURNING *', [input.name, slug]);
  await audit(ctx, { agency_id: row.id, action: 'agency.create', entity: 'agency', entity_id: row.id, after: row });
  return row;
}

export interface BusinessInput {
  agency_id: string; name: string; vertical?: string; plan?: 'basic' | 'premium'; slug?: string; tags?: string[];
  profile?: Record<string, unknown>; template_key?: string;
}

export async function createBusiness(ctx: Ctx, input: BusinessInput) {
  if (!hasAgencyPerm(ctx, input.agency_id, 'businesses.create')) throw forbidden();
  const vertical = input.vertical ?? 'salon';
  const v = VERTICALS[vertical];
  if (!v) throw badRequest(`Unknown vertical ${vertical}`);
  let slug = slugify(input.slug ?? input.name);
  if (!slug || RESERVED_SLUGS.has(slug)) throw badRequest('Choose a different web address');
  const taken = await one(ctx, 'SELECT 1 FROM businesses WHERE slug = $1', [slug]);
  if (taken) {
    if (input.slug) throw conflict(`Web address /${slug} is taken`);
    slug = `${slug}-${Math.floor(Math.random() * 900 + 100)}`;
  }
  const b = await one(ctx, `INSERT INTO businesses (agency_id, vertical, plan, name, slug, tags, profile) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [input.agency_id, vertical, input.plan ?? 'basic', input.name, slug, input.tags ?? [], JSON.stringify(input.profile ?? {})]);
  // the creator's actor needs scope to the new business for the rest of the transaction
  if (!ctx.actor.platform && !ctx.actor.businessIds.includes(b.id)) {
    ctx.actor.businessIds.push(b.id);
    ctx.actor.perms[b.id] = ctx.actor.perms[ctx.actor.businessIds[0]] ?? [];
    ctx.actor.roles[b.id] = 'agency';
    await ctx.db.query(`SELECT set_config('app.business_ids', $1, true)`, [ctx.actor.businessIds.join(',')]);
  }
  await q(ctx, 'INSERT INTO locations (business_id, name, address) VALUES ($1,$2,$3)', [b.id, 'Main', (input.profile as any)?.address ?? null]);
  await q(ctx, 'INSERT INTO order_counters (business_id) VALUES ($1)', [b.id]);
  const template = await one(ctx, 'SELECT id FROM site_templates WHERE key = $1', [input.template_key ?? v.defaultTemplate]);
  if (template) await q(ctx, 'INSERT INTO sites (business_id, template_id) VALUES ($1,$2)', [b.id, template.id]);
  await audit(ctx, { business_id: b.id, action: 'business.create', entity: 'business', entity_id: b.id, after: { name: b.name, slug, plan: b.plan, vertical } });
  await emit(ctx, b.id, 'business.created', b.id, { name: b.name, slug });
  return b;
}

export async function getBusiness(ctx: Ctx, id: string) {
  const b = await one(ctx, 'SELECT * FROM businesses WHERE id = $1', [id]);
  if (!b) throw notFound('Business');
  return { ...b, labels: VERTICALS[b.vertical]?.labels ?? {} };
}

export async function getBusinessBySlug(ctx: Ctx, slug: string) {
  return one(ctx, 'SELECT * FROM businesses WHERE slug = $1', [slug]);
}

export async function listBusinesses(ctx: Ctx, f: { agency_id?: string; vertical?: string; plan?: string; tag?: string; search?: string } = {}) {
  const params: unknown[] = [];
  const where: string[] = [];
  if (f.agency_id) { params.push(f.agency_id); where.push(`agency_id = $${params.length}`); }
  if (f.vertical) { params.push(f.vertical); where.push(`vertical = $${params.length}`); }
  if (f.plan) { params.push(f.plan); where.push(`plan = $${params.length}`); }
  if (f.tag) { params.push(f.tag); where.push(`$${params.length} = ANY(tags)`); }
  if (f.search) { params.push(`%${f.search}%`); where.push(`(name ILIKE $${params.length} OR slug ILIKE $${params.length})`); }
  return q(ctx, `SELECT * FROM businesses ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name`, params);
}

const PROFILE_KEYS = ['address', 'city', 'area', 'map_url', 'lat', 'lng', 'hours', 'phone', 'whatsapp', 'email', 'upi_id', 'upi_name', 'google_review_url', 'google_place_id', 'instagram_url', 'gstin', 'logo_url', 'cover_url', 'about', 'salon_types', 'owner_phone', 'owner_name', 'legal_name', 'invoice_footer', 'faq', 'gallery', 'before_after'];

export async function updateBusiness(ctx: Ctx, id: string, patch: { name?: string; profile?: Record<string, unknown>; tags?: string[]; plan?: string; status?: 'active' | 'paused'; settings?: Record<string, unknown> }) {
  const before = await getBusiness(ctx, id);
  const agencyFields = patch.tags !== undefined || patch.plan !== undefined || patch.status !== undefined;
  if (agencyFields && !(ctx.actor.platform || ctx.actor.roles[id] === 'agency' || ctx.actor.type === 'system')) throw forbidden('Only VectorScale can change plan, status or tags');
  requirePerm(ctx, id, 'business.settings');
  if (patch.profile) {
    for (const k of Object.keys(patch.profile)) if (!PROFILE_KEYS.includes(k)) throw badRequest(`Unknown profile field ${k}`);
  }
  if (patch.plan && !['basic', 'premium'].includes(patch.plan)) throw badRequest('plan must be basic or premium');
  const profile = patch.profile ? { ...before.profile, ...patch.profile } : before.profile;
  const settings = patch.settings ? { ...before.settings, ...patch.settings } : before.settings;
  const row = await one(ctx, `UPDATE businesses SET name = $2, profile = $3, tags = $4, plan = $5, status = $6, settings = $7 WHERE id = $1 RETURNING *`,
    [id, patch.name ?? before.name, JSON.stringify(profile), patch.tags ?? before.tags, patch.plan ?? before.plan, patch.status ?? before.status, JSON.stringify(settings)]);
  await audit(ctx, { business_id: id, action: 'business.update', entity: 'business', entity_id: id, before: { name: before.name, profile: before.profile, tags: before.tags, plan: before.plan, status: before.status }, after: { name: row.name, profile: row.profile, tags: row.tags, plan: row.plan, status: row.status } });
  if (patch.status && patch.status !== before.status) await emit(ctx, id, patch.status === 'paused' ? 'business.paused' : 'business.resumed', id);
  return row;
}

export async function defaultLocation(ctx: Ctx, businessId: string): Promise<string | null> {
  return (await one(ctx, 'SELECT id FROM locations WHERE business_id = $1 ORDER BY is_default DESC, created_at LIMIT 1', [businessId]))?.id ?? null;
}
