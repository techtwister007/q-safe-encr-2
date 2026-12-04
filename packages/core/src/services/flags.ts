import { hasAgencyPerm, hasPerm, one, q, type Ctx } from '../context.ts';
import { badRequest, forbidden, notFound } from '../errors.ts';
import { audit } from './audit.ts';

export interface FlagDef { key: string; type: 'boolean' | 'number' | 'string' | 'json'; default: unknown; description: string; owner_editable?: boolean; category: string }

export const FLAG_DEFINITIONS: FlagDef[] = [
  // billing & tax
  { key: 'gst.enabled', type: 'boolean', default: false, description: 'Issue GST invoices (GSTIN, HSN/SAC, tax breakup)', owner_editable: true, category: 'billing' },
  { key: 'gst.tax_inclusive', type: 'boolean', default: true, description: 'Menu prices include GST', owner_editable: true, category: 'billing' },
  { key: 'gst.prepaid_mode', type: 'string', default: 'at_use', description: "GST on prepaid credit: 'at_use' (charged on each bill) or 'at_sale' (charged when credit is sold)", owner_editable: true, category: 'billing' },
  { key: 'discounts.max_percent_without_approval', type: 'number', default: 20, description: 'Largest bill discount (%) a receptionist can give without owner approval', owner_editable: true, category: 'billing' },
  { key: 'discounts.max_paise_without_approval', type: 'number', default: 100000, description: 'Largest bill discount (paise) without owner approval', owner_editable: true, category: 'billing' },
  { key: 'offers.min_order_paise', type: 'number', default: 50000, description: 'Minimum bill (paise) before any offer code, referral credit, birthday or welcome code applies. An offer with a higher minimum of its own uses that.', owner_editable: true, category: 'billing' },
  { key: 'offers.max_percent_of_bill', type: 'number', default: 50, description: 'An offer code never takes more than this % off the bill it applies to, so nobody gets a service free', owner_editable: true, category: 'billing' },
  { key: 'discounts.reasons', type: 'json', default: ['Regular', 'Owner friend', 'Complaint', 'Festival', 'Other'], description: 'Discount reason choices', owner_editable: true, category: 'billing' },
  { key: 'staff.commission_enabled', type: 'boolean', default: true, description: 'Calculate stylist commission on bills', owner_editable: true, category: 'billing' },
  // stored value
  { key: 'loyalty.enabled', type: 'boolean', default: true, description: 'Loyalty points / stamps', owner_editable: true, category: 'loyalty' },
  { key: 'loyalty.rule', type: 'json', default: { type: 'percent', earn_bps: 500, point_value_paise: 10, min_redeem_points: 100, expiry_days: null }, description: "One loyalty rule: {type:'percent',earn_bps,point_value_paise,min_redeem_points} or {type:'stamps',every,reward_paise}", owner_editable: true, category: 'loyalty' },
  { key: 'prepaid.enabled', type: 'boolean', default: true, description: 'Sell prepaid cards', owner_editable: true, category: 'loyalty' },
  { key: 'packages.enabled', type: 'boolean', default: true, description: 'Sell service packages', owner_editable: true, category: 'loyalty' },
  { key: 'memberships.enabled', type: 'boolean', default: true, description: 'Sell memberships', owner_editable: true, category: 'loyalty' },
  { key: 'entitlements.member_combines_with_offers', type: 'boolean', default: false, description: 'Member price can combine with offer codes', owner_editable: true, category: 'loyalty' },
  { key: 'entitlements.points_on_prepaid', type: 'boolean', default: false, description: 'Earn loyalty points on amounts paid from prepaid balance', owner_editable: true, category: 'loyalty' },
  { key: 'entitlements.low_balance_paise', type: 'number', default: 50000, description: 'Prepaid balance below which a low-balance message is sent', owner_editable: true, category: 'loyalty' },
  { key: 'entitlements.unused_session_days', type: 'number', default: 45, description: 'Days without using package sessions before a nudge', owner_editable: true, category: 'loyalty' },
  // bookings
  { key: 'booking_requests.enabled', type: 'boolean', default: true, description: 'Accept booking requests from site, tap page and WhatsApp', owner_editable: true, category: 'bookings' },
  { key: 'booking.exact_times', type: 'boolean', default: false, description: 'Let customers pick exact times (otherwise morning/afternoon/evening)', owner_editable: true, category: 'bookings' },
  { key: 'booking.reminder_hours', type: 'number', default: 3, description: 'Hours before an appointment to send a reminder', owner_editable: true, category: 'bookings' },
  { key: 'booking.min_notice_minutes', type: 'number', default: 60, description: 'Shortest notice (minutes) for an online booking', owner_editable: true, category: 'bookings' },
  { key: 'booking.max_days_ahead', type: 'number', default: 30, description: 'How many days ahead customers can book online', owner_editable: true, category: 'bookings' },
  { key: 'booking.slot_minutes', type: 'number', default: 30, description: 'Online slot step in minutes', owner_editable: true, category: 'bookings' },
  { key: 'booking.online_auto_confirm', type: 'boolean', default: true, description: 'Online bookings are confirmed at once (off: they wait in the inbox as requests)', owner_editable: true, category: 'bookings' },
  { key: 'booking.cancel_hours_before', type: 'number', default: 3, description: 'Customers can cancel or reschedule until this many hours before the appointment', owner_editable: true, category: 'bookings' },
  { key: 'payments.online', type: 'boolean', default: false, description: 'Show online payment as a choice when booking (gateway not connected yet)', category: 'bookings' },
  { key: 'advance_payments.enabled', type: 'boolean', default: true, description: 'Record advance payments on bookings', owner_editable: true, category: 'bookings' },
  { key: 'business.closing_time', type: 'string', default: '21:00', description: 'Usual closing time (local)', owner_editable: true, category: 'operations' },
  { key: 'leads.stale_hours', type: 'number', default: 4, description: 'Hours before an untouched lead is flagged', owner_editable: true, category: 'operations' },
  { key: 'privacy.mask_phone_for_reception', type: 'boolean', default: false, description: 'Hide full customer numbers from receptionists', owner_editable: true, category: 'operations' },
  // messaging & automations
  { key: 'messaging.whatsapp_mode', type: 'string', default: 'shared', description: "WhatsApp mode: 'shared' (VectorScale number, Mode A) or 'own' (client number, Mode B)", category: 'messaging' },
  { key: 'messaging.receipts', type: 'boolean', default: true, description: 'Send digital bills on WhatsApp', owner_editable: true, category: 'messaging' },
  { key: 'messaging.promo_daily_cap', type: 'number', default: 200, description: 'Maximum promotional messages per day', category: 'messaging' },
  { key: 'messaging.quiet_hours', type: 'json', default: { start: '21:00', end: '09:00' }, description: 'No promotional messages in these local hours', category: 'messaging' },
  { key: 'reviews.post_visit_enabled', type: 'boolean', default: true, description: 'Post-visit thank-you with Google review link and private feedback', owner_editable: true, category: 'messaging' },
  { key: 'reviews.routing', type: 'string', default: 'soft', description: "After a rating: 'soft' = happy customers are asked for a Google review; unhappy ones are routed to a private complaint first, then still see a small Google link (within Google's review policy). 'strict' = the Google link only for happy ratings (review gating; against Google policy, at the salon's risk)", owner_editable: true, category: 'messaging' },
  { key: 'reviews.google_min_rating', type: 'number', default: 4, description: 'Ratings at or above this are asked for a Google review; below it opens a private complaint', owner_editable: true, category: 'messaging' },
  { key: 'reviews.alert_agency_on_low_rating', type: 'boolean', default: true, description: 'Also alert the VectorScale team (agency alert number) when a customer rates 1–3 or a complaint is opened', category: 'messaging' },
  { key: 'reviews.post_visit_delay_minutes', type: 'number', default: 120, description: 'Minutes after the bill to send the post-visit message', owner_editable: true, category: 'messaging' },
  { key: 'retention.revisit_reminders', type: 'boolean', default: true, description: 'Revisit reminders by service interval', owner_editable: true, category: 'messaging' },
  { key: 'retention.birthday_wishes', type: 'boolean', default: true, description: 'Birthday wishes', owner_editable: true, category: 'messaging' },
  { key: 'retention.anniversary_wishes', type: 'boolean', default: true, description: 'Anniversary wishes', owner_editable: true, category: 'messaging' },
  { key: 'retention.birthday_offer', type: 'string', default: '', description: 'Offer text added to birthday wishes', owner_editable: true, category: 'messaging' },
  { key: 'retention.inactive_days', type: 'json', default: [60, 90], description: 'Inactive segment thresholds (days)', category: 'messaging' },
  { key: 'owner.daily_summary', type: 'boolean', default: true, description: 'Daily WhatsApp summary to the owner', owner_editable: true, category: 'messaging' },
  { key: 'owner.daily_summary_time', type: 'string', default: '21:30', description: 'When the daily summary is sent if the day was not closed', owner_editable: true, category: 'messaging' },
  { key: 'attribution.window_days', type: 'number', default: 14, description: 'Days after a reminder/campaign in which a visit is credited to it', category: 'messaging' },
  // site & plan features
  { key: 'site.footer_credit', type: 'boolean', default: true, description: "Show 'Crafted by VectorScale' in the footer", category: 'site' },
  { key: 'site.branded_app', type: 'boolean', default: false, description: 'Installable branded app (PWA) with salon name and icon', category: 'site' },
  { key: 'site.custom_domain', type: 'boolean', default: false, description: 'Allow a custom domain', category: 'site' },
  { key: 'site.custom_code', type: 'boolean', default: false, description: 'Allow custom CSS / custom homepage', category: 'site' },
  { key: 'whatsapp.catalogue', type: 'boolean', default: false, description: 'WhatsApp catalogue export (Mode B)', category: 'site' },
  { key: 'tap.buttons', type: 'json', default: ['review', 'instagram', 'card', 'pay', 'book', 'whatsapp', 'contact', 'prices'], description: 'Default tap page buttons, in order', category: 'site' },
];

