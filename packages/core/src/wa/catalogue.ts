import crypto from 'node:crypto';
import { one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest } from '../errors.ts';
import { audit } from '../services/audit.ts';
import { flags } from '../services/flags.ts';
import { publicBase, siteBase } from '../services/urls.ts';
import { leadFromChat } from './actions.ts';
import { conversationFor } from './conversations.ts';
import { requestHandover } from './inbox.ts';
import { numberForBusiness, numberRef } from './numbers.ts';
import { providerFor } from './providers/index.ts';
import { queueOutgoing } from './send.ts';

/**
 * WhatsApp catalogue (Mode B, switch `whatsapp.catalogue`). ChatSync syncs a catalogue from its connected source
 * (Meta Commerce Manager), so the engine publishes a product feed URL per salon built live from core's menu
 * (services with "from" prices, retail products, memberships / prepaid / packages), asks for a sync when the feed
 * changes, and turns catalogue orders into leads / booking requests (pay at the salon).
 */
const csvEsc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function productFeed(ctx: Ctx, bid: string) {
  const b = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [bid]);
  const site = await siteBase(ctx, bid);
  const items = await q(ctx, `SELECT i.id, i.name, i.kind, i.price_paise, i.price_type, i.min_price_paise, i.description, i.photo_url, c.name AS category FROM catalogue_items i LEFT JOIN catalogue_categories c ON c.id = i.category_id WHERE i.business_id = $1 AND i.active ORDER BY c.sort NULLS LAST, i.sort, i.name`, [bid]);
  const products = await q(ctx, `SELECT id, name, type, price_paise, description FROM stored_value_products WHERE business_id = $1 AND active ORDER BY price_paise`, [bid]);
  const img = (u: string | null) => (u ? (u.startsWith('http') ? u : `${publicBase()}${u}`) : b.profile?.logo_url ?? `${publicBase()}/static/placeholder.png`);
  const rows = [
    ...items.map((i) => ({ id: i.id, title: i.name, description: i.description || `${i.category ?? (i.kind === 'product' ? 'Product' : 'Service')} at ${b.name}${i.price_type === 'from' ? ' (starting price; final price after a quick look)' : ''}`,
      price: `${((i.price_type === 'from' ? i.min_price_paise ?? i.price_paise : i.price_paise) / 100).toFixed(2)} INR`, link: `${site}/services/${i.id}`, image_link: img(i.photo_url), product_type: i.kind === 'product' ? 'Retail' : `Service > ${i.category ?? 'Other'}` })),
    ...products.map((p) => ({ id: p.id, title: p.name, description: p.description || `${p.type} at ${b.name}`, price: `${(p.price_paise / 100).toFixed(2)} INR`, link: `${site}/cards`, image_link: img(null), product_type: p.type === 'membership' ? 'Membership' : p.type === 'package' ? 'Package' : 'Prepaid card' })),
  ];
  const header = ['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'brand', 'product_type'];
  const csv = [header.join(','), ...rows.map((r) => [r.id, r.title, r.description, 'in stock', 'new', r.price, r.link, r.image_link, b.name, r.product_type].map(csvEsc).join(','))].join('\n') + '\n';
  return { csv, hash: crypto.createHash('sha256').update(csv).digest('hex'), count: rows.length };
}

export async function catalogStatus(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'catalogue.read');
  const row = await one(ctx, 'SELECT * FROM wa.catalogs WHERE business_id = $1', [bid]);
  const feed = await productFeed(ctx, bid);
  const f = await flags(ctx, bid);
  return { enabled: !!f['whatsapp.catalogue'], mode_b: f['messaging.whatsapp_mode'] === 'own', catalog_id: row?.catalog_id ?? null, feed_url: `${publicBase()}/api/v1/wa/feed/${bid}/products.csv`, items: feed.count, in_sync: !!row && row.synced_hash === feed.hash, last_synced_at: row?.last_synced_at ?? null, last_result: row?.last_result ?? null,
    note: f['whatsapp.catalogue'] ? null : 'Catalogue is off: the bot shows numbered lists with prices instead (ChatSync has no list/product messages).' };
}

export async function setCatalog(ctx: Ctx, bid: string, catalogId: string | null) {
  requirePerm(ctx, bid, 'catalogue.write');
  await q(ctx, `INSERT INTO wa.catalogs (business_id, catalog_id, updated_at) VALUES ($1,$2,$3) ON CONFLICT (business_id) DO UPDATE SET catalog_id = EXCLUDED.catalog_id, updated_at = EXCLUDED.updated_at`, [bid, catalogId, ctx.now]);
  await audit(ctx, { business_id: bid, action: 'wa.catalog.set', entity: 'wa_catalog', entity_id: bid, after: { catalog_id: catalogId } });
  return catalogStatus(ctx, bid);
}

