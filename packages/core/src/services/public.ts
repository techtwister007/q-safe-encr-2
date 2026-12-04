import { one, q, type Ctx } from '../context.ts';
import { notFound } from '../errors.ts';
import { verifyToken } from '../util.ts';
import { customerBalances } from './ledger.ts';
import { flags } from './flags.ts';

/** Signed customer links carry {b: business, c?: customer, o?: order, r?: report period}. Tokens are checked against the business of the URL. */
export function readToken<T extends { b: string }>(token: string, businessId?: string): T {
  const t = verifyToken<T>(token);
  if (!t || (businessId && t.b !== businessId)) throw notFound('Link');
  return t;
}

/** Customer card page (balance, points, sessions, membership): no login, token in the link sent on WhatsApp. */
export async function cardPage(ctx: Ctx, businessId: string, token: string) {
  const t = readToken<{ b: string; c: string }>(token, businessId);
  if (!t.c) throw notFound('Card');
  const c = await one(ctx, 'SELECT id, name, merged_into, family_id, visits_count, created_at FROM customers WHERE id = $1 AND business_id = $2', [t.c, businessId]);
  if (!c) throw notFound('Card');
  const id = c.merged_into ?? c.id;
  const bal = await customerBalances(ctx, id);
  const upcoming = await q(ctx, `SELECT b.start_at, b.status, (SELECT string_agg(i.name, ', ') FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id WHERE l.booking_id = b.id) AS services
    FROM bookings b WHERE b.customer_id = $1 AND b.status IN ('requested','confirmed') AND (b.start_at IS NULL OR b.start_at >= $2) ORDER BY b.start_at`, [id, ctx.now]);
  const visits = await q(ctx, `SELECT o.created_at, o.total_paise, (SELECT string_agg(l.name, ', ') FROM order_lines l WHERE l.order_id = o.id) AS items
    FROM orders o WHERE o.customer_id = $1 AND o.status = 'completed' ORDER BY o.created_at DESC LIMIT 5`, [id]);
  const ledger = await q(ctx, `SELECT kind, delta, reason, created_at FROM ledger_entries WHERE customer_id = $1 ORDER BY id DESC LIMIT 10`, [id]);
  return { customer: { name: c.name, visits: c.visits_count, member_since: c.created_at }, balances: bal, upcoming, visits, recent_activity: ledger };
}

/** Digital bill page. */
export async function billPage(ctx: Ctx, businessId: string, token: string) {
  const t = readToken<{ b: string; o: string }>(token, businessId);
  const o = await one(ctx, `SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = $1 AND o.business_id = $2`, [t.o, businessId]);
  if (!o) throw notFound('Bill');
  const lines = await q(ctx, `SELECT name, qty, unit_price_paise, gross_paise, member_discount_paise, offer_discount_paise, package_value_paise, benefit_free, bill_discount_paise, net_paise, tax_rate_bps, tax_paise, kind
    FROM order_lines WHERE order_id = $1 ORDER BY sort`, [o.id]);
  const payments = await q(ctx, `SELECT kind, mode, amount_paise, created_at FROM payments WHERE order_id = $1 AND NOT voided ORDER BY created_at`, [o.id]);
  const b = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [businessId]);
  const taxes = new Map<number, number>();
  for (const l of lines) if (l.tax_paise) taxes.set(l.tax_rate_bps, (taxes.get(l.tax_rate_bps) ?? 0) + l.tax_paise);
  const tax_breakup = [...taxes].map(([rate, tax]) => ({ rate_bps: rate, cgst_paise: Math.floor(tax / 2), sgst_paise: tax - Math.floor(tax / 2) }));
  const { input, created_by, approval_id, ...order } = o;
  return { business: { name: b.name, address: b.profile?.address ?? null, phone: b.profile?.phone ?? null, gstin: o.gst_invoice ? b.profile?.gstin ?? null : null, footer: b.profile?.invoice_footer ?? null }, order, lines, payments, tax_breakup };
}

/** Owner's monthly report page (link sent to the owner). */
export async function reportPage(ctx: Ctx, businessId: string, token: string) {
  const t = readToken<{ b: string; r: string }>(token, businessId);
  const r = await one(ctx, `SELECT period, data, status, created_at FROM reports WHERE business_id = $1 AND period = $2 AND status = 'sent'`, [businessId, t.r]);
  if (!r) throw notFound('Report');
  return r;
}

export async function feedbackContext(ctx: Ctx, businessId: string, token: string) {
  const t = readToken<{ b: string; o: string; c: string | null }>(token, businessId);
  const done = await one(ctx, 'SELECT rating FROM feedback WHERE order_id = $1', [t.o]);
  const b = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [businessId]);
  const f = await flags(ctx, businessId);
  return {
    business: b.name, review_url: b.profile?.google_review_url ?? null, already_submitted: !!done,
    routing: (f['reviews.routing'] === 'strict' ? 'strict' : 'soft') as 'soft' | 'strict',
    google_min_rating: Number(f['reviews.google_min_rating'] ?? 4),
  };
}
