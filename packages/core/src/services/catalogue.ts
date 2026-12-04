import { needsApproval, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { audit } from './audit.ts';
import { requestApproval, registerApprovalExecutor } from './approvals.ts';

// ───────── Categories ─────────
export async function upsertCategory(ctx: Ctx, businessId: string, input: { id?: string; name: string; kind?: 'service' | 'product'; taxonomy_key?: string | null; sort?: number }) {
  requirePerm(ctx, businessId, 'catalogue.write');
  if (input.id) {
    const before = await one(ctx, 'SELECT * FROM catalogue_categories WHERE id = $1 AND business_id = $2', [input.id, businessId]);
    if (!before) throw notFound('Category');
    const row = await one(ctx, 'UPDATE catalogue_categories SET name = $3, kind = $4, taxonomy_key = $5, sort = $6 WHERE id = $1 AND business_id = $2 RETURNING *',
      [input.id, businessId, input.name, input.kind ?? before.kind, input.taxonomy_key ?? before.taxonomy_key, input.sort ?? before.sort]);
    await audit(ctx, { business_id: businessId, action: 'category.update', entity: 'category', entity_id: row.id, before, after: row });
    return row;
  }
  const row = await one(ctx, 'INSERT INTO catalogue_categories (business_id, name, kind, taxonomy_key, sort) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [businessId, input.name, input.kind ?? 'service', input.taxonomy_key ?? null, input.sort ?? (await nextSort(ctx, 'catalogue_categories', businessId))]);
  await audit(ctx, { business_id: businessId, action: 'category.create', entity: 'category', entity_id: row.id, after: row });
  return row;
}

// ───────── Items, variants, add-ons ─────────
export interface ItemInput {
  id?: string; category_id?: string | null; kind?: 'service' | 'product'; name: string; description?: string | null;
  price_paise: number; price_type?: 'fixed' | 'from'; min_price_paise?: number | null; max_price_paise?: number | null;
  duration_min?: number; revisit_min_days?: number | null; revisit_max_days?: number | null; gst_rate_bps?: number; hsn_sac?: string | null;
  taxonomy_key?: string | null; tags?: string[]; active?: boolean; sort?: number;
  variants?: { id?: string; dimension?: string; name: string; price_paise: number; duration_min?: number | null; active?: boolean; sort?: number }[];
  addons?: { id?: string; name: string; price_paise: number; duration_min?: number; active?: boolean }[];
}

function validateItem(i: ItemInput) {
  if (!i.name?.trim()) throw badRequest('Service name is required');
  if (!Number.isInteger(i.price_paise) || i.price_paise < 0) throw badRequest('price_paise must be a non-negative integer (paise)');
  if (i.price_type === 'from') {
    const min = i.min_price_paise ?? i.price_paise;
    if (i.max_price_paise != null && i.max_price_paise < min) throw badRequest('max_price_paise must be ≥ min price');
  }
  if (i.revisit_min_days != null && i.revisit_max_days != null && i.revisit_max_days < i.revisit_min_days) throw badRequest('revisit_max_days must be ≥ revisit_min_days');
  for (const v of i.variants ?? []) {
    if (!v.name?.trim()) throw badRequest('Variant name is required');
    if (!Number.isInteger(v.price_paise) || v.price_paise < 0) throw badRequest(`Variant "${v.name}" price missing: add price_paise`);
  }
}

export async function upsertItem(ctx: Ctx, businessId: string, input: ItemInput) {
  requirePerm(ctx, businessId, 'catalogue.write');
  validateItem(input);
  if (input.category_id) {
    const cat = await one(ctx, 'SELECT id FROM catalogue_categories WHERE id = $1 AND business_id = $2', [input.category_id, businessId]);
    if (!cat) throw badRequest('Unknown category_id');
  }
  const before = input.id ? await getItem(ctx, businessId, input.id) : null;
  if (input.id && !before) throw notFound('Item');
  const vals = [
    input.category_id ?? before?.category_id ?? null, input.kind ?? before?.kind ?? 'service', input.name, input.description ?? before?.description ?? null,
    input.price_paise, input.price_type ?? before?.price_type ?? 'fixed', input.min_price_paise ?? before?.min_price_paise ?? null, input.max_price_paise ?? before?.max_price_paise ?? null,
    input.duration_min ?? before?.duration_min ?? 30, input.revisit_min_days !== undefined ? input.revisit_min_days : before?.revisit_min_days ?? null,
    input.revisit_max_days !== undefined ? input.revisit_max_days : before?.revisit_max_days ?? null, input.gst_rate_bps ?? before?.gst_rate_bps ?? 1800,
    input.hsn_sac ?? before?.hsn_sac ?? (input.kind === 'product' ? null : '999721'), input.taxonomy_key ?? before?.taxonomy_key ?? null, input.tags ?? before?.tags ?? [],
    input.active ?? before?.active ?? true, input.sort ?? before?.sort ?? (await nextSort(ctx, 'catalogue_items', businessId)),
  ];
  let id = input.id;
  if (id) {
    await q(ctx, `UPDATE catalogue_items SET category_id=$3, kind=$4, name=$5, description=$6, price_paise=$7, price_type=$8, min_price_paise=$9, max_price_paise=$10,
      duration_min=$11, revisit_min_days=$12, revisit_max_days=$13, gst_rate_bps=$14, hsn_sac=$15, taxonomy_key=$16, tags=$17, active=$18, sort=$19 WHERE id=$1 AND business_id=$2`, [id, businessId, ...vals]);
  } else {
    id = (await one(ctx, `INSERT INTO catalogue_items (business_id, category_id, kind, name, description, price_paise, price_type, min_price_paise, max_price_paise, duration_min,
      revisit_min_days, revisit_max_days, gst_rate_bps, hsn_sac, taxonomy_key, tags, active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`, [businessId, ...vals]))!.id;
  }
  if (input.variants) {
    const keep: string[] = [];
    for (const [i, v] of input.variants.entries()) {
      if (v.id) {
        await q(ctx, 'UPDATE item_variants SET dimension=$3, name=$4, price_paise=$5, duration_min=$6, active=$7, sort=$8 WHERE id=$1 AND item_id=$2', [v.id, id, v.dimension ?? 'option', v.name, v.price_paise, v.duration_min ?? null, v.active ?? true, v.sort ?? i]);
        keep.push(v.id);
      } else {
        keep.push((await one(ctx, 'INSERT INTO item_variants (business_id, item_id, dimension, name, price_paise, duration_min, active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [businessId, id, v.dimension ?? 'option', v.name, v.price_paise, v.duration_min ?? null, v.active ?? true, v.sort ?? i]))!.id);
      }
    }
    // variants removed from the list are deactivated (kept for bill history)
    await q(ctx, 'UPDATE item_variants SET active = false WHERE item_id = $1 AND NOT (id = ANY($2))', [id, keep]);
  }
  if (input.addons) {
    const keep: string[] = [];
    for (const a of input.addons) {
      if (a.id) {
        await q(ctx, 'UPDATE item_addons SET name=$3, price_paise=$4, duration_min=$5, active=$6 WHERE id=$1 AND item_id=$2', [a.id, id, a.name, a.price_paise, a.duration_min ?? 0, a.active ?? true]);
        keep.push(a.id);
      } else keep.push((await one(ctx, 'INSERT INTO item_addons (business_id, item_id, name, price_paise, duration_min, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [businessId, id, a.name, a.price_paise, a.duration_min ?? 0, a.active ?? true]))!.id);
    }
    await q(ctx, 'UPDATE item_addons SET active = false WHERE item_id = $1 AND NOT (id = ANY($2))', [id, keep]);
  }
  const after = await getItem(ctx, businessId, id!);
  await audit(ctx, { business_id: businessId, action: before ? 'item.update' : 'item.create', entity: 'catalogue_item', entity_id: id, before, after });
  return after;
}

export async function getItem(ctx: Ctx, businessId: string, id: string) {
  const item = await one(ctx, 'SELECT * FROM catalogue_items WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!item) return null;
  item.variants = await q(ctx, 'SELECT * FROM item_variants WHERE item_id = $1 ORDER BY sort, name', [id]);
  item.addons = await q(ctx, 'SELECT * FROM item_addons WHERE item_id = $1 ORDER BY name', [id]);
  return item;
}

/** Full menu: categories → items → variants/add-ons. */
export async function getMenu(ctx: Ctx, businessId: string, opts: { includeInactive?: boolean } = {}) {
  const cats = await q(ctx, 'SELECT * FROM catalogue_categories WHERE business_id = $1 ORDER BY sort, name', [businessId]);
  const items = await q(ctx, `SELECT * FROM catalogue_items WHERE business_id = $1 ${opts.includeInactive ? '' : 'AND active'} ORDER BY sort, name`, [businessId]);
  const variants = await q(ctx, `SELECT * FROM item_variants WHERE business_id = $1 ${opts.includeInactive ? '' : 'AND active'} ORDER BY sort, name`, [businessId]);
  const addons = await q(ctx, `SELECT * FROM item_addons WHERE business_id = $1 ${opts.includeInactive ? '' : 'AND active'} ORDER BY name`, [businessId]);
  for (const i of items) {
    i.variants = variants.filter((v) => v.item_id === i.id);
    i.addons = addons.filter((a) => a.item_id === i.id);
  }
  return {
    categories: cats.map((c) => ({ ...c, items: items.filter((i) => i.category_id === c.id) })),
    uncategorised: items.filter((i) => !i.category_id),
    items,
  };
}

/** Most-used services (last 60 days) for the counter's quick picks. */
export async function frequentItems(ctx: Ctx, businessId: string, limit = 12) {
  const rows = await q(ctx, `SELECT i.id, i.name, i.kind, i.price_paise, count(*)::int AS uses FROM order_lines l JOIN catalogue_items i ON i.id = l.item_id JOIN orders o ON o.id = l.order_id
    WHERE l.business_id = $1 AND o.status = 'completed' AND o.created_at > $2 AND l.kind IN ('service','product') AND i.active GROUP BY 1,2,3,4 ORDER BY uses DESC, i.name LIMIT $3`,
    [businessId, new Date(ctx.now.getTime() - 60 * 86400000), limit]);
  if (rows.length >= limit) return rows;
  const more = await q(ctx, `SELECT id, name, kind, price_paise, 0 AS uses FROM catalogue_items WHERE business_id = $1 AND active AND kind = 'service' AND NOT (id = ANY($2)) ORDER BY sort, name LIMIT $3`,
    [businessId, rows.map((r) => r.id), limit - rows.length]);
  return [...rows, ...more];
}

export async function searchItems(ctx: Ctx, businessId: string, term: string) {
  return q(ctx, `SELECT id, name, kind, price_paise, price_type FROM catalogue_items WHERE business_id = $1 AND active AND name ILIKE $2 ORDER BY name LIMIT 20`, [businessId, `%${term}%`]);
}

/**
 * Bulk price change (percent or fixed per item). Agents get an approval request instead of a direct change.
 */
export async function bulkPriceUpdate(ctx: Ctx, businessId: string, input: { percent?: number; category_id?: string | null; prices?: { item_id: string; variant_id?: string; price_paise: number }[] }) {
  requirePerm(ctx, businessId, 'catalogue.write');
  if (needsApproval(ctx)) {
    const ap = await requestApproval(ctx, { business_id: businessId, type: 'catalogue.bulk_price', summary: input.percent ? `Change prices by ${input.percent}%` : `Update ${input.prices?.length ?? 0} prices`, payload: { business_id: businessId, input } });
    return { approval_required: true, approval_id: ap.id };
  }
  return applyBulkPrice(ctx, businessId, input);
}

async function applyBulkPrice(ctx: Ctx, businessId: string, input: { percent?: number; category_id?: string | null; prices?: { item_id: string; variant_id?: string; price_paise: number }[] }) {
  const changed: unknown[] = [];
  if (input.percent) {
    const factor = 1 + input.percent / 100;
    const items = await q(ctx, `SELECT id, name, price_paise FROM catalogue_items WHERE business_id = $1 AND active ${input.category_id ? 'AND category_id = $2' : ''}`, input.category_id ? [businessId, input.category_id] : [businessId]);
    for (const i of items) {
      const p = Math.round((i.price_paise * factor) / 100) * 100; // round to rupee
      await q(ctx, 'UPDATE catalogue_items SET price_paise = $2, min_price_paise = CASE WHEN min_price_paise IS NULL THEN NULL ELSE round(min_price_paise * $3::numeric / 100) * 100 END, max_price_paise = CASE WHEN max_price_paise IS NULL THEN NULL ELSE round(max_price_paise * $3::numeric / 100) * 100 END WHERE id = $1', [i.id, p, factor]);
      await q(ctx, 'UPDATE item_variants SET price_paise = round(price_paise * $2::numeric / 100) * 100 WHERE item_id = $1', [i.id, factor]);
      changed.push({ item_id: i.id, name: i.name, before: i.price_paise, after: p });
    }
  }
  for (const p of input.prices ?? []) {
    if (p.variant_id) await q(ctx, 'UPDATE item_variants SET price_paise = $3 WHERE id = $1 AND business_id = $2', [p.variant_id, businessId, p.price_paise]);
    else await q(ctx, 'UPDATE catalogue_items SET price_paise = $3 WHERE id = $1 AND business_id = $2', [p.item_id, businessId, p.price_paise]);
    changed.push(p);
  }
  await audit(ctx, { business_id: businessId, action: 'catalogue.bulk_price', entity: 'catalogue', entity_id: businessId, after: { input, changed } });
  return { changed };
}

registerApprovalExecutor('catalogue.bulk_price', async (ctx, payload) => applyBulkPrice(ctx, payload.business_id, payload.input));

// ───────── Staff ─────────
export async function upsertStaff(ctx: Ctx, businessId: string, input: { id?: string; name: string; role_label?: string | null; level?: string | null; phone?: string | null; commission_bps?: number; commission_overrides?: Record<string, number>; active?: boolean; sort?: number }) {
  requirePerm(ctx, businessId, 'staff.write');
  if (input.commission_bps != null && (input.commission_bps < 0 || input.commission_bps > 10000)) throw badRequest('commission_bps must be 0–10000');
  const before = input.id ? await one(ctx, 'SELECT * FROM staff WHERE id = $1 AND business_id = $2', [input.id, businessId]) : null;
  if (input.id && !before) throw notFound('Staff');
  const vals = [input.name, input.role_label ?? before?.role_label ?? null, input.level ?? before?.level ?? null, input.phone ?? before?.phone ?? null,
    input.commission_bps ?? before?.commission_bps ?? 0, JSON.stringify(input.commission_overrides ?? before?.commission_overrides ?? {}), input.active ?? before?.active ?? true, input.sort ?? before?.sort ?? (await nextSort(ctx, 'staff', businessId))];
  const row = input.id
    ? await one(ctx, 'UPDATE staff SET name=$3, role_label=$4, level=$5, phone=$6, commission_bps=$7, commission_overrides=$8, active=$9, sort=$10 WHERE id=$1 AND business_id=$2 RETURNING *', [input.id, businessId, ...vals])
    : await one(ctx, 'INSERT INTO staff (business_id, name, role_label, level, phone, commission_bps, commission_overrides, active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *', [businessId, ...vals]);
  await audit(ctx, { business_id: businessId, action: before ? 'staff.update' : 'staff.create', entity: 'staff', entity_id: row.id, before, after: row });
  return row;
}

export async function listStaff(ctx: Ctx, businessId: string, includeInactive = false) {
  return q(ctx, `SELECT * FROM staff WHERE business_id = $1 ${includeInactive ? '' : 'AND active'} ORDER BY sort, name`, [businessId]);
}

// ───────── Offers ─────────
export async function upsertOffer(ctx: Ctx, businessId: string, input: { id?: string; code: string; name: string; kind: 'flat' | 'percent'; value: number; scope?: 'bill' | 'category' | 'item'; scope_ids?: string[]; valid_from?: string | null; valid_to?: string | null; min_bill_paise?: number; combinable_with_member?: boolean; max_uses?: number | null; active?: boolean; show_on_site?: boolean }) {
  requirePerm(ctx, businessId, 'catalogue.write');
  if (input.kind === 'percent' && (input.value <= 0 || input.value > 100)) throw badRequest('Percent offer value must be 1–100');
  const code = input.code.trim().toUpperCase();
  const vals = [code, input.name, input.kind, input.value, input.scope ?? 'bill', input.scope_ids ?? [], input.valid_from ?? null, input.valid_to ?? null, input.min_bill_paise ?? 0, input.combinable_with_member ?? false, input.max_uses ?? null, input.active ?? true, input.show_on_site ?? true];
  const row = input.id
    ? await one(ctx, `UPDATE offers SET code=$3, name=$4, kind=$5, value=$6, scope=$7, scope_ids=$8, valid_from=$9, valid_to=$10, min_bill_paise=$11, combinable_with_member=$12, max_uses=$13, active=$14, show_on_site=$15 WHERE id=$1 AND business_id=$2 RETURNING *`, [input.id, businessId, ...vals])
    : await one(ctx, `INSERT INTO offers (business_id, code, name, kind, value, scope, scope_ids, valid_from, valid_to, min_bill_paise, combinable_with_member, max_uses, active, show_on_site) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`, [businessId, ...vals]);
  if (!row) throw notFound('Offer');
  await audit(ctx, { business_id: businessId, action: 'offer.upsert', entity: 'offer', entity_id: row.id, after: row });
  return row;
}

export async function listOffers(ctx: Ctx, businessId: string, activeOnly = false) {
  return q(ctx, `SELECT * FROM offers WHERE business_id = $1 ${activeOnly ? 'AND active' : ''} ORDER BY name`, [businessId]);
}

// ───────── Stored value products (prepaid, packages, memberships) ─────────
export interface StoredValueInput {
  id?: string; type: 'prepaid' | 'package' | 'membership'; name: string; description?: string | null; price_paise: number; validity_days?: number;
  credit_paise?: number | null; package_items?: { item_id: string; sessions: number }[];
  member_benefits?: { category_discounts?: { category_id: string; bps: number }[]; item_prices?: { item_id: string; variant_id?: string | null; price_paise: number }[]; monthly_free?: { item_id: string; count: number }[] };
  family_shareable?: boolean; gst_rate_bps?: number; active?: boolean; show_on_site?: boolean;
}

export async function upsertStoredValueProduct(ctx: Ctx, businessId: string, input: StoredValueInput) {
  requirePerm(ctx, businessId, 'catalogue.write');
  if (input.type === 'prepaid' && !(input.credit_paise && input.credit_paise > 0)) throw badRequest('Prepaid card needs credit_paise (credit given)');
  if (input.type === 'package' && !(input.package_items?.length)) throw badRequest('Package needs package_items [{item_id, sessions}]');
  for (const pi of input.package_items ?? []) {
    if (!(pi.sessions > 0)) throw badRequest('Package sessions must be > 0');
    if (!(await one(ctx, 'SELECT 1 FROM catalogue_items WHERE id = $1 AND business_id = $2', [pi.item_id, businessId]))) throw badRequest(`Unknown item ${pi.item_id} in package`);
  }
  if (input.type === 'membership' && !input.member_benefits) throw badRequest('Membership needs member_benefits');
  const vals = [input.type, input.name, input.description ?? null, input.price_paise, input.validity_days ?? 365, input.credit_paise ?? null, JSON.stringify(input.package_items ?? []),
    JSON.stringify(input.member_benefits ?? {}), input.family_shareable ?? false, input.gst_rate_bps ?? 1800, input.active ?? true, input.show_on_site ?? true];
  const row = input.id
    ? await one(ctx, `UPDATE stored_value_products SET type=$3, name=$4, description=$5, price_paise=$6, validity_days=$7, credit_paise=$8, package_items=$9, member_benefits=$10, family_shareable=$11, gst_rate_bps=$12, active=$13, show_on_site=$14 WHERE id=$1 AND business_id=$2 RETURNING *`, [input.id, businessId, ...vals])
    : await one(ctx, `INSERT INTO stored_value_products (business_id, type, name, description, price_paise, validity_days, credit_paise, package_items, member_benefits, family_shareable, gst_rate_bps, active, show_on_site) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, [businessId, ...vals]);
  if (!row) throw notFound('Product');
  await audit(ctx, { business_id: businessId, action: 'stored_value_product.upsert', entity: 'stored_value_product', entity_id: row.id, after: row });
  return row;
}

export async function listStoredValueProducts(ctx: Ctx, businessId: string, activeOnly = false) {
  return q(ctx, `SELECT * FROM stored_value_products WHERE business_id = $1 ${activeOnly ? 'AND active' : ''} ORDER BY type, price_paise`, [businessId]);
}

async function nextSort(ctx: Ctx, table: 'catalogue_items' | 'catalogue_categories' | 'staff', businessId: string): Promise<number> {
  return (await one<{ n: number }>(ctx, `SELECT coalesce(max(sort), 0) + 1 AS n FROM ${table} WHERE business_id = $1`, [businessId]))!.n;
}