/** Ask the provider to re-read the feed when it changed (menu edits, new prices). */
export async function syncCatalog(ctx: Ctx, bid: string, opts: { force?: boolean } = {}) {
  const f = await flags(ctx, bid);
  if (!f['whatsapp.catalogue'] || f['messaging.whatsapp_mode'] !== 'own') return { skipped: 'catalogue off or Mode A' };
  const row = await one(ctx, 'SELECT * FROM wa.catalogs WHERE business_id = $1', [bid]);
  if (!row?.catalog_id) return { skipped: 'no catalog id' };
  const feed = await productFeed(ctx, bid);
  if (!opts.force && row.synced_hash === feed.hash) return { skipped: 'in sync' };
  const n = await numberForBusiness(ctx, bid);
  if (!n) return { skipped: 'no number' };
  try {
    const r = await providerFor(n).catalogSync(numberRef(n), row.catalog_id);
    await q(ctx, `UPDATE wa.catalogs SET feed_hash = $2, synced_hash = $2, last_synced_at = $3, last_result = $4 WHERE business_id = $1`, [bid, feed.hash, ctx.now, r.message]);
    return { synced: true, items: feed.count };
  } catch (e) {
    await q(ctx, `UPDATE wa.catalogs SET feed_hash = $2, last_result = $3 WHERE business_id = $1`, [bid, feed.hash, `failed: ${(e as Error).message}`]);
    return { synced: false, error: (e as Error).message };
  }
}

/** Catalogue orders polled from the provider become leads and booking requests (pay at the salon). */
export async function pollCatalogOrders(ctx: Ctx, bid: string) {
  const row = await one(ctx, 'SELECT catalog_id FROM wa.catalogs WHERE business_id = $1', [bid]);
  const n = await numberForBusiness(ctx, bid);
  if (!n || !row?.catalog_id) return { orders: 0 };
  const orders = await providerFor(n).catalogOrders(numberRef(n), row.catalog_id).catch(() => []);
  let added = 0;
  for (const o of orders) {
    const ins = await q(ctx, `INSERT INTO wa.catalog_orders (business_id, order_id, phone, items, created_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING order_id`, [bid, o.order_id, o.phone, JSON.stringify(o.items), ctx.now]);
    if (!ins.length) continue;
    const conv = await conversationFor(ctx, bid, o.phone, n.id);
    const names = await q(ctx, `SELECT name FROM catalogue_items WHERE business_id = $1 AND id::text = ANY($2) UNION ALL SELECT name FROM stored_value_products WHERE business_id = $1 AND id::text = ANY($2)`, [bid, o.items.map((i) => i.retailer_id)]);
    const lead = await leadFromChat(ctx, conv, { interest: names.map((x) => x.name).join(', ') || 'catalogue order', value_paise: o.items.reduce((a, i) => a + i.price_paise * i.quantity, 0), notes: `WhatsApp catalogue order ${o.order_id} (pay at salon)` });
    await q(ctx, 'UPDATE wa.catalog_orders SET lead_id = $3 WHERE business_id = $1 AND order_id = $2', [bid, o.order_id, lead.id]);
    await requestHandover(ctx, conv, `catalogue order ${o.order_id}: confirm a time / keep the items ready`);
    await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'system', type: 'service_reply', render: { kind: 'text', body: `Thanks for your order: ${names.map((x) => x.name).join(', ')}. We'll confirm a time with you shortly (pay at the salon).` } });
    added++;
  }
  return { orders: added };
}

export async function catalogueJob(ctx: Ctx) {
  const rows = await q(ctx, `SELECT c.business_id FROM wa.catalogs c JOIN businesses b ON b.id = c.business_id WHERE c.catalog_id IS NOT NULL AND b.status = 'active'`);
  const out = { synced: 0, orders: 0 };
  for (const r of rows) {
    const s = await syncCatalog(ctx, r.business_id);
    if ((s as any).synced) out.synced++;
    out.orders += (await pollCatalogOrders(ctx, r.business_id)).orders;
  }
  return out;
}

export function assertFeedBusiness(id: string) { if (!/^[0-9a-f-]{36}$/.test(id)) throw badRequest('Unknown feed'); }