const DEF_MAP = new Map(FLAG_DEFINITIONS.map((d) => [d.key, d]));

export const PLAN_DEFAULTS: Record<string, Record<string, unknown>> = {
  basic: { 'messaging.whatsapp_mode': 'shared' },
  premium: { 'site.branded_app': true, 'site.custom_domain': true, 'site.custom_code': true, 'whatsapp.catalogue': true, 'messaging.whatsapp_mode': 'own' },
};

export async function syncFlagDefinitions(ctx: Ctx) {
  for (const d of FLAG_DEFINITIONS) {
    await q(ctx, `INSERT INTO flag_definitions (key, type, default_value, description, owner_editable, category) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (key) DO UPDATE SET type = EXCLUDED.type, default_value = EXCLUDED.default_value, description = EXCLUDED.description,
      owner_editable = EXCLUDED.owner_editable, category = EXCLUDED.category`,
      [d.key, d.type, JSON.stringify(d.default), d.description, !!d.owner_editable, d.category]);
  }
  for (const [plan, vals] of Object.entries(PLAN_DEFAULTS)) {
    for (const [key, value] of Object.entries(vals)) {
      await q(ctx, `INSERT INTO flag_values (scope_type, scope_key, key, value, updated_by) VALUES ('plan',$1,$2,$3,'system') ON CONFLICT (scope_type, scope_key, key) DO NOTHING`,
        [plan, key, JSON.stringify(value)]);
    }
  }
}

