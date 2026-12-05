import { actorLabel, hasPerm, needsApproval, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { localDate, monthOf, rupees } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { registerApprovalExecutor, requestApproval } from './approvals.ts';
import { addLedger, consumePrepaid, createEntitlementFromProduct, customerBalances, loyaltyBalance, reverseOrderLedger, usableEntitlements } from './ledger.ts';
import { loyaltyEarned, priceBill, type BillInput, type LoyaltyRule, type PItem, type PricingContext, type PProduct } from './pricing.ts';
import { refreshCustomerStats } from './customers.ts';
import { enqueueMessage } from './messaging.ts';
import { customerLinks } from './urls.ts';
import { defaultLocation } from './tenancy.ts';
import { markLeadsBooked } from './operations.ts';

export type PaymentMode = 'cash' | 'upi' | 'card' | 'prepaid' | 'other';
export interface OrderInput extends BillInput {
  customer_id?: string | null;
  booking_id?: string | null;
  payments?: { mode: PaymentMode; amount_paise: number; reference?: string | null }[];
  notes?: string | null;
  location_id?: string | null;
}

async function loadItems(ctx: Ctx, businessId: string, ids: string[]): Promise<Map<string, PItem>> {
  if (!ids.length) return new Map();
  const items = await q(ctx, 'SELECT * FROM catalogue_items WHERE business_id = $1 AND id = ANY($2)', [businessId, ids]);
  const variants = await q(ctx, 'SELECT id, item_id, name, price_paise, active FROM item_variants WHERE item_id = ANY($1)', [ids]);
  const addons = await q(ctx, 'SELECT id, item_id, name, price_paise, active FROM item_addons WHERE item_id = ANY($1)', [ids]);
  return new Map(items.map((i) => [i.id, { ...i, variants: variants.filter((v) => v.item_id === i.id), addons: addons.filter((a) => a.item_id === i.id) }]));
}

/** Everything the pure pricing engine needs. */
export async function buildPricingContext(ctx: Ctx, businessId: string, input: OrderInput) {
  const f = await flags(ctx, businessId);
  const itemIds = [...new Set(input.lines.map((l) => l.item_id).filter(Boolean) as string[])];
  const productIds = [...new Set(input.lines.map((l) => l.product_id).filter(Boolean) as string[])];
  const products = productIds.length ? await q(ctx, 'SELECT * FROM stored_value_products WHERE business_id = $1 AND id = ANY($2)', [businessId, productIds]) : [];
  for (const p of products) {
    const flag = p.type === 'prepaid' ? 'prepaid.enabled' : p.type === 'package' ? 'packages.enabled' : 'memberships.enabled';
    if (!f[flag]) throw badRequest(`${p.type} sales are switched off for this business`);
  }
  const staff = await q(ctx, 'SELECT id, commission_bps, commission_overrides, active FROM staff WHERE business_id = $1', [businessId]);
  for (const l of input.lines) {
    if (l.staff_id && !staff.find((s) => s.id === l.staff_id)) throw badRequest('Unknown stylist');
  }
  const ents = input.customer_id ? await usableEntitlements(ctx, input.customer_id) : [];
  const loyalty = input.customer_id ? await loyaltyBalance(ctx, input.customer_id) : { points: 0, stamps: 0 };
  let offer = null;
  if (input.offer_code) {
    const o = await one(ctx, 'SELECT * FROM offers WHERE business_id = $1 AND code = $2', [businessId, input.offer_code.trim().toUpperCase()]);
    const today = localDate(ctx.now);
    if (!o || !o.active) throw badRequest(`Offer code ${input.offer_code} is not valid`);
    if ((o.valid_from && today < o.valid_from) || (o.valid_to && today > o.valid_to)) throw badRequest(`Offer ${o.code} is not valid today`);
    if (o.max_uses != null && o.uses >= o.max_uses) throw badRequest(`Offer ${o.code} has been fully used`);
    // personal codes (birthday, referral, win-back) work only for the customer they were sent to (spec §23)
    if (o.customer_id && o.customer_id !== input.customer_id) throw badRequest(`Offer ${o.code} is personal to another customer`);
    offer = o;
  }
  const pc: PricingContext = {
    items: await loadItems(ctx, businessId, itemIds),
    products: new Map(products.map((p) => [p.id, p as PProduct])),
    staff: new Map(staff.map((s) => [s.id, s])),
    entitlements: ents,
    offer,
    settings: {
      gst_enabled: !!f['gst.enabled'], tax_inclusive: !!f['gst.tax_inclusive'], prepaid_gst_at_sale: f['gst.prepaid_mode'] === 'at_sale',
      member_combines_with_offers: !!f['entitlements.member_combines_with_offers'], commission_enabled: !!f['staff.commission_enabled'],
      loyalty_enabled: !!f['loyalty.enabled'], loyalty: f['loyalty.rule'] as LoyaltyRule, points_balance: loyalty.points, stamps_balance: loyalty.stamps,
      max_discount_percent: f['discounts.max_percent_without_approval'], max_discount_paise: f['discounts.max_paise_without_approval'],
      offer_min_order_paise: Number(f['offers.min_order_paise'] ?? 0), offer_max_percent: Number(f['offers.max_percent_of_bill'] ?? 100), points_max_percent: Number(f['loyalty.max_redeem_percent'] ?? 100),
    },
  };
  return { pc, flags: f, ents };
}

/** Counter preview: exact total, what was auto-applied, before saving. */
export async function previewBill(ctx: Ctx, businessId: string, input: OrderInput) {
  requirePerm(ctx, businessId, 'billing.write');
  if (input.customer_id) await assertCustomer(ctx, businessId, input.customer_id);
  const { pc } = await buildPricingContext(ctx, businessId, input);
  const priced = priceBill(input, pc);
  const prepaidAvailable = pc.entitlements.filter((e) => e.type === 'prepaid').reduce((a, e) => a + e.prepaid_balance, 0);
  const advance = input.booking_id ? await bookingAdvance(ctx, input.booking_id) : 0;
  return { ...priced, prepaid_available_paise: prepaidAvailable, points_balance: pc.settings.points_balance, stamps_balance: pc.settings.stamps_balance, advance_paise: advance, to_pay_paise: Math.max(0, priced.total_paise - advance) };
}

async function assertCustomer(ctx: Ctx, businessId: string, id: string) {
  const c = await one(ctx, 'SELECT id, merged_into FROM customers WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!c) throw notFound('Customer');
  if (c.merged_into) throw badRequest('This customer was merged into another record');
}

async function bookingAdvance(ctx: Ctx, bookingId: string) {
  return (await one<{ s: number }>(ctx, `SELECT coalesce(sum(amount_paise),0)::int AS s FROM payments WHERE booking_id = $1 AND kind = 'advance' AND order_id IS NULL AND NOT voided`, [bookingId]))!.s;
}

async function nextNumber(ctx: Ctx, businessId: string) {
  return (await one<{ last_number: number }>(ctx, 'UPDATE order_counters SET last_number = last_number + 1 WHERE business_id = $1 RETURNING last_number', [businessId]))!.last_number;
}

/** Writes lines, payments and ledger effects for an order row (shared by create and edit). */
async function applyOrder(ctx: Ctx, businessId: string, orderId: string, input: OrderInput) {
  if (input.customer_id) await assertCustomer(ctx, businessId, input.customer_id);
  if (input.lines.some((l) => l.product_id)) {
    if (!input.customer_id) throw badRequest('Select the customer to sell a prepaid card, package or membership');
    requirePerm(ctx, businessId, 'ledger.sell');
  }
  const { pc, flags: f } = await buildPricingContext(ctx, businessId, input);
  const priced = priceBill(input, pc);

  // payments
  const payments = (input.payments ?? []).filter((p) => p.amount_paise !== 0);
  for (const p of payments) {
    if (!['cash', 'upi', 'card', 'prepaid', 'other'].includes(p.mode)) throw badRequest(`Unknown payment mode ${p.mode}`);
    if (!Number.isInteger(p.amount_paise) || p.amount_paise < 0) throw badRequest('Payment amounts must be positive whole paise');
  }
  const advance = input.booking_id ? await bookingAdvance(ctx, input.booking_id) : 0;
  const paidNow = payments.reduce((a, p) => a + p.amount_paise, 0);
  const prepaidPaid = payments.filter((p) => p.mode === 'prepaid').reduce((a, p) => a + p.amount_paise, 0);
  if (prepaidPaid && !input.customer_id) throw badRequest('Select the customer to pay from prepaid balance');
  const entitlementTotal = priced.lines.filter((l) => l.kind === 'entitlement').reduce((a, l) => a + l.net_paise + (pc.settings.tax_inclusive ? 0 : l.tax_paise), 0);
  if (prepaidPaid > priced.total_paise - entitlementTotal) throw badRequest('Prepaid balance cannot be used to buy another card');
  const paid = paidNow + Math.min(advance, priced.total_paise);
  if (paid > priced.total_paise) throw badRequest(`Payments (${rupees(paid)}) are more than the bill total (${rupees(priced.total_paise)})`);
  const due = priced.total_paise - paid;
  if (due > 0 && !input.customer_id) throw badRequest('Select the customer to keep an amount pending');
  const taxPrepaid = f['gst.prepaid_mode'] === 'at_sale' && priced.total_paise > 0 ? Math.round((priced.tax_paise * prepaidPaid) / priced.total_paise) : 0;

  let approvalStatus = 'none';
  let approvalId: string | null = null;
  if (priced.needs_approval && !hasPerm(ctx, businessId, 'billing.approve')) {
    approvalStatus = 'pending';
  }
  await q(ctx, `UPDATE orders SET customer_id=$2, booking_id=$3, gross_paise=$4, member_discount_paise=$5, offer_discount_paise=$6, package_covered_paise=$7, manual_discount_paise=$8,
      manual_discount_reason=$9, points_redeemed=$10, points_value_paise=$11, stamp_reward_paise=$12, taxable_paise=$13, tax_paise=$14, tax_prepaid_paise=$15, total_paise=$16,
      paid_paise=$17, due_paise=$18, service_revenue_paise=$19, gst_invoice=$20, tax_inclusive=$21, offer_id=$22, input=$23, notes=$24, approval_status=$25, updated_at=$26
    WHERE id = $1`,
    [orderId, input.customer_id ?? null, input.booking_id ?? null, priced.gross_paise, priced.member_discount_paise, priced.offer_discount_paise, priced.package_covered_paise,
      priced.manual_discount_paise, input.discount?.reason ?? null, priced.points_redeemed, priced.points_value_paise, priced.stamp_reward_paise, priced.taxable_paise, priced.tax_paise,
      taxPrepaid, priced.total_paise, paid, due, priced.service_revenue_paise, !!f['gst.enabled'], !!f['gst.tax_inclusive'], priced.offer_id, JSON.stringify(input), input.notes ?? null, approvalStatus, ctx.now]);
  if (approvalStatus === 'pending') {
    const ap = await requestApproval(ctx, { business_id: businessId, type: 'billing.discount', summary: priced.approval_reason ?? 'Discount above limit', payload: { order_id: orderId, reason: input.discount?.reason } });
    approvalId = ap.id;
    await q(ctx, 'UPDATE orders SET approval_id = $2 WHERE id = $1', [orderId, approvalId]);
  }

  // lines
  const lineIds: string[] = [];
  for (const [i, l] of priced.lines.entries()) {
    const r = await one(ctx, `INSERT INTO order_lines (business_id, order_id, kind, item_id, variant_id, addon_id, product_id, name, staff_id, category_id, qty, unit_price_paise, gross_paise,
        member_discount_paise, offer_discount_paise, package_entitlement_id, package_value_paise, benefit_free, bill_discount_paise, net_paise, tax_rate_bps, tax_paise, commission_paise, sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING id`,
      [businessId, orderId, l.kind, l.item_id, l.variant_id, l.addon_id, l.product_id, l.name, l.staff_id, l.category_id, l.qty, l.unit_price_paise, l.gross_paise, l.member_discount_paise,
        l.offer_discount_paise, l.package_entitlement_id, l.package_value_paise, l.benefit_free, l.bill_discount_paise, l.net_paise, l.tax_rate_bps, l.tax_paise, l.commission_paise, i]);
    lineIds.push(r.id);
  }

  // payments: advance moves from booking to this bill
  if (input.booking_id && advance) await q(ctx, `UPDATE payments SET order_id = $1 WHERE booking_id = $2 AND kind = 'advance' AND order_id IS NULL AND NOT voided`, [orderId, input.booking_id]);
  const createdBy = JSON.stringify({ type: ctx.actor.type, name: actorLabel(ctx.actor) });
  for (const p of payments) {
    let entitlementId: string | null = null;
    if (p.mode === 'prepaid') {
      const used = await consumePrepaid(ctx, businessId, input.customer_id!, p.amount_paise, orderId);
      entitlementId = used[0]?.entitlement_id ?? null;
    }
    await q(ctx, `INSERT INTO payments (business_id, order_id, customer_id, kind, mode, amount_paise, entitlement_id, reference, created_by, created_at) VALUES ($1,$2,$3,'payment',$4,$5,$6,$7,$8,$9)`,
      [businessId, orderId, input.customer_id ?? null, p.mode, p.amount_paise, entitlementId, p.reference ?? null, createdBy, ctx.now]);
  }

  // ledger effects
  const cust = input.customer_id;
  const period = monthOf(localDate(ctx.now));
  if (cust) {
    const ownerOf = new Map(pc.entitlements.map((e) => [e.id, e.customer_id]));
    for (const s of priced.sessions_used) await addLedger(ctx, { business_id: businessId, customer_id: ownerOf.get(s.entitlement_id)!, entitlement_id: s.entitlement_id, kind: 'session', item_id: s.item_id, delta: -s.count, reason: 'use', order_id: orderId });
    for (const b of priced.benefits_used) await addLedger(ctx, { business_id: businessId, customer_id: ownerOf.get(b.entitlement_id)!, entitlement_id: b.entitlement_id, kind: 'benefit', item_id: b.item_id, delta: -b.count, reason: 'use', order_id: orderId, period });
    if (priced.points_redeemed) await addLedger(ctx, { business_id: businessId, customer_id: cust, kind: 'points', delta: -priced.points_redeemed, reason: 'redeem', order_id: orderId });
    if (priced.stamps_redeemed) await addLedger(ctx, { business_id: businessId, customer_id: cust, kind: 'stamps', delta: -priced.stamps_redeemed, reason: 'redeem', order_id: orderId });
    // entitlement sales
    for (const l of priced.lines.filter((x) => x.kind === 'entitlement')) {
      for (let k = 0; k < l.qty; k++) await createEntitlementFromProduct(ctx, businessId, cust, l.product_id!, orderId, { gst_at_sale: l.tax_rate_bps > 0 });
    }
    // loyalty earned on money actually paid for services/products
    if (f['loyalty.enabled']) {
      const nonPrepaid = paid - prepaidPaid;
      const eligible = Math.max(0, Math.min(nonPrepaid + (f['entitlements.points_on_prepaid'] ? prepaidPaid : 0), priced.total_paise - entitlementTotal));
      const hasService = priced.lines.some((x) => x.kind === 'service');
      const earned = loyaltyEarned(f['loyalty.rule'] as LoyaltyRule, eligible, hasService);
      if (earned.points) await addLedger(ctx, { business_id: businessId, customer_id: cust, kind: 'points', delta: earned.points, reason: 'earn', order_id: orderId });
      if (earned.stamps) await addLedger(ctx, { business_id: businessId, customer_id: cust, kind: 'stamps', delta: earned.stamps, reason: 'earn', order_id: orderId });
    }
  }
  if (priced.offer_id) await q(ctx, 'UPDATE offers SET uses = uses + 1 WHERE id = $1', [priced.offer_id]);
  return { priced, due, paid, approvalStatus, approvalId };
}

export async function createOrder(ctx: Ctx, businessId: string, input: OrderInput) {
  requirePerm(ctx, businessId, 'billing.write');
  if (input.booking_id) {
    const bk = await one(ctx, 'SELECT * FROM bookings WHERE id = $1 AND business_id = $2', [input.booking_id, businessId]);
    if (!bk) throw notFound('Booking');
    if (bk.status === 'completed') throw badRequest('This appointment is already billed');
    if (bk.status === 'cancelled') throw badRequest('This appointment was cancelled');
    input.customer_id = input.customer_id ?? bk.customer_id;
  }
  const number = await nextNumber(ctx, businessId);
  const locationId = input.location_id ?? (await defaultLocation(ctx, businessId));
  const order = await one(ctx, `INSERT INTO orders (business_id, location_id, number, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5) RETURNING id`,
    [businessId, locationId, number, JSON.stringify({ type: ctx.actor.type, id: ctx.actor.id, name: actorLabel(ctx.actor) }), ctx.now]);
  const res = await applyOrder(ctx, businessId, order.id, input);
  if (input.booking_id) {
    await q(ctx, `UPDATE bookings SET status = 'completed', completed_at = $2, order_id = $3, arrived_at = coalesce(arrived_at, $2) WHERE id = $1`, [input.booking_id, ctx.now, order.id]);
    await emit(ctx, businessId, 'booking.completed', input.booking_id, { order_id: order.id });
  }
  if (input.customer_id) { await refreshCustomerStats(ctx, input.customer_id); await markLeadsBooked(ctx, businessId, input.customer_id, { visited: { revenue_paise: res.priced.total_paise } }); }
  await audit(ctx, { business_id: businessId, action: 'order.create', entity: 'order', entity_id: order.id, after: { number, total_paise: res.priced.total_paise, discount: res.priced.manual_discount_paise, reason: input.discount?.reason ?? null } });
  await emit(ctx, businessId, 'order.created', order.id, { number, customer_id: input.customer_id ?? null, total_paise: res.priced.total_paise, paid_paise: res.paid, due_paise: res.due });
  await afterOrderMessages(ctx, businessId, order.id, input.customer_id ?? null, res.priced, number);
  return getOrder(ctx, businessId, order.id);
}

async function afterOrderMessages(ctx: Ctx, businessId: string, orderId: string, customerId: string | null, priced: ReturnType<typeof priceBill>, number: number) {
  if (!customerId) return;
  const f = await flags(ctx, businessId);
  const links = await customerLinks(ctx, businessId, customerId, { order_id: orderId });
  const bal = await customerBalances(ctx, customerId);
  const parts: string[] = [];
  if (bal.prepaid_paise) parts.push(`Prepaid balance ${rupees(bal.prepaid_paise)}.`);
  for (const e of bal.entitlements) for (const s of e.sessions ?? []) if (s.left > 0) parts.push(`${s.left} ${s.item_name} left.`);
  if (bal.points) parts.push(`Points ${bal.points}.`);
  if (bal.stamps) parts.push(`Stamps ${bal.stamps}.`);
  const order = await one(ctx, 'SELECT total_paise, due_paise FROM orders WHERE id = $1', [orderId]);
  if (f['messaging.receipts']) {
    await enqueueMessage(ctx, { business_id: businessId, customer_id: customerId, type: 'bill_receipt', dedupe_key: `bill_receipt:${orderId}:${ctx.now.getTime()}`,
      data: { order_id: orderId, number, total: rupees(order.total_paise), due: order.due_paise ? rupees(order.due_paise) : '', balance_line: parts.join(' ') }, links: { bill_url: links.bill_url, card_url: links.card_url } });
  }
  for (const l of priced.lines.filter((x) => x.kind === 'entitlement')) {
    const ent = await one(ctx, 'SELECT id, name, expires_at FROM customer_entitlements WHERE order_id = $1 AND product_id = $2 ORDER BY created_at DESC LIMIT 1', [orderId, l.product_id]);
    if (ent) await enqueueMessage(ctx, { business_id: businessId, customer_id: customerId, type: 'entitlement_purchase', dedupe_key: `ent_purchase:${ent.id}`,
      data: { order_id: orderId, product: ent.name, expires: localDate(new Date(ent.expires_at)), balance_line: parts.join(' ') }, links: { card_url: links.card_url } });
  }
  if (f['reviews.post_visit_enabled'] && priced.lines.some((x) => x.kind === 'service')) {
    await enqueueMessage(ctx, { business_id: businessId, customer_id: customerId, type: 'post_visit_feedback_review', dedupe_key: `post_visit:${orderId}`,
      send_after: new Date(ctx.now.getTime() + (f['reviews.post_visit_delay_minutes'] as number) * 60000),
      data: { order_id: orderId }, links: { review_url: links.review_url ?? links.site_url, feedback_url: links.feedback_url } });
  }
}

export async function getOrder(ctx: Ctx, businessId: string, id: string) {
  requirePerm(ctx, businessId, 'billing.read');
  const o = await one(ctx, 'SELECT * FROM orders WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!o) throw notFound('Bill');
  const lines = await q(ctx, `SELECT l.*, s.name AS staff_name, i.hsn_sac FROM order_lines l LEFT JOIN staff s ON s.id = l.staff_id LEFT JOIN catalogue_items i ON i.id = l.item_id WHERE l.order_id = $1 ORDER BY l.sort`, [id]);
  const payments = await q(ctx, `SELECT id, kind, mode, amount_paise, reference, voided, created_at FROM payments WHERE order_id = $1 ORDER BY created_at`, [id]);
  const customer = o.customer_id ? await one(ctx, 'SELECT id, name, phone FROM customers WHERE id = $1', [o.customer_id]) : null;
  const taxBreakup: Record<string, { rate_bps: number; taxable_paise: number; cgst_paise: number; sgst_paise: number }> = {};
  for (const l of lines) {
    if (!l.tax_rate_bps) continue;
    const k = String(l.tax_rate_bps);
    taxBreakup[k] ??= { rate_bps: l.tax_rate_bps, taxable_paise: 0, cgst_paise: 0, sgst_paise: 0 };
    const taxable = o.tax_inclusive ? l.net_paise - l.tax_paise : l.net_paise;
    taxBreakup[k].taxable_paise += taxable;
    taxBreakup[k].cgst_paise += Math.floor(l.tax_paise / 2);
    taxBreakup[k].sgst_paise += l.tax_paise - Math.floor(l.tax_paise / 2);
  }
  return { ...o, lines, payments, customer, tax_breakup: Object.values(taxBreakup), tax_payable_paise: o.tax_paise - o.tax_prepaid_paise };
}

export async function listOrders(ctx: Ctx, businessId: string, f: { date?: string; from?: string; to?: string; customer_id?: string; status?: string; approval_status?: string; has_due?: boolean; limit?: number }) {
  requirePerm(ctx, businessId, 'billing.read');
  const params: unknown[] = [businessId];
  const where = ['o.business_id = $1'];
  if (f.from) { params.push(new Date(f.from)); where.push(`o.created_at >= $${params.length}`); }
  if (f.to) { params.push(new Date(f.to)); where.push(`o.created_at < $${params.length}`); }
  if (f.customer_id) { params.push(f.customer_id); where.push(`o.customer_id = $${params.length}`); }
  if (f.status) { params.push(f.status); where.push(`o.status = $${params.length}`); }
  if (f.approval_status) { params.push(f.approval_status); where.push(`o.approval_status = $${params.length}`); }
  if (f.has_due) where.push(`o.due_paise > 0 AND o.status = 'completed'`);
  params.push(Math.min(f.limit ?? 100, 500));
  return q(ctx, `SELECT o.id, o.number, o.created_at, o.status, o.approval_status, o.total_paise, o.paid_paise, o.due_paise, o.manual_discount_paise, o.manual_discount_reason, o.revision,
      c.name AS customer_name, (o.created_by->>'name') AS created_by_name
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC LIMIT $${params.length}`, params);
}

async function ensureNoUsedEntitlements(ctx: Ctx, orderId: string) {
  const used = await one(ctx, `SELECT e.name FROM customer_entitlements e WHERE e.order_id = $1 AND EXISTS (
      SELECT 1 FROM ledger_entries l WHERE l.entitlement_id = e.id AND l.reason NOT IN ('sale') AND (l.order_id IS NULL OR l.order_id <> $1))`, [orderId]);
  if (used) throw badRequest(`${used.name} sold on this bill has already been used; refund it instead`);
}

async function cancelSoldEntitlements(ctx: Ctx, orderId: string) {
  await q(ctx, `UPDATE customer_entitlements SET status = 'cancelled' WHERE order_id = $1 AND status = 'active'`, [orderId]);
}

async function ownerAlert(ctx: Ctx, businessId: string, message: string, dedupe: string) {
  await enqueueMessage(ctx, { business_id: businessId, recipient: 'owner', type: 'owner_alert', data: { message }, links: {}, dedupe_key: dedupe });
}

/** Edit a saved bill. Reason required; owner is notified; full before/after kept in audit. */
export async function editOrder(ctx: Ctx, businessId: string, id: string, input: OrderInput & { reason: string }) {
  requirePerm(ctx, businessId, 'billing.write');
  if (!input.reason?.trim()) throw badRequest('A reason is required to edit a saved bill');
  const before = await getOrder(ctx, businessId, id);
  if (before.status === 'cancelled') throw badRequest('Cancelled bills cannot be edited');
  await ensureNoUsedEntitlements(ctx, id);
  await reverseOrderLedger(ctx, id, 'edit');
  await cancelSoldEntitlements(ctx, id);
  await q(ctx, 'DELETE FROM order_lines WHERE order_id = $1', [id]);
  await q(ctx, `DELETE FROM payments WHERE order_id = $1 AND kind = 'payment'`, [id]);
  await q(ctx, `UPDATE payments SET order_id = NULL WHERE order_id = $1 AND kind = 'advance'`, [id]);
  if (before.approval_id) await q(ctx, `UPDATE approvals SET status = 'rejected', result = '{"superseded":true}' WHERE id = $1 AND status = 'pending'`, [before.approval_id]);
  await q(ctx, 'UPDATE orders SET revision = revision + 1, approval_id = NULL WHERE id = $1', [id]);
  const { reason, ...rest } = input;
  const res = await applyOrder(ctx, businessId, id, { ...rest, booking_id: before.booking_id });
  for (const cid of new Set([before.customer_id, input.customer_id].filter(Boolean) as string[])) await refreshCustomerStats(ctx, cid);
  const after = await getOrder(ctx, businessId, id);
  await audit(ctx, { business_id: businessId, action: 'order.edit', entity: 'order', entity_id: id, reason, before: { total_paise: before.total_paise, lines: before.lines.map((l: any) => [l.name, l.staff_name, l.net_paise]), payments: before.payments.map((p: any) => [p.mode, p.amount_paise]) }, after: { total_paise: after.total_paise, lines: after.lines.map((l: any) => [l.name, l.staff_name, l.net_paise]), payments: after.payments.map((p: any) => [p.mode, p.amount_paise]) } });
  await emit(ctx, businessId, 'order.edited', id, { number: before.number, reason, before_total: before.total_paise, after_total: res.priced.total_paise });
  await ownerAlert(ctx, businessId, `Bill #${before.number} edited by ${ctx.actor.name}: ${reason} (${rupees(before.total_paise)} → ${rupees(res.priced.total_paise)})`, `edit:${id}:${after.revision}`);
  return after;
}

export async function cancelOrder(ctx: Ctx, businessId: string, id: string, reason: string) {
  requirePerm(ctx, businessId, 'billing.write');
  if (!reason?.trim()) throw badRequest('A reason is required to cancel a bill');
  const o = await getOrder(ctx, businessId, id);
  if (o.status === 'cancelled') throw badRequest('Bill is already cancelled');
  await ensureNoUsedEntitlements(ctx, id);
  await reverseOrderLedger(ctx, id, 'cancel');
  await cancelSoldEntitlements(ctx, id);
  await q(ctx, `UPDATE payments SET voided = true WHERE order_id = $1 AND kind = 'payment'`, [id]);
  await q(ctx, `UPDATE payments SET order_id = NULL WHERE order_id = $1 AND kind = 'advance'`, [id]);
  await q(ctx, `UPDATE orders SET status = 'cancelled', cancelled_reason = $2, cancelled_at = $3, due_paise = 0, updated_at = $3 WHERE id = $1`, [id, reason, ctx.now]);
  if (o.booking_id) await q(ctx, `UPDATE bookings SET status = 'arrived', order_id = NULL, completed_at = NULL WHERE id = $1`, [o.booking_id]);
  await q(ctx, `UPDATE message_requests SET status = 'cancelled', status_at = $2 WHERE business_id = $3 AND status = 'pending' AND data->>'order_id' = $1`, [id, ctx.now, businessId]);
  if (o.approval_id) await q(ctx, `UPDATE approvals SET status = 'rejected', result = '{"bill_cancelled":true}' WHERE id = $1 AND status = 'pending'`, [o.approval_id]);
  if (o.customer_id) await refreshCustomerStats(ctx, o.customer_id);
  await audit(ctx, { business_id: businessId, action: 'order.cancel', entity: 'order', entity_id: id, reason, before: { status: 'completed', total_paise: o.total_paise } });
  await emit(ctx, businessId, 'order.cancelled', id, { number: o.number, reason, total_paise: o.total_paise });
  await ownerAlert(ctx, businessId, `Bill #${o.number} (${rupees(o.total_paise)}) cancelled by ${ctx.actor.name}: ${reason}`, `cancel:${id}`);
  return getOrder(ctx, businessId, id);
}

/** Collect a pending amount on a bill. */
export async function collectPayment(ctx: Ctx, businessId: string, id: string, payments: { mode: PaymentMode; amount_paise: number; reference?: string | null }[]) {
  requirePerm(ctx, businessId, 'billing.write');
  const o = await one(ctx, 'SELECT * FROM orders WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!o) throw notFound('Bill');
  if (o.status !== 'completed') throw badRequest('Bill is cancelled');
  const sum = payments.reduce((a, p) => a + p.amount_paise, 0);
  if (sum <= 0 || sum > o.due_paise) throw badRequest(`Amount must be between ₹0.01 and ${rupees(o.due_paise)}`);
  for (const p of payments) {
    let entId = null;
    if (p.mode === 'prepaid') entId = (await consumePrepaid(ctx, businessId, o.customer_id, p.amount_paise, id))[0]?.entitlement_id ?? null;
    await q(ctx, `INSERT INTO payments (business_id, order_id, customer_id, kind, mode, amount_paise, entitlement_id, reference, created_by, created_at) VALUES ($1,$2,$3,'payment',$4,$5,$6,$7,$8,$9)`,
      [businessId, id, o.customer_id, p.mode, p.amount_paise, entId, p.reference ?? null, JSON.stringify({ name: actorLabel(ctx.actor) }), ctx.now]);
  }
  await q(ctx, 'UPDATE orders SET paid_paise = paid_paise + $2, due_paise = due_paise - $2, updated_at = $3 WHERE id = $1', [id, sum, ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'order.collect', entity: 'order', entity_id: id, after: payments });
  await emit(ctx, businessId, 'payment.recorded', id, { amount_paise: sum });
  return getOrder(ctx, businessId, id);
}

/** Refunds are owner-only; others (and AI agents) create an approval request. */
export async function refundOrder(ctx: Ctx, businessId: string, id: string, input: { amount_paise: number; mode: 'cash' | 'upi' | 'card' | 'other'; reason: string }) {
  requirePerm(ctx, businessId, 'billing.read');
  if (!input.reason?.trim()) throw badRequest('A reason is required for a refund');
  const o = await one(ctx, 'SELECT * FROM orders WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!o) throw notFound('Bill');
  const refunded = (await one<{ s: number }>(ctx, `SELECT coalesce(sum(amount_paise),0)::int AS s FROM payments WHERE order_id = $1 AND kind = 'refund' AND NOT voided`, [id]))!.s;
  if (input.amount_paise <= 0 || input.amount_paise > o.paid_paise - refunded) throw badRequest(`Refund must be up to ${rupees(o.paid_paise - refunded)}`);
  if (!hasPerm(ctx, businessId, 'billing.refund') || needsApproval(ctx)) {
    requirePerm(ctx, businessId, 'billing.write');
    const ap = await requestApproval(ctx, { business_id: businessId, type: 'billing.refund', summary: `Refund ${rupees(input.amount_paise)} on bill #${o.number}: ${input.reason}`, payload: { business_id: businessId, order_id: id, input } });
    return { approval_required: true, approval_id: ap.id };
  }
  return applyRefund(ctx, businessId, id, input);
}

async function applyRefund(ctx: Ctx, businessId: string, id: string, input: { amount_paise: number; mode: string; reason: string }) {
  const o = await one(ctx, 'SELECT * FROM orders WHERE id = $1', [id]);
  await q(ctx, `INSERT INTO payments (business_id, order_id, customer_id, kind, mode, amount_paise, reference, created_by, created_at) VALUES ($1,$2,$3,'refund',$4,$5,$6,$7,$8)`,
    [businessId, id, o.customer_id, input.mode, input.amount_paise, input.reason, JSON.stringify({ name: actorLabel(ctx.actor) }), ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'order.refund', entity: 'order', entity_id: id, after: input, reason: input.reason });
  await emit(ctx, businessId, 'order.refunded', id, { amount_paise: input.amount_paise, mode: input.mode });
  return getOrder(ctx, businessId, id);
}

registerApprovalExecutor('billing.refund', (ctx, p) => applyRefund(ctx, p.business_id, p.order_id, p.input));
registerApprovalExecutor('billing.discount', async (ctx, p, a) => {
  await q(ctx, `UPDATE orders SET approval_status = 'approved' WHERE id = $1`, [p.order_id]);
  await emit(ctx, a.business_id, 'order.discount_approved', p.order_id, {});
  return { order_id: p.order_id, approval_status: 'approved' };
}, async (ctx, p, a) => {
  await q(ctx, `UPDATE orders SET approval_status = 'rejected' WHERE id = $1`, [p.order_id]);
  await emit(ctx, a.business_id, 'order.discount_rejected', p.order_id, {});
});
