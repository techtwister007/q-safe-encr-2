import { one, type Ctx } from '../context.ts';
import { signToken } from '../util.ts';

export function publicBase(): string {
  return (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}
export function shortBase(): string {
  return (process.env.SHORT_BASE_URL ?? publicBase()).replace(/\/$/, '');
}

/** Base URL of a business site: active custom domain, else vectorscale.in/<slug>. */
export async function siteBase(ctx: Ctx, businessId: string): Promise<string> {
  const d = await one<{ host: string }>(ctx, `SELECT host FROM domains WHERE business_id = $1 AND status = 'active' ORDER BY verified_at LIMIT 1`, [businessId]);
  if (d) return `https://${d.host}`;
  const b = await one<{ slug: string }>(ctx, 'SELECT slug FROM businesses WHERE id = $1', [businessId]);
  return `${publicBase()}/${b?.slug}`;
}

export async function customerLinks(ctx: Ctx, businessId: string, customerId: string | null, extra: { order_id?: string } = {}) {
  const base = await siteBase(ctx, businessId);
  const b = await one<{ profile: any }>(ctx, 'SELECT profile FROM businesses WHERE id = $1', [businessId]);
  const links: Record<string, string> = { site_url: base, book_url: `${base}/book` };
  if (b?.profile?.google_review_url) links.review_url = b.profile.google_review_url;
  if (b?.profile?.instagram_url) links.instagram_url = b.profile.instagram_url;
  if (customerId) links.card_url = `${base}/c/${signToken({ b: businessId, c: customerId }, 400)}`;
  if (extra.order_id) {
    links.bill_url = `${base}/bill/${signToken({ b: businessId, o: extra.order_id }, 400)}`;
    links.feedback_url = `${base}/f/${signToken({ b: businessId, o: extra.order_id, c: customerId }, 60)}`;
  }
  return links;
}
