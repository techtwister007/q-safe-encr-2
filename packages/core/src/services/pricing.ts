/**
 * Pure bill calculator. No database access: everything it needs is passed in, so it is easy to test and
 * to reuse for previews (counter shows the exact total before saving).
 *
 * Order of application (per spec): variant price → package session / monthly free benefit → member price →
 * offer → manual discount → loyalty points / stamp reward → GST → payments (handled by billing).
 */
import { badRequest } from '../errors.ts';

export interface PItem {
  id: string; kind: 'service' | 'product'; name: string; category_id: string | null; price_paise: number; price_type: 'fixed' | 'from';
  min_price_paise: number | null; max_price_paise: number | null; gst_rate_bps: number; active: boolean;
  variants: { id: string; name: string; price_paise: number; active: boolean }[];
  addons: { id: string; name: string; price_paise: number; active: boolean }[];
}
export interface PProduct { id: string; type: 'prepaid' | 'package' | 'membership'; name: string; price_paise: number; gst_rate_bps: number; active: boolean }
export interface PEntitlement {
  id: string; type: 'prepaid' | 'package' | 'membership'; customer_id: string; family_shared: boolean; expires_at: string | null; name: string;
  sessions: Record<string, number>; session_values: Record<string, number>; prepaid_balance: number;
  benefits: { category_discounts?: { category_id: string; bps: number }[]; item_prices?: { item_id: string; variant_id?: string | null; price_paise: number }[]; monthly_free?: { item_id: string; count: number }[] };
  /** monthly free benefit used this period: item_id → count */
  benefit_used: Record<string, number>;
}
export interface POffer { id: string; code: string; kind: 'flat' | 'percent'; value: number; scope: 'bill' | 'category' | 'item'; scope_ids: string[]; min_bill_paise: number; combinable_with_member: boolean }
export interface PStaff { id: string; commission_bps: number; commission_overrides: Record<string, number> }
export type LoyaltyRule = { type: 'percent'; earn_bps: number; point_value_paise: number; min_redeem_points: number } | { type: 'stamps'; every: number; reward_paise: number };

export interface LineInput { item_id?: string; variant_id?: string | null; addon_ids?: string[]; staff_id?: string | null; qty?: number; price_paise?: number | null; product_id?: string; use_package?: boolean; use_benefit?: boolean }
export interface BillInput {
  lines: LineInput[];
  offer_code?: string | null;
  discount?: { kind: 'flat' | 'percent'; value: number; reason?: string | null } | null;
  redeem_points?: number;
  redeem_stamps?: boolean;
}
export interface PricingContext {
  items: Map<string, PItem>;
  products: Map<string, PProduct>;
  staff: Map<string, PStaff>;
  entitlements: PEntitlement[];
  offer: POffer | null;
  settings: {
    gst_enabled: boolean; tax_inclusive: boolean; prepaid_gst_at_sale: boolean; member_combines_with_offers: boolean; commission_enabled: boolean;
    loyalty_enabled: boolean; loyalty: LoyaltyRule; points_balance: number; stamps_balance: number;
    max_discount_percent: number; max_discount_paise: number;
    /** Salon-wide minimum bill for any offer (the offer's own minimum wins when higher). */
    offer_min_order_paise?: number;
    /** An offer never takes more than this % of the bill it applies to. */
    offer_max_percent?: number;
    /** Points can pay at most this % of a bill (loyalty is never a free service either). */
    points_max_percent?: number;
  };
}

export interface PricedLine {
  kind: 'service' | 'product' | 'addon' | 'entitlement'; item_id: string | null; variant_id: string | null; addon_id: string | null; product_id: string | null;
  name: string; staff_id: string | null; category_id: string | null; qty: number; unit_price_paise: number; gross_paise: number;
  member_discount_paise: number; offer_discount_paise: number; package_entitlement_id: string | null; package_value_paise: number; benefit_free: boolean;
  benefit_entitlement_id: string | null; bill_discount_paise: number; net_paise: number; tax_rate_bps: number; tax_paise: number; taxable_paise: number;
  commission_paise: number; parent_index: number | null;
}

