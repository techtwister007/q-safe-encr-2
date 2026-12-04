import { one, q, type Ctx } from '../context.ts';
import { notFound } from '../errors.ts';
import { publicStaff } from './staffPublic.ts';
import { quoteBooking } from './availability.ts';

/**
 * One service for the detail screen: photo, options, add-ons, who can do it, and the member price when the
 * logged-in customer is a member (worked out by the same pricing engine the counter uses).
 */
export async function serviceDetail(ctx: Ctx, businessId: string, itemId: string, customerId: string | null) {
  const item = await one(ctx, `SELECT i.id, i.name, i.description, i.price_paise, i.price_type, i.min_price_paise, i.max_price_paise, i.duration_min, i.photo_url, i.category_id, c.name AS category
    FROM catalogue_items i LEFT JOIN catalogue_categories c ON c.id = i.category_id WHERE i.id = $1 AND i.business_id = $2 AND i.active AND i.kind = 'service'`, [itemId, businessId]);
  if (!item) throw notFound('Service');
  const variants = await q(ctx, 'SELECT id, name, dimension, price_paise, coalesce(duration_min, $2) AS duration_min FROM item_variants WHERE item_id = $1 AND active ORDER BY sort, price_paise', [itemId, item.duration_min]);
  const addons = await q(ctx, 'SELECT id, name, price_paise, duration_min FROM item_addons WHERE item_id = $1 AND active ORDER BY sort, name', [itemId]);
  const staff = await publicStaff(ctx, businessId, { item_id: itemId });
  const member: Record<string, number> = {};
  if (customerId) {
    for (const v of variants.length ? variants : [{ id: null, price_paise: item.price_paise }]) {
      const quote = await quoteBooking(ctx, businessId, customerId, { item_id: itemId, variant_id: v.id }).catch(() => null);
      if (quote && quote.member_discount_paise > 0) member[v.id ?? 'base'] = quote.total_paise;
    }
  }
  return { ...item, variants, addons, staff, member_prices: member };
}
