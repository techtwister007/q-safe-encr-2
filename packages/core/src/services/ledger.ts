import { actorLabel, hasPerm, needsApproval, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { localDate, monthOf } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { registerApprovalExecutor, requestApproval } from './approvals.ts';
import type { PEntitlement } from './pricing.ts';

export async function addLedger(ctx: Ctx, e: { business_id: string; customer_id: string; entitlement_id?: string | null; kind: 'prepaid' | 'session' | 'points' | 'stamps' | 'benefit'; item_id?: string | null; delta: number; reason: string; order_id?: string | null; period?: string | null; note?: string | null; reverses_id?: number | null }) {
  if (e.delta === 0) return null;
  return one(ctx, `INSERT INTO ledger_entries (business_id, customer_id, entitlement_id, kind, item_id, delta, reason, order_id, period, note, actor, reverses_id, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [e.business_id, e.customer_id, e.entitlement_id ?? null, e.kind, e.item_id ?? null, e.delta, e.reason, e.order_id ?? null, e.period ?? null, e.note ?? null,
      JSON.stringify({ type: ctx.actor.type, name: actorLabel(ctx.actor) }), e.reverses_id ?? null, ctx.now]);
}

/** Reverse every ledger entry created by an order (used on edit/cancel). */
export async function reverseOrderLedger(ctx: Ctx, orderId: string, reason = 'reverse') {
  const rows = await q(ctx, `SELECT * FROM ledger_entries l WHERE order_id = $1 AND reverses_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_id = l.id)`, [orderId]);
  for (const r of rows) {
    await addLedger(ctx, { business_id: r.business_id, customer_id: r.customer_id, entitlement_id: r.entitlement_id, kind: r.kind, item_id: r.item_id, delta: -r.delta, reason, order_id: orderId, period: r.period, reverses_id: r.id });
  }
  return rows.length;
}

async function familyId(ctx: Ctx, customerId: string) {
  return (await one<{ family_id: string; business_id: string }>(ctx, 'SELECT family_id, business_id FROM customers WHERE id = $1', [customerId]));
}

/** Active entitlements usable by a customer (own + family-shared), with live balances. */
export async function usableEntitlements(ctx: Ctx, customerId: string): Promise<PEntitlement[]> {
  const fam = await familyId(ctx, customerId);
  if (!fam) throw notFound('Customer');
  const period = monthOf(localDate(ctx.now));
  const ents = await q(ctx, `SELECT e.* FROM customer_entitlements e JOIN customers c ON c.id = e.customer_id
    WHERE e.business_id = $1 AND e.status = 'active' AND e.starts_at <= $4 AND (e.expires_at IS NULL OR e.expires_at > $4)
      AND (e.customer_id = $2 OR (e.family_shared AND c.family_id = $3)) ORDER BY e.expires_at NULLS LAST`, [fam.business_id, customerId, fam.family_id, ctx.now]);
  if (!ents.length) return [];
  const bal = await q(ctx, `SELECT entitlement_id, kind, item_id, sum(delta)::int AS bal, sum(CASE WHEN kind = 'benefit' AND period = $2 THEN -delta ELSE 0 END)::int AS used
    FROM ledger_entries WHERE entitlement_id = ANY($1) GROUP BY 1,2,3`, [ents.map((e) => e.id), period]);
  return ents.map((e) => {
    const mine = bal.filter((b) => b.entitlement_id === e.id);
    return {
      id: e.id, type: e.type, customer_id: e.customer_id, family_shared: e.family_shared, name: e.name,
      expires_at: e.expires_at ? new Date(e.expires_at).toISOString() : null,
      prepaid_balance: mine.filter((b) => b.kind === 'prepaid').reduce((a, b) => a + b.bal, 0),
      sessions: Object.fromEntries(mine.filter((b) => b.kind === 'session').map((b) => [b.item_id, b.bal])),
      session_values: e.session_values ?? {},
      benefits: e.benefits ?? {},
      benefit_used: Object.fromEntries(mine.filter((b) => b.kind === 'benefit').map((b) => [b.item_id, b.used])),
    };
  });
}

export async function loyaltyBalance(ctx: Ctx, customerId: string) {
  const r = await one<{ points: number; stamps: number }>(ctx, `SELECT coalesce(sum(delta) FILTER (WHERE kind = 'points'),0)::int AS points, coalesce(sum(delta) FILTER (WHERE kind = 'stamps'),0)::int AS stamps
    FROM ledger_entries WHERE customer_id = $1`, [customerId]);
  return r ?? { points: 0, stamps: 0 };
}

/** Summary used for counter badges, card page and profile. */
export async function customerBalances(ctx: Ctx, customerId: string) {
  const ents = await usableEntitlements(ctx, customerId);
  const loyalty = await loyaltyBalance(ctx, customerId);
  const items = new Map((await q(ctx, `SELECT id, name FROM catalogue_items WHERE id = ANY($1)`, [ents.flatMap((e) => Object.keys(e.sessions))])).map((i) => [i.id, i.name]));
  const cust = await one<{ business_id: string }>(ctx, 'SELECT business_id FROM customers WHERE id = $1', [customerId]);
  const rule = cust ? (await flags(ctx, cust.business_id))['loyalty.rule'] as any : null;
  const expiring = cust && rule?.type === 'percent' && rule.expiry_days && loyalty.points > 0
    ? await pointsToExpire(ctx, cust.business_id, new Date(ctx.now.getTime() - (rule.expiry_days - 30) * 86400000), customerId) : [];
  return {
    prepaid_paise: ents.filter((e) => e.type === 'prepaid').reduce((a, e) => a + e.prepaid_balance, 0),
    points: loyalty.points,
    /** what the points are worth at the counter */
    points_value_paise: rule?.type === 'percent' ? loyalty.points * (rule.point_value_paise ?? 0) : 0,
    /** points that will expire within 30 days (when the loyalty rule has expiry_days) */
    points_expiring_30d: expiring[0]?.expire ?? 0,
    stamps: loyalty.stamps,
    entitlements: ents.map((e) => ({
      id: e.id, type: e.type, name: e.name, expires_at: e.expires_at, shared_from_family: e.customer_id !== customerId,
      prepaid_balance_paise: e.type === 'prepaid' ? e.prepaid_balance : undefined,
      sessions: e.type === 'package' ? Object.entries(e.sessions).map(([item_id, left]) => ({ item_id, item_name: items.get(item_id) ?? '', left })) : undefined,
      benefits: e.type === 'membership' ? e.benefits : undefined,
    })),
    is_member: ents.some((e) => e.type === 'membership'),
  };
}

export async function ledgerHistory(ctx: Ctx, customerId: string, limit = 100) {
  return q(ctx, `SELECT l.*, e.name AS entitlement_name, i.name AS item_name FROM ledger_entries l LEFT JOIN customer_entitlements e ON e.id = l.entitlement_id
    LEFT JOIN catalogue_items i ON i.id = l.item_id WHERE l.customer_id = $1 ORDER BY l.id DESC LIMIT $2`, [customerId, limit]);
}

/** Create an entitlement from a sold product (called by billing when a bill contains a product line). */
export async function createEntitlementFromProduct(ctx: Ctx, businessId: string, customerId: string, productId: string, orderId: string | null, opts: { gst_at_sale?: boolean } = {}) {
  const p = await one(ctx, 'SELECT * FROM stored_value_products WHERE id = $1 AND business_id = $2', [productId, businessId]);
  if (!p) throw notFound('Product');
  const expires = new Date(ctx.now.getTime() + p.validity_days * 86400000);
  let sessionValues: Record<string, number> = {};
  if (p.type === 'package') {
    const items = await q(ctx, 'SELECT id, price_paise FROM catalogue_items WHERE id = ANY($1)', [p.package_items.map((x: any) => x.item_id)]);
    const listTotal = p.package_items.reduce((a: number, x: any) => a + (items.find((i) => i.id === x.item_id)?.price_paise ?? 0) * x.sessions, 0) || 1;
    for (const x of p.package_items) {
      const list = items.find((i) => i.id === x.item_id)?.price_paise ?? 0;
      sessionValues[x.item_id] = Math.floor((p.price_paise * (list * x.sessions)) / listTotal / x.sessions);
    }
  }
  const ent = await one(ctx, `INSERT INTO customer_entitlements (business_id, customer_id, product_id, type, name, starts_at, expires_at, family_shared, order_id, session_values, benefits, gst_at_sale, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$6) RETURNING *`,
    [businessId, customerId, p.id, p.type, p.name, ctx.now, expires, p.family_shareable, orderId, JSON.stringify(sessionValues), JSON.stringify(p.type === 'membership' ? p.member_benefits : {}), !!opts.gst_at_sale]);
  if (p.type === 'prepaid') await addLedger(ctx, { business_id: businessId, customer_id: customerId, entitlement_id: ent.id, kind: 'prepaid', delta: p.credit_paise, reason: 'sale', order_id: orderId });
  if (p.type === 'package') {
    for (const x of p.package_items) await addLedger(ctx, { business_id: businessId, customer_id: customerId, entitlement_id: ent.id, kind: 'session', item_id: x.item_id, delta: x.sessions, reason: 'sale', order_id: orderId });
  }
  await emit(ctx, businessId, 'entitlement.sold', ent.id, { customer_id: customerId, type: p.type, name: p.name, order_id: orderId });
  return ent;
}

/** Use prepaid balance across the customer's wallets (earliest expiry first). Returns per-entitlement amounts. */
export async function consumePrepaid(ctx: Ctx, businessId: string, customerId: string, amount: number, orderId: string, ents?: PEntitlement[]) {
  const wallets = (ents ?? (await usableEntitlements(ctx, customerId))).filter((e) => e.type === 'prepaid' && e.prepaid_balance > 0);
  const available = wallets.reduce((a, e) => a + e.prepaid_balance, 0);
  if (amount > available) throw badRequest(`Prepaid balance is only ₹${available / 100}`);
  let left = amount;
  const used: { entitlement_id: string; amount: number }[] = [];
  for (const w of wallets) {
    if (left <= 0) break;
    const take = Math.min(left, w.prepaid_balance);
    await addLedger(ctx, { business_id: businessId, customer_id: w.customer_id, entitlement_id: w.id, kind: 'prepaid', delta: -take, reason: 'use', order_id: orderId });
    used.push({ entitlement_id: w.id, amount: take });
    left -= take;
  }
  return used;
}

async function getEntitlement(ctx: Ctx, id: string) {
  const e = await one(ctx, 'SELECT * FROM customer_entitlements WHERE id = $1', [id]);
  if (!e) throw notFound('Entitlement');
  return e;
}

/** Owner-only changes go through approval when requested by someone else or an AI agent. */
async function ownerOnly(ctx: Ctx, businessId: string, type: string, summary: string, payload: unknown, run: () => Promise<unknown>) {
  if (hasPerm(ctx, businessId, 'ledger.adjust') && !needsApproval(ctx)) return run();
  if (!hasPerm(ctx, businessId, 'ledger.sell') && !needsApproval(ctx)) requirePerm(ctx, businessId, 'ledger.adjust');
  const ap = await requestApproval(ctx, { business_id: businessId, type, summary, payload });
  return { approval_required: true, approval_id: ap.id };
}

export async function adjustBalance(ctx: Ctx, businessId: string, input: { customer_id: string; entitlement_id?: string | null; kind: 'prepaid' | 'session' | 'points' | 'stamps'; item_id?: string | null; delta: number; note: string }) {
  if (!input.note?.trim()) throw badRequest('A reason is required for a balance correction');
  if (!Number.isInteger(input.delta) || input.delta === 0) throw badRequest('delta must be a non-zero whole number');
  return ownerOnly(ctx, businessId, 'ledger.adjust', `Balance correction ${input.delta > 0 ? '+' : ''}${input.delta} ${input.kind}: ${input.note}`, { business_id: businessId, input },
    () => applyAdjust(ctx, businessId, input));
}

async function applyAdjust(ctx: Ctx, businessId: string, input: any) {
  if (['prepaid', 'session'].includes(input.kind) && !input.entitlement_id) throw badRequest('entitlement_id required');
  const e = await addLedger(ctx, { business_id: businessId, customer_id: input.customer_id, entitlement_id: input.entitlement_id ?? null, kind: input.kind, item_id: input.item_id ?? null, delta: input.delta, reason: 'adjust', note: input.note });
  await audit(ctx, { business_id: businessId, action: 'ledger.adjust', entity: 'customer', entity_id: input.customer_id, after: input, reason: input.note });
  return e;
}

export async function extendEntitlement(ctx: Ctx, businessId: string, id: string, expiresAt: string, note: string) {
  return ownerOnly(ctx, businessId, 'ledger.extend', `Extend validity to ${expiresAt}: ${note}`, { business_id: businessId, id, expiresAt, note }, () => applyExtend(ctx, businessId, id, expiresAt, note));
}
async function applyExtend(ctx: Ctx, businessId: string, id: string, expiresAt: string, note: string) {
  const e = await getEntitlement(ctx, id);
  const row = await one(ctx, `UPDATE customer_entitlements SET expires_at = $2, status = CASE WHEN status = 'expired' THEN 'active' ELSE status END WHERE id = $1 RETURNING *`, [id, new Date(expiresAt)]);
  if (e.status === 'expired') {
    // restore balances removed at expiry
    const ex = await q(ctx, `SELECT * FROM ledger_entries WHERE entitlement_id = $1 AND reason = 'expire'`, [id]);
    for (const x of ex) await addLedger(ctx, { business_id: businessId, customer_id: x.customer_id, entitlement_id: id, kind: x.kind, item_id: x.item_id, delta: -x.delta, reason: 'adjust', note: 'validity extended' });
  }
  await audit(ctx, { business_id: businessId, action: 'entitlement.extend', entity: 'entitlement', entity_id: id, before: { expires_at: e.expires_at }, after: { expires_at: row.expires_at }, reason: note });
  return row;
}

export async function transferEntitlement(ctx: Ctx, businessId: string, id: string, toCustomerId: string, note: string) {
  return ownerOnly(ctx, businessId, 'ledger.transfer', `Transfer card to another customer: ${note}`, { business_id: businessId, id, toCustomerId, note }, () => applyTransfer(ctx, businessId, id, toCustomerId, note));
}
async function applyTransfer(ctx: Ctx, businessId: string, id: string, toCustomerId: string, note: string) {
  const e = await getEntitlement(ctx, id);
  const to = await one(ctx, 'SELECT id FROM customers WHERE id = $1 AND business_id = $2', [toCustomerId, businessId]);
  if (!to) throw notFound('Customer');
  await q(ctx, 'UPDATE customer_entitlements SET customer_id = $2 WHERE id = $1', [id, toCustomerId]);
  await q(ctx, 'UPDATE ledger_entries SET customer_id = $2 WHERE entitlement_id = $1', [id, toCustomerId]);
  await audit(ctx, { business_id: businessId, action: 'entitlement.transfer', entity: 'entitlement', entity_id: id, before: { customer_id: e.customer_id }, after: { customer_id: toCustomerId }, reason: note });
  return { id, customer_id: toCustomerId };
}

export async function refundEntitlement(ctx: Ctx, businessId: string, id: string, input: { amount_paise: number; mode: 'cash' | 'upi' | 'card' | 'other'; note: string }) {
  return ownerOnly(ctx, businessId, 'ledger.refund', `Refund ₹${input.amount_paise / 100} for card: ${input.note}`, { business_id: businessId, id, input }, () => applyRefund(ctx, businessId, id, input));
}
async function applyRefund(ctx: Ctx, businessId: string, id: string, input: { amount_paise: number; mode: string; note: string }) {
  const e = await getEntitlement(ctx, id);
  if (e.status !== 'active') throw badRequest(`Card is ${e.status}`);
  const bal = await q(ctx, `SELECT kind, item_id, sum(delta)::int AS bal FROM ledger_entries WHERE entitlement_id = $1 GROUP BY 1,2`, [id]);
  for (const b of bal) if (b.bal > 0 && b.kind !== 'benefit') await addLedger(ctx, { business_id: businessId, customer_id: e.customer_id, entitlement_id: id, kind: b.kind, item_id: b.item_id, delta: -b.bal, reason: 'refund', note: input.note });
  await q(ctx, `UPDATE customer_entitlements SET status = 'refunded' WHERE id = $1`, [id]);
  await q(ctx, `INSERT INTO payments (business_id, customer_id, kind, mode, amount_paise, entitlement_id, reference, created_by, created_at) VALUES ($1,$2,'refund',$3,$4,$5,$6,$7,$8)`,
    [businessId, e.customer_id, input.mode, input.amount_paise, id, input.note, JSON.stringify({ name: actorLabel(ctx.actor) }), ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'entitlement.refund', entity: 'entitlement', entity_id: id, after: input, reason: input.note });
  await emit(ctx, businessId, 'entitlement.refunded', id, { amount_paise: input.amount_paise });
  return { id, status: 'refunded' };
}

registerApprovalExecutor('ledger.adjust', (ctx, p) => applyAdjust(ctx, p.business_id, p.input));
registerApprovalExecutor('ledger.extend', (ctx, p) => applyExtend(ctx, p.business_id, p.id, p.expiresAt, p.note));
registerApprovalExecutor('ledger.transfer', (ctx, p) => applyTransfer(ctx, p.business_id, p.id, p.toCustomerId, p.note));
registerApprovalExecutor('ledger.refund', (ctx, p) => applyRefund(ctx, p.business_id, p.id, p.input));

/** Expire entitlements whose validity has passed; remaining balance is written off with an 'expire' entry. */
export async function expireEntitlements(ctx: Ctx, businessId: string) {
  const due = await q(ctx, `SELECT * FROM customer_entitlements WHERE business_id = $1 AND status = 'active' AND expires_at <= $2`, [businessId, ctx.now]);
  for (const e of due) {
    const bal = await q(ctx, `SELECT kind, item_id, sum(delta)::int AS bal FROM ledger_entries WHERE entitlement_id = $1 AND kind IN ('prepaid','session') GROUP BY 1,2`, [e.id]);
    for (const b of bal) if (b.bal > 0) await addLedger(ctx, { business_id: businessId, customer_id: e.customer_id, entitlement_id: e.id, kind: b.kind, item_id: b.item_id, delta: -b.bal, reason: 'expire' });
    await q(ctx, `UPDATE customer_entitlements SET status = 'expired' WHERE id = $1`, [e.id]);
    await emit(ctx, businessId, 'entitlement.expired', e.id, { customer_id: e.customer_id, name: e.name });
  }
  return due.length;
}

/** Bring over balances from the salon's old system. */
export async function importBalance(ctx: Ctx, businessId: string, customerId: string, input: { prepaid_paise?: number; points?: number; expires_at?: string | null; package?: { item_id: string; sessions: number }[]; note?: string }) {
  requirePerm(ctx, businessId, 'data.import');
  if (input.prepaid_paise && input.prepaid_paise > 0) {
    const e = await one(ctx, `INSERT INTO customer_entitlements (business_id, customer_id, type, name, starts_at, expires_at, imported) VALUES ($1,$2,'prepaid','Imported balance',$3,$4,true) RETURNING id`,
      [businessId, customerId, ctx.now, input.expires_at ? new Date(input.expires_at) : null]);
    await addLedger(ctx, { business_id: businessId, customer_id: customerId, entitlement_id: e.id, kind: 'prepaid', delta: input.prepaid_paise, reason: 'import', note: input.note });
  }
  if (input.package?.length) {
    const e = await one(ctx, `INSERT INTO customer_entitlements (business_id, customer_id, type, name, starts_at, expires_at, imported) VALUES ($1,$2,'package','Imported package',$3,$4,true) RETURNING id`,
      [businessId, customerId, ctx.now, input.expires_at ? new Date(input.expires_at) : null]);
    for (const x of input.package) await addLedger(ctx, { business_id: businessId, customer_id: customerId, entitlement_id: e.id, kind: 'session', item_id: x.item_id, delta: x.sessions, reason: 'import' });
  }
  if (input.points && input.points > 0) await addLedger(ctx, { business_id: businessId, customer_id: customerId, kind: 'points', delta: input.points, reason: 'import' });
}

/**
 * Points expire first-in-first-out: points earned before the cutoff expire unless they were already used
 * (every deduction — redemption, reversal, earlier expiry — counts against the oldest points first).
 */
async function pointsToExpire(ctx: Ctx, businessId: string, cutoff: Date, customerId?: string) {
  return q<{ customer_id: string; expire: number }>(ctx, `
    SELECT customer_id, least(bal, old_credit - debits)::int AS expire FROM (
      SELECT customer_id, sum(delta) AS bal,
        coalesce(sum(delta) FILTER (WHERE delta > 0 AND created_at < $2), 0) AS old_credit,
        coalesce(-sum(delta) FILTER (WHERE delta < 0), 0) AS debits
      FROM ledger_entries WHERE business_id = $1 AND kind = 'points' AND ($3::uuid IS NULL OR customer_id = $3)
      GROUP BY customer_id) s
    WHERE least(bal, old_credit - debits) > 0`, [businessId, cutoff, customerId ?? null]);
}

/** Expire loyalty points older than the rule's expiry_days. Safe to run repeatedly (already-expired points count as used). */
export async function expirePoints(ctx: Ctx, businessId: string) {
  const rule = (await flags(ctx, businessId))['loyalty.rule'] as any;
  if (!(await flags(ctx, businessId))['loyalty.enabled'] || rule?.type !== 'percent' || !rule.expiry_days) return 0;
  const rows = await pointsToExpire(ctx, businessId, new Date(ctx.now.getTime() - rule.expiry_days * 86400000));
  for (const r of rows) await addLedger(ctx, { business_id: businessId, customer_id: r.customer_id, kind: 'points', delta: -r.expire, reason: 'expire', note: `Points older than ${rule.expiry_days} days` });
  return rows.reduce((a, r) => a + r.expire, 0);
}