export interface PricedBill {
  lines: PricedLine[];
  gross_paise: number; member_discount_paise: number; offer_discount_paise: number; package_covered_paise: number; manual_discount_paise: number;
  points_redeemed: number; points_value_paise: number; stamps_redeemed: number; stamp_reward_paise: number;
  taxable_paise: number; tax_paise: number; total_paise: number; service_revenue_paise: number;
  sessions_used: { entitlement_id: string; item_id: string; count: number }[];
  benefits_used: { entitlement_id: string; item_id: string; count: number }[];
  needs_approval: boolean; approval_reason: string | null; warnings: string[]; offer_id: string | null;
}

/** Split `amount` across weights proportionally with exact integer totals (largest remainder). */
export function prorate(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (amount === 0 || total === 0) return weights.map(() => 0);
  const raw = weights.map((w) => (amount * w) / total);
  const floors = raw.map(Math.floor);
  let rem = amount - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) { if (rem <= 0) break; floors[i]++; rem--; }
  return floors;
}

function byExpiry(a: PEntitlement, b: PEntitlement) {
  return (a.expires_at ?? '9999').localeCompare(b.expires_at ?? '9999');
}

export function priceBill(input: BillInput, c: PricingContext): PricedBill {
  const s = c.settings;
  const warnings: string[] = [];
  const lines: PricedLine[] = [];
  const sessionsLeft = new Map<string, Record<string, number>>(c.entitlements.filter((e) => e.type === 'package').map((e) => [e.id, { ...e.sessions }]));
  const benefitUsed = new Map<string, Record<string, number>>(c.entitlements.filter((e) => e.type === 'membership').map((e) => [e.id, { ...e.benefit_used }]));
  const sessionsUsed: PricedBill['sessions_used'] = [];
  const benefitsUsed: PricedBill['benefits_used'] = [];
  const packages = c.entitlements.filter((e) => e.type === 'package').sort(byExpiry);
  const memberships = c.entitlements.filter((e) => e.type === 'membership').sort(byExpiry);

  if (!input.lines?.length) throw badRequest('Add at least one service, product or card to the bill');

  for (const li of input.lines) {
    const qty = li.qty ?? 1;
    if (!Number.isInteger(qty) || qty < 1) throw badRequest('Quantity must be a whole number ≥ 1');
    if (li.product_id) {
      const p = c.products.get(li.product_id);
      if (!p || !p.active) throw badRequest('Unknown or inactive prepaid/package/membership product');
      const taxRate = p.type === 'prepaid' ? (s.prepaid_gst_at_sale ? p.gst_rate_bps : 0) : p.gst_rate_bps;
      lines.push(blank({ kind: 'entitlement', product_id: p.id, name: p.name, qty, unit_price_paise: p.price_paise, gross_paise: p.price_paise * qty, tax_rate_bps: taxRate, staff_id: li.staff_id ?? null }));
      continue;
    }
    const item = li.item_id ? c.items.get(li.item_id) : undefined;
    if (!item || !item.active) throw badRequest('Unknown or inactive service/product');
    const activeVariants = item.variants.filter((v) => v.active);
    let unit = item.price_paise;
    let name = item.name;
    let variantId: string | null = null;
    if (li.variant_id) {
      const v = item.variants.find((x) => x.id === li.variant_id);
      if (!v) throw badRequest(`Variant does not belong to ${item.name}`);
      unit = v.price_paise;
      name = `${item.name} · ${v.name}`;
      variantId = v.id;
    } else if (activeVariants.length) {
      throw badRequest(`Choose an option for ${item.name}: ${activeVariants.map((v) => v.name).join(', ')}`);
    }
    if (item.price_type === 'from' && !variantId) {
      const min = item.min_price_paise ?? item.price_paise;
      const max = item.max_price_paise;
      if (li.price_paise == null) throw badRequest(`Enter the final price for ${item.name} (from ${min / 100})`);
      if (li.price_paise < min || (max != null && li.price_paise > max)) throw badRequest(`Price for ${item.name} must be between ₹${min / 100} and ${max != null ? '₹' + max / 100 : 'no limit'}`);
      unit = li.price_paise;
    } else if (li.price_paise != null && li.price_paise !== unit) {
      throw badRequest(`${item.name} has a fixed price; use a discount with a reason instead`);
    }
    const line = blank({ kind: item.kind, item_id: item.id, variant_id: variantId, name, staff_id: li.staff_id ?? null, category_id: item.category_id, qty, unit_price_paise: unit, gross_paise: unit * qty, tax_rate_bps: item.gst_rate_bps });

    // package session
    let covered = false;
    if (li.use_package !== false && item.kind === 'service') {
      for (const p of packages) {
        const left = sessionsLeft.get(p.id)!;
        if ((left[item.id] ?? 0) >= qty) {
          left[item.id] -= qty;
          line.package_entitlement_id = p.id;
          line.package_value_paise = (p.session_values[item.id] ?? unit) * qty;
          line.tax_rate_bps = 0; // GST charged when the package was sold
          sessionsUsed.push({ entitlement_id: p.id, item_id: item.id, count: qty });
          covered = true;
          break;
        }
      }
    }
    // monthly free benefit of a membership
    if (!covered && li.use_benefit !== false) {
      for (const m of memberships) {
        const free = m.benefits.monthly_free?.find((f) => f.item_id === item.id);
        if (!free) continue;
        const used = benefitUsed.get(m.id)!;
        if ((used[item.id] ?? 0) + qty <= free.count) {
          used[item.id] = (used[item.id] ?? 0) + qty;
          line.benefit_free = true;
          line.benefit_entitlement_id = m.id;
          benefitsUsed.push({ entitlement_id: m.id, item_id: item.id, count: qty });
          covered = true;
          break;
        }
      }
    }
    if (!covered) {
      // member price: best of fixed member price and category % discount across active memberships
      let best = 0;
      for (const m of memberships) {
        const ip = m.benefits.item_prices?.find((p) => p.item_id === item.id && (!p.variant_id || p.variant_id === variantId));
        if (ip) best = Math.max(best, line.gross_paise - ip.price_paise * qty);
        const cd = m.benefits.category_discounts?.find((d) => d.category_id === item.category_id);
        if (cd) best = Math.max(best, Math.floor((line.gross_paise * cd.bps) / 10000));
      }
      line.member_discount_paise = Math.max(0, Math.min(best, line.gross_paise));
    }
    lines.push(line);
    const parentIndex = lines.length - 1;

    for (const addonId of li.addon_ids ?? []) {
      const a = item.addons.find((x) => x.id === addonId && x.active);
      if (!a) throw badRequest(`Add-on not available for ${item.name}`);
      lines.push(blank({ kind: 'addon', item_id: item.id, addon_id: a.id, name: `+ ${a.name}`, staff_id: li.staff_id ?? null, category_id: item.category_id, qty, unit_price_paise: a.price_paise, gross_paise: a.price_paise * qty, tax_rate_bps: item.gst_rate_bps, parent_index: parentIndex }));
    }
  }

  const covered = (l: PricedLine) => !!l.package_entitlement_id || l.benefit_free;
  const discountable = (l: PricedLine) => l.kind !== 'entitlement' && !covered(l);

  // offer
  let offerId: string | null = null;
  if (c.offer) {
    const o = c.offer;
    const eligible = lines.filter((l) => discountable(l) && (o.scope === 'bill' || (o.scope === 'category' && l.category_id && o.scope_ids.includes(l.category_id)) || (o.scope === 'item' && l.item_id && o.scope_ids.includes(l.item_id)))
      && (l.member_discount_paise === 0 || (o.combinable_with_member && s.member_combines_with_offers)));
    const base = eligible.reduce((a, l) => a + l.gross_paise - l.member_discount_paise, 0);
    if (!eligible.length) warnings.push(`Offer ${o.code} does not apply to these items`);
    else if (base < Math.max(o.min_bill_paise, s.offer_min_order_paise ?? 0)) warnings.push(`Offer ${o.code} needs a bill of at least ₹${Math.max(o.min_bill_paise, s.offer_min_order_paise ?? 0) / 100}`);
    else {
      offerId = o.id;
      const cap = Math.floor((base * Math.min(100, Math.max(0, s.offer_max_percent ?? 100))) / 100);
      const raw = o.kind === 'percent'
        ? eligible.reduce((a, l) => a + Math.floor(((l.gross_paise - l.member_discount_paise) * o.value) / 100), 0)
        : Math.min(o.value, base);
      if (o.kind === 'percent' && raw <= cap) {
        for (const l of eligible) l.offer_discount_paise = Math.floor(((l.gross_paise - l.member_discount_paise) * o.value) / 100);
      } else {
        const amt = Math.min(raw, cap);
        if (amt < raw) warnings.push(`Offer ${o.code} is limited to ${s.offer_max_percent}% of this bill`);
        const parts = prorate(amt, eligible.map((l) => l.gross_paise - l.member_discount_paise));
        eligible.forEach((l, i) => (l.offer_discount_paise = parts[i]));
      }
    }
  }

  const lineNet = (l: PricedLine) => (covered(l) ? 0 : l.gross_paise - l.member_discount_paise - l.offer_discount_paise);
  const discBase = lines.filter(discountable);
  const discBaseTotal = discBase.reduce((a, l) => a + lineNet(l), 0);

  // manual discount
  let manual = 0;
  let needsApproval = false;
  let approvalReason: string | null = null;
  if (input.discount && input.discount.value > 0) {
    const d = input.discount;
    if (!d.reason?.trim()) throw badRequest('Choose a reason for the discount');
    manual = d.kind === 'percent' ? Math.floor((discBaseTotal * Math.min(d.value, 100)) / 100) : Math.min(Math.round(d.value), discBaseTotal);
    const pct = discBaseTotal ? (manual * 100) / discBaseTotal : 0;
    if (pct > s.max_discount_percent + 1e-9 || manual > s.max_discount_paise) {
      needsApproval = true;
      approvalReason = `Discount ${Math.round(pct)}% (₹${manual / 100}) is above the limit of ${s.max_discount_percent}% / ₹${s.max_discount_paise / 100}`;
    }
  }

  // loyalty redemption
  let pointsRedeemed = 0, pointsValue = 0, stampsRedeemed = 0, stampReward = 0;
  const afterManual = discBaseTotal - manual;
  if (s.loyalty_enabled && input.redeem_points && input.redeem_points > 0) {
    if (s.loyalty.type !== 'percent') throw badRequest('This salon uses visit stamps, not points');
    if (input.redeem_points > s.points_balance) throw badRequest(`Only ${s.points_balance} points available`);
    if (input.redeem_points < s.loyalty.min_redeem_points) throw badRequest(`Minimum ${s.loyalty.min_redeem_points} points to redeem`);
    const maxPoints = Math.floor(Math.floor((afterManual * Math.min(100, Math.max(0, s.points_max_percent ?? 100))) / 100) / s.loyalty.point_value_paise);
    pointsRedeemed = Math.min(input.redeem_points, maxPoints);
    if (pointsRedeemed < input.redeem_points && (s.points_max_percent ?? 100) < 100) warnings.push(`Points can pay at most ${s.points_max_percent}% of this bill`);
    pointsValue = pointsRedeemed * s.loyalty.point_value_paise;
  }
  if (s.loyalty_enabled && input.redeem_stamps) {
    if (s.loyalty.type !== 'stamps') throw badRequest('This salon uses points, not stamps');
    if (s.stamps_balance < s.loyalty.every) throw badRequest(`${s.loyalty.every} stamps needed for the reward`);
    stampsRedeemed = s.loyalty.every;
    stampReward = Math.min(s.loyalty.reward_paise, afterManual - pointsValue);
  }

  const billDiscount = manual + pointsValue + stampReward;
  const parts = prorate(billDiscount, discBase.map(lineNet));
  discBase.forEach((l, i) => (l.bill_discount_paise = parts[i]));

  let taxTotal = 0, taxable = 0, total = 0, serviceRevenue = 0;
  for (const l of lines) {
    l.net_paise = lineNet(l) - l.bill_discount_paise;
    const rate = s.gst_enabled ? l.tax_rate_bps : 0;
    l.tax_rate_bps = rate;
    if (s.tax_inclusive) {
      l.tax_paise = rate ? Math.round((l.net_paise * rate) / (10000 + rate)) : 0;
      l.taxable_paise = l.net_paise - l.tax_paise;
      total += l.net_paise;
    } else {
      l.tax_paise = rate ? Math.round((l.net_paise * rate) / 10000) : 0;
      l.taxable_paise = l.net_paise;
      total += l.net_paise + l.tax_paise;
    }
    taxTotal += l.tax_paise;
    taxable += l.taxable_paise;
    if (l.kind !== 'entitlement') serviceRevenue += l.taxable_paise + l.package_value_paise + (l.benefit_free ? 0 : 0);
    // commission: on the pre-tax value of the work; package sessions use the session value; free benefits use list price
    if (s.commission_enabled && l.staff_id && l.kind !== 'entitlement') {
      const st = c.staff.get(l.staff_id);
      if (st) {
        const bps = (l.category_id && st.commission_overrides?.[l.category_id] != null) ? st.commission_overrides[l.category_id] : st.commission_bps;
        const base = l.package_entitlement_id ? l.package_value_paise : l.benefit_free ? l.gross_paise : l.taxable_paise;
        l.commission_paise = Math.round((base * bps) / 10000);
      }
    }
  }

  return {
    lines,
    gross_paise: lines.reduce((a, l) => a + l.gross_paise, 0),
    member_discount_paise: lines.reduce((a, l) => a + l.member_discount_paise, 0),
    offer_discount_paise: lines.reduce((a, l) => a + l.offer_discount_paise, 0),
    package_covered_paise: lines.filter(covered).reduce((a, l) => a + l.gross_paise, 0),
    manual_discount_paise: manual,
    points_redeemed: pointsRedeemed, points_value_paise: pointsValue, stamps_redeemed: stampsRedeemed, stamp_reward_paise: stampReward,
    taxable_paise: taxable, tax_paise: taxTotal, total_paise: total, service_revenue_paise: serviceRevenue,
    sessions_used: sessionsUsed, benefits_used: benefitsUsed, needs_approval: needsApproval, approval_reason: approvalReason, warnings, offer_id: offerId,
  };
}

function blank(p: Partial<PricedLine> & Pick<PricedLine, 'kind' | 'name' | 'qty' | 'unit_price_paise' | 'gross_paise'>): PricedLine {
  return {
    item_id: null, variant_id: null, addon_id: null, product_id: null, staff_id: null, category_id: null, member_discount_paise: 0, offer_discount_paise: 0,
    package_entitlement_id: null, package_value_paise: 0, benefit_free: false, benefit_entitlement_id: null, bill_discount_paise: 0, net_paise: 0,
    tax_rate_bps: 0, tax_paise: 0, taxable_paise: 0, commission_paise: 0, parent_index: null, ...p,
  };
}

/** Loyalty earned on a bill. `eligiblePaise` = amount paid by cash/UPI/card (+ prepaid if allowed). */
export function loyaltyEarned(rule: LoyaltyRule, eligiblePaise: number, hasService: boolean): { points: number; stamps: number } {
  if (rule.type === 'percent') return { points: Math.floor((eligiblePaise * rule.earn_bps) / 10000 / rule.point_value_paise), stamps: 0 };
  return { points: 0, stamps: hasService ? 1 : 0 };
}