export type ResolvedFlags = Record<string, { value: unknown; source: string }>;

const SCOPE_ORDER = ['platform', 'vertical', 'plan', 'group', 'business', 'location'];

export async function resolveFlags(ctx: Ctx, businessId: string, locationId?: string | null): Promise<ResolvedFlags> {
  const b = await one<{ vertical: string; plan: string; tags: string[]; agency_id: string }>(ctx, 'SELECT vertical, plan, tags, agency_id FROM businesses WHERE id = $1', [businessId]);
  if (!b) throw notFound('Business');
  const groupKeys = b.tags.map((t) => `${b.agency_id}:${t}`).sort();
  const rows = await q<{ scope_type: string; scope_key: string; key: string; value: unknown }>(ctx,
    `SELECT scope_type, scope_key, key, value FROM flag_values WHERE
      (scope_type = 'platform' AND scope_key = '*') OR (scope_type = 'vertical' AND scope_key = $1) OR (scope_type = 'plan' AND scope_key = $2)
      OR (scope_type = 'group' AND scope_key = ANY($3)) OR (scope_type = 'business' AND scope_key = $4) OR (scope_type = 'location' AND scope_key = $5)`,
    [b.vertical, b.plan, groupKeys, businessId, locationId ?? '']);
  rows.sort((x, y) => SCOPE_ORDER.indexOf(x.scope_type) - SCOPE_ORDER.indexOf(y.scope_type) || x.scope_key.localeCompare(y.scope_key));
  const out: ResolvedFlags = {};
  for (const d of FLAG_DEFINITIONS) out[d.key] = { value: d.default, source: 'default' };
  for (const r of rows) {
    if (!out[r.key]) continue;
    out[r.key] = { value: r.value, source: r.scope_type === 'group' ? `group:${r.scope_key.split(':')[1]}` : r.scope_type };
  }
  return out;
}

/** Plain key → value map. */
export async function flags(ctx: Ctx, businessId: string, locationId?: string | null): Promise<Record<string, any>> {
  const r = await resolveFlags(ctx, businessId, locationId);
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.value]));
}

function validate(def: FlagDef, value: unknown) {
  const ok = def.type === 'boolean' ? typeof value === 'boolean'
    : def.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
    : def.type === 'string' ? typeof value === 'string'
    : value !== undefined;
  if (!ok) throw badRequest(`Flag ${def.key} expects a ${def.type}`);
  if (def.key === 'gst.prepaid_mode' && !['at_use', 'at_sale'].includes(value as string)) throw badRequest("gst.prepaid_mode must be 'at_use' or 'at_sale'");
  if (def.key === 'messaging.whatsapp_mode' && !['shared', 'own'].includes(value as string)) throw badRequest("messaging.whatsapp_mode must be 'shared' or 'own'");
}

export interface FlagScope { type: 'platform' | 'vertical' | 'plan' | 'group' | 'business' | 'location'; key: string; agency_id?: string; business_id?: string }

/** Set (value) or clear (value === null) a flag at a scope. */
export async function setFlag(ctx: Ctx, scope: FlagScope, key: string, value: unknown) {
  const def = DEF_MAP.get(key);
  if (!def) throw badRequest(`Unknown flag ${key}`);
  if (value !== null) validate(def, value);
  let scopeKey = scope.key;
  let businessId: string | null = null;
  if (scope.type === 'business' || scope.type === 'location') {
    businessId = scope.type === 'business' ? scope.key : scope.business_id ?? null;
    if (!businessId) throw badRequest('business_id required for location scope');
    const allowed = hasPerm(ctx, businessId, 'flags.write') || (def.owner_editable && hasPerm(ctx, businessId, 'flags.write_owner'));
    if (!allowed) throw forbidden(def.owner_editable ? 'Missing permission to change this setting' : `Only VectorScale can change ${key}`);
  } else if (scope.type === 'group') {
    if (!scope.agency_id) throw badRequest('agency_id required for group scope');
    if (!hasAgencyPerm(ctx, scope.agency_id, 'agency.write')) throw forbidden();
    scopeKey = `${scope.agency_id}:${scope.key}`;
  } else {
    if (!(ctx.actor.platform)) throw forbidden('Only platform admins can change platform, vertical or plan defaults');
  }
  const before = await one(ctx, 'SELECT value FROM flag_values WHERE scope_type = $1 AND scope_key = $2 AND key = $3', [scope.type, scopeKey, key]);
  if (value === null) {
    await q(ctx, 'DELETE FROM flag_values WHERE scope_type = $1 AND scope_key = $2 AND key = $3', [scope.type, scopeKey, key]);
  } else {
    await q(ctx, `INSERT INTO flag_values (scope_type, scope_key, business_id, agency_id, key, value, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (scope_type, scope_key, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [scope.type, scopeKey, businessId, scope.type === 'group' ? scope.agency_id : null, key, JSON.stringify(value), ctx.actor.name]);
  }
  await audit(ctx, { business_id: businessId, agency_id: scope.agency_id ?? null, action: 'flag.set', entity: 'flag', entity_id: `${scope.type}:${scopeKey}:${key}`, before: before?.value ?? null, after: value });
  return { scope: scope.type, scope_key: scopeKey, key, value, previous: before?.value ?? null };
}

export function flagDefinitions() {
  return FLAG_DEFINITIONS;
}
