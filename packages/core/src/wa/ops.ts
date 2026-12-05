import { hasAgencyPerm, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, forbidden } from '../errors.ts';
import { normalizePhone } from '../util.ts';
import { onboardingChecklist, registerOnboardingSteps } from '../services/agency.ts';
import { audit } from '../services/audit.ts';
import { flags, setFlag } from '../services/flags.ts';
import { numberForBusiness } from './numbers.ts';
import { agentNeedsApproval } from './policy.ts';
import { TYPE_PACKS } from './packs.ts';
import { requestApproval, registerApprovalExecutor } from '../services/approvals.ts';

/* ───────────── Salon intake form (docs/SALON_ONBOARDING.md, sections A–I) ───────────── */

export interface IntakeField {
  section: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I'; key: string; label: string; required?: boolean | 'B';
  type: 'text' | 'textarea' | 'phone' | 'url' | 'yesno' | 'choice' | 'multi' | 'number' | 'rupees' | 'percent' | 'hours' | 'faqs' | 'auto';
  options?: string[]; help?: string;
  /** where an answer goes when applied: profile.<key>, flag:<key>, or special handlers */
  apply?: string;
}

export const INTAKE_FIELDS: IntakeField[] = [
  { section: 'A', key: 'brand_name', label: 'Brand name (as customers know it)', required: true, type: 'text', apply: 'profile.brand_name' },
  { section: 'A', key: 'legal_name', label: 'Legal / registered name', type: 'text', apply: 'profile.legal_name' },
  { section: 'A', key: 'salon_types', label: 'Salon type(s)', required: true, type: 'multi', options: Object.keys(TYPE_PACKS).filter((k) => k !== 'home_service'), apply: 'profile.salon_types' },
  { section: 'A', key: 'audience', label: 'Who it serves', required: true, type: 'choice', options: ['women', 'men', 'all'], apply: 'profile.audience' },
  { section: 'A', key: 'home_service', label: 'Home service offered? (areas and travel fee in notes)', type: 'yesno', apply: 'profile.home_service' },
  { section: 'A', key: 'address', label: 'Full address', required: true, type: 'textarea', apply: 'profile.address' },
  { section: 'A', key: 'maps_url', label: 'Google Maps link', required: true, type: 'url', apply: 'profile.maps_url' },
  { section: 'A', key: 'branches', label: 'Branches (address, phone, hours for each)', type: 'textarea', apply: 'profile.branches_note' },
  { section: 'A', key: 'phone', label: 'Salon phone number', required: true, type: 'phone', apply: 'profile.phone' },
  { section: 'A', key: 'owner_name', label: "Owner's name", required: true, type: 'text', apply: 'profile.owner_name' },
  { section: 'A', key: 'owner_phone', label: "Owner's WhatsApp number", required: true, type: 'phone', apply: 'profile.owner_phone' },
  { section: 'A', key: 'owner_email', label: "Owner's email", type: 'text', apply: 'profile.owner_email' },
  { section: 'A', key: 'hours', label: 'Opening hours for each day (weekly off, last appointment)', required: true, type: 'hours', apply: 'profile.hours' },
  { section: 'A', key: 'holidays', label: 'Holidays this year (YYYY-MM-DD, one per line)', type: 'textarea', apply: 'holidays' },
  { section: 'A', key: 'gstin', label: 'GSTIN (if registered)', type: 'text', apply: 'gstin' },
  { section: 'A', key: 'prices_include_gst', label: 'Do menu prices include GST?', type: 'yesno', apply: 'flag:gst.tax_inclusive' },
  { section: 'B', key: 'menu', label: 'Full menu with prices and durations (typed in from the rate card)', required: true, type: 'auto', help: 'Done when services exist in the menu' },
  { section: 'B', key: 'price_variants', label: 'Price variants and "starting from" services entered', required: true, type: 'yesno' },
  { section: 'B', key: 'addons', label: 'Add-ons', type: 'textarea' },
  { section: 'B', key: 'cards', label: 'Packages, memberships and prepaid cards they sell', type: 'textarea' },
  { section: 'B', key: 'revisit_intervals', label: 'Revisit interval per service (defaults exist per salon type)', type: 'textarea' },
  { section: 'B', key: 'prep_aftercare', label: 'Patch test, preparation and aftercare notes per service', type: 'textarea' },
  { section: 'B', key: 'retail', label: 'Retail products (name, price, GST rate)', type: 'textarea' },
  { section: 'C', key: 'staff', label: 'Each stylist with services, working days and shifts', required: true, type: 'auto', help: 'Done when stylists exist' },
  { section: 'C', key: 'staff_gender', label: 'Gender of each stylist', type: 'textarea' },
  { section: 'C', key: 'commission', label: 'Commission % per stylist', type: 'textarea' },
  { section: 'C', key: 'staff_logins', label: 'Staff logins (manager and receptionists)', required: true, type: 'auto', help: 'Done when team logins exist' },
  { section: 'C', key: 'stylist_mode', label: 'Stylist mode', required: true, type: 'choice', options: ['off', 'balanced', 'promote'], apply: 'flag:stylists.mode' },
  { section: 'C', key: 'customers_choose_stylist', label: 'Can customers choose their stylist?', type: 'choice', options: ['yes', 'returning', 'no'], apply: 'choose_stylist' },
  { section: 'D', key: 'offers', label: 'Current offers (name, discount, minimum bill, validity)', type: 'textarea' },
  { section: 'D', key: 'min_bill', label: 'Minimum bill for any offer (₹)', required: true, type: 'rupees', apply: 'flag:offers.min_order_paise' },
  { section: 'D', key: 'max_offer_percent', label: 'Most an offer can take off a bill (%)', type: 'percent', apply: 'flag:offers.max_percent_of_bill' },
  { section: 'D', key: 'loyalty_type', label: 'Loyalty type (points: earn %, point value, minimum; or stamps: every N visits → reward)', required: true, type: 'textarea' },
  { section: 'D', key: 'referral_reward', label: 'Referral reward to both (₹)', type: 'rupees', apply: 'flag:referral.reward_paise' },
  { section: 'D', key: 'referral_min_bill', label: 'Minimum bill to use referral credit (₹)', type: 'rupees', apply: 'flag:referral.min_bill_paise' },
  { section: 'D', key: 'cancellation_policy', label: 'Cancellation, late-arrival and no-show policy', type: 'textarea', apply: 'profile.cancellation_policy' },
  { section: 'D', key: 'advance_rules', label: 'Advance / deposit rules', type: 'textarea', apply: 'profile.advance_rules' },
  { section: 'D', key: 'refund_policy', label: 'Refund policy', type: 'textarea', apply: 'profile.refund_policy' },
  { section: 'D', key: 'reception_discount', label: 'Biggest discount reception can give without the owner (%)', type: 'percent', apply: 'flag:discounts.max_percent_without_approval' },
  { section: 'D', key: 'payment_modes', label: 'Payment modes accepted', required: true, type: 'multi', options: ['cash', 'upi', 'card', 'other'], apply: 'profile.payment_modes' },
  { section: 'D', key: 'upi_id', label: 'UPI ID', required: true, type: 'text', apply: 'profile.upi_id' },
  { section: 'E', key: 'customer_list', label: 'Customer list imported (Excel / CSV)', type: 'yesno' },
  { section: 'E', key: 'balances', label: 'Open balances checked against the salon\'s records', type: 'yesno' },
  { section: 'E', key: 'consent_basis', label: 'How existing customers agreed to WhatsApp messages (or "send a would-you-like-updates message first")', required: true, type: 'textarea', apply: 'profile.consent_basis' },
  { section: 'F', key: 'whatsapp_mode', label: 'WhatsApp mode', required: true, type: 'choice', options: ['A', 'B'], apply: 'mode' },
  { section: 'F', key: 'business_app', label: 'Number is on the WhatsApp Business app', required: 'B', type: 'yesno' },
  { section: 'F', key: 'phone_available', label: 'Phone with that number available for 10 minutes during setup (appointment)', required: 'B', type: 'text' },
  { section: 'F', key: 'meta_access', label: 'Meta Business account access for VectorScale', required: 'B', type: 'yesno' },
  { section: 'F', key: 'verification_doc', label: 'Business verification document', type: 'text' },
  { section: 'F', key: 'wa_profile', label: 'WhatsApp profile (display name, logo, description, address, website, category, email)', type: 'textarea' },
  { section: 'F', key: 'personal_chats', label: 'Is this number also used for personal chats? Contacts to keep private', required: 'B', type: 'textarea' },
  { section: 'F', key: 'inbox_staff', label: 'Who replies to chats, and when', required: true, type: 'textarea' },
  { section: 'F', key: 'ai_receptionist', label: 'AI receptionist', required: true, type: 'yesno', apply: 'flag:whatsapp.ai' },
  { section: 'F', key: 'booking_mode', label: 'Booking mode', required: true, type: 'choice', options: ['auto', 'propose', 'off'], apply: 'flag:whatsapp.ai_booking_mode' },
  { section: 'F', key: 'languages', label: 'Languages', required: true, type: 'multi', options: ['en', 'hi', 'hinglish', 'regional'], apply: 'flag:whatsapp.languages' },
  { section: 'F', key: 'tone', label: 'Tone', required: true, type: 'choice', options: ['warm', 'premium', 'youthful'], apply: 'flag:whatsapp.tone' },
  { section: 'F', key: 'faqs', label: 'Common questions and answers', type: 'faqs', apply: 'faqs' },
  { section: 'F', key: 'marketing_budget', label: 'Monthly WhatsApp marketing budget (₹, Mode B) or plan allowance', type: 'rupees', apply: 'flag:whatsapp.budget_monthly_paise' },
  { section: 'F', key: 'features_off', label: 'Features to switch off', type: 'multi', options: ['booking.reminders', 'retention.birthday_wishes', 'journeys.win_back', 'whatsapp.campaigns', 'whatsapp.referral', 'whatsapp.waitlist', 'whatsapp.after_hours_reply', 'whatsapp.catalogue', 'whatsapp.ai'], apply: 'features_off' },
  { section: 'G', key: 'google_review_url', label: 'Google Business Profile review link', required: true, type: 'url', apply: 'profile.google_review_url' },
  { section: 'G', key: 'google_rating', label: 'Current Google rating and number of reviews', type: 'text' },
  { section: 'G', key: 'review_routing', label: 'Review routing', required: true, type: 'choice', options: ['soft', 'strict'], apply: 'flag:reviews.routing' },
  { section: 'G', key: 'instagram_url', label: 'Instagram link', type: 'url', apply: 'profile.instagram_url' },
  { section: 'G', key: 'logo', label: 'Logo (SVG, or PNG ≥ 1000 px)', type: 'text' },
  { section: 'G', key: 'colours', label: 'Brand colours', type: 'text' },
  { section: 'G', key: 'domain', label: 'Custom website domain', type: 'text' },
  { section: 'G', key: 'seasons', label: 'Important festivals and seasons; typical customer', type: 'textarea', apply: 'profile.seasons_note' },
  { section: 'H', key: 'contract', label: 'VectorScale plan and contract signed', required: true, type: 'yesno' },
  { section: 'H', key: 'dpdp', label: 'Data processing terms (DPDP) signed', required: true, type: 'yesno' },
  { section: 'H', key: 'consent_wording', label: 'Consent wording shown to customers (approved)', required: true, type: 'textarea', apply: 'profile.consent_wording' },
  { section: 'H', key: 'approvers', label: 'Who approves what', type: 'textarea' },
  { section: 'H', key: 'alert_preferences', label: 'Alert preferences', type: 'textarea' },
  { section: 'I', key: 'placements', label: 'NFC / QR placements and quantities', type: 'textarea' },
  { section: 'I', key: 'counter_device', label: 'Counter device and internet at the counter', required: true, type: 'text' },
  { section: 'I', key: 'printer', label: 'Printer model (optional)', type: 'text' },
];

export async function getIntake(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'business.read');
  const row = await one(ctx, 'SELECT * FROM wa.intake WHERE business_id = $1', [bid]);
  return { fields: INTAKE_FIELDS, answers: row?.answers ?? {}, applied_at: row?.applied_at ?? null, applied: row?.applied ?? [], missing: await intakeGaps(ctx, bid, row?.answers ?? {}) };
}

/** Save answers (merged). With apply: also write them into core (profile, switches, FAQ) as the salon's settings. */
export async function saveIntake(ctx: Ctx, bid: string, answers: Record<string, unknown>, opts: { apply?: boolean } = {}) {
  requirePerm(ctx, bid, 'business.settings');
  const known = new Set(INTAKE_FIELDS.map((f) => f.key));
  const unknown = Object.keys(answers).filter((k) => !known.has(k));
  if (unknown.length) throw badRequest(`Unknown intake fields: ${unknown.join(', ')}`);
  for (const f of INTAKE_FIELDS) {
    const v = answers[f.key];
    if (v == null || v === '') continue;
    if (f.type === 'phone' && !normalizePhone(String(v))) throw badRequest(`${f.label}: enter a valid mobile number`);
    if ((f.type === 'choice') && !f.options!.includes(String(v))) throw badRequest(`${f.label}: choose one of ${f.options!.join(', ')}`);
    if (f.type === 'multi' && (!Array.isArray(v) || v.some((x) => !f.options!.includes(String(x))))) throw badRequest(`${f.label}: choose from ${f.options!.join(', ')}`);
  }
  await q(ctx, `INSERT INTO wa.intake (business_id, answers, updated_at) VALUES ($1,$2,$3) ON CONFLICT (business_id) DO UPDATE SET answers = wa.intake.answers || EXCLUDED.answers, updated_at = EXCLUDED.updated_at`, [bid, JSON.stringify(answers), ctx.now]);
  await audit(ctx, { business_id: bid, action: 'wa.intake.save', entity: 'intake', entity_id: bid, after: { fields: Object.keys(answers) } });
  if (opts.apply) return applyIntake(ctx, bid);
  return getIntake(ctx, bid);
}

async function doApply(ctx: Ctx, bid: string) {
  const row = await one(ctx, 'SELECT answers FROM wa.intake WHERE business_id = $1', [bid]);
  const a = row?.answers ?? {};
  const applied: string[] = [];
  const profile: Record<string, unknown> = {};
  const scope = { type: 'business' as const, key: bid };
  for (const f of INTAKE_FIELDS) {
    const v = a[f.key];
    if (v == null || v === '' || !f.apply) continue;
    if (f.apply.startsWith('profile.')) profile[f.apply.slice(8)] = f.type === 'phone' ? normalizePhone(String(v)) : f.type === 'yesno' ? v === true || v === 'yes' : v;
    else if (f.apply.startsWith('flag:')) {
      const key = f.apply.slice(5);
      const value = f.type === 'rupees' ? Math.round(Number(v) * 100) : f.type === 'percent' || f.type === 'number' ? Number(v) : f.type === 'yesno' ? v === true || v === 'yes' : v;
      await setFlag(ctx, scope, key, value);
    } else if (f.apply === 'holidays') profile.holidays = String(v).split(/\s+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
    else if (f.apply === 'gstin') { profile.gstin = v; await setFlag(ctx, scope, 'gst.enabled', true); }
    else if (f.apply === 'choose_stylist') await setFlag(ctx, scope, 'stylists.respect_customer_preference', v !== 'no');
    else if (f.apply === 'features_off') { for (const k of v as string[]) await setFlag(ctx, scope, k === 'booking.reminders' ? 'booking.reminder_hours' : k, k === 'booking.reminders' ? 0 : false).catch(() => null); }
    else if (f.apply === 'faqs') {
      for (const x of (v as { q: string; a: string; keywords?: string[] }[])) {
        const kw = x.keywords?.length ? x.keywords : x.q.toLowerCase().split(/\W+/).filter((w) => w.length > 3).slice(0, 4);
        if (!(await one(ctx, 'SELECT 1 FROM wa.faq WHERE business_id = $1 AND question = $2', [bid, x.q]))) await q(ctx, 'INSERT INTO wa.faq (business_id, question, keywords, answer, created_at) VALUES ($1,$2,$3,$4,$5)', [bid, x.q, kw, x.a, ctx.now]);
      }
    } else if (f.apply === 'mode') {
      await setFlag(ctx, scope, 'messaging.whatsapp_mode', v === 'B' ? 'own' : 'shared');
    }
    applied.push(f.key);
  }
  if (Object.keys(profile).length) {
    await q(ctx, `UPDATE businesses SET profile = profile || $2 WHERE id = $1`, [bid, JSON.stringify(profile)]);
  }
  await q(ctx, `UPDATE wa.intake SET applied_at = $2, applied = $3 WHERE business_id = $1`, [bid, ctx.now, JSON.stringify(applied)]);
  await audit(ctx, { business_id: bid, action: 'wa.intake.apply', entity: 'intake', entity_id: bid, after: { applied } });
  return { applied };
}

/** Apply answers to core. Switching WhatsApp mode is an approval when an AI agent asks (policy `mode.switch`). */
export async function applyIntake(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'business.settings');
  const row = await one(ctx, 'SELECT answers FROM wa.intake WHERE business_id = $1', [bid]);
  const f = await flags(ctx, bid);
  const wantsMode = row?.answers?.whatsapp_mode;
  const modeChange = wantsMode && (wantsMode === 'B' ? 'own' : 'shared') !== f['messaging.whatsapp_mode'];
  const agencyId = (await one(ctx, 'SELECT agency_id FROM businesses WHERE id = $1', [bid]))!.agency_id;
  if (modeChange && await agentNeedsApproval(ctx, agencyId, 'mode.switch')) {
    const ap = await requestApproval(ctx, { business_id: bid, type: 'wa.intake.apply', approver_level: 'agency', summary: `Apply the intake form, including a WhatsApp mode switch to Mode ${wantsMode}`, payload: { business_id: bid } });
    return { approval_required: true, approval_id: ap.id };
  }
  return doApply(ctx, bid);
}
registerApprovalExecutor('wa.intake.apply', (ctx, p: any) => doApply(ctx, p.business_id));

/** ★ items still missing (answers, plus what the system can check itself). */
export async function intakeGaps(ctx: Ctx, bid: string, answers?: Record<string, unknown>) {
  const a = answers ?? (await one(ctx, 'SELECT answers FROM wa.intake WHERE business_id = $1', [bid]))?.answers ?? {};
  const counts = await one(ctx, `SELECT (SELECT count(*)::int FROM catalogue_items WHERE business_id = $1 AND active) AS items, (SELECT count(*)::int FROM staff WHERE business_id = $1 AND active) AS staff,
    (SELECT count(*)::int FROM business_members WHERE business_id = $1 AND active) AS members`, [bid]);
  const p = (await one(ctx, 'SELECT profile FROM businesses WHERE id = $1', [bid]))?.profile ?? {};
  const modeB = (a.whatsapp_mode ?? ((await flags(ctx, bid))['messaging.whatsapp_mode'] === 'own' ? 'B' : 'A')) === 'B';
  const missing = [];
  for (const f of INTAKE_FIELDS) {
    if (!f.required || (f.required === 'B' && !modeB)) continue;
    let ok = a[f.key] != null && a[f.key] !== '' && !(Array.isArray(a[f.key]) && !(a[f.key] as unknown[]).length) && a[f.key] !== false;
    if (f.key === 'menu') ok = counts.items > 0;
    if (f.key === 'staff') ok = counts.staff > 0;
    if (f.key === 'staff_logins') ok = counts.members > 1;
    if (!ok && f.apply?.startsWith('profile.') && p[f.apply.slice(8)]) ok = true;
    if (!ok) missing.push({ section: f.section, key: f.key, label: f.label });
  }
  return missing;
}

/** WhatsApp items in core's onboarding checklist (spec §28). */
registerOnboardingSteps(async (ctx, bid) => {
  const n = await numberForBusiness(ctx, bid);
  const approved = n ? (await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM wa.template_submissions WHERE number_id = $1 AND status = 'APPROVED'`, [n.id]))!.n : 0;
  const c = await one(ctx, `SELECT (SELECT count(*)::int FROM wa.messages WHERE business_id = $1 AND status IN ('sent','delivered','read')) AS sent,
      (SELECT count(*)::int FROM bookings WHERE business_id = $1 AND source IN ('whatsapp','ai')) AS bot_bookings,
      (SELECT count(*)::int FROM wa.faq WHERE business_id = $1) AS faqs,
      (SELECT count(*)::int FROM feedback WHERE business_id = $1 AND rating <= 2) AS low_ratings,
      (SELECT count(*)::int FROM message_requests WHERE business_id = $1 AND recipient = 'agency') AS agency_alerts`, [bid]);
  const p = (await one(ctx, 'SELECT profile FROM businesses WHERE id = $1', [bid]))?.profile ?? {};
  const gaps = await intakeGaps(ctx, bid);
  return [
    { key: 'whatsapp_connected', label: 'WhatsApp connected (shared or own number)', done: !!n },
    { key: 'wa_templates_approved', label: 'WhatsApp templates approved on the number', done: approved >= 10 },
    { key: 'wa_salon_types', label: 'Salon type(s) set (bot menu, questions and safety rules)', done: Array.isArray(p.salon_types) && p.salon_types.length > 0 },
    { key: 'wa_faq', label: 'Common questions added for the bot', done: c.faqs > 0 },
    { key: 'wa_test_send', label: 'Test message delivered', done: c.sent > 0 },
    { key: 'wa_test_bot_booking', label: 'Test booking made through the bot (Mode B)', done: c.bot_bookings > 0 },
    { key: 'wa_test_low_rating', label: 'Test 2★ rating reached the owner and the VectorScale alert number', done: c.low_ratings > 0 && c.agency_alerts > 0 },
    { key: 'intake_complete', label: 'All ★ intake items filled in', done: gaps.length === 0, required: true },
  ];
});

/** onboarding_gaps: what is missing for each client before go-live. */
export async function onboardingGaps(ctx: Ctx, agencyId: string) {
  if (!hasAgencyPerm(ctx, agencyId, 'agency.read') && !ctx.actor.platform) throw forbidden();
  const bizs = await q(ctx, `SELECT id, name FROM businesses WHERE agency_id = $1 AND status = 'active' ORDER BY name`, [agencyId]);
  const out = [];
  for (const b of bizs) {
    const cl = await onboardingChecklist(ctx, b.id, { skipPerm: true });
    out.push({ business_id: b.id, name: b.name, percent: cl.percent, steps_pending: cl.steps.filter((s) => !s.done).map((s) => s.key), intake_missing: await intakeGaps(ctx, b.id) });
  }
  return out.sort((x, y) => x.percent - y.percent);
}

/* ───────────── Operations queue (spec §20.1) ───────────── */

export interface OpsItem { priority: 1 | 2 | 3; kind: string; business_id: string | null; business: string | null; summary: string; tools: string[]; ref?: string | null }

/** One prioritised to-do list across all clients, each item with the tools that fix it. */
export async function opsQueue(ctx: Ctx, agencyId: string) {
  if (!hasAgencyPerm(ctx, agencyId, 'agency.read') && !ctx.actor.platform) throw forbidden();
  const items: OpsItem[] = [];
  const add = (x: OpsItem) => items.push(x);
  const bizs = await q(ctx, `SELECT id, name FROM businesses WHERE agency_id = $1 AND status = 'active'`, [agencyId]);
  const ids = bizs.map((b) => b.id as string);
  const name = new Map(bizs.map((b) => [b.id as string, b.name as string]));
  const d1 = new Date(ctx.now.getTime() - 86400000), d2 = new Date(ctx.now.getTime() - 2 * 86400000), d3 = new Date(ctx.now.getTime() - 3 * 86400000);
  for (const r of await q(ctx, `SELECT business_id, count(*)::int AS n, count(*) FILTER (WHERE priority = 1)::int AS urgent FROM wa.call_tasks
      WHERE status = 'open' AND due_at < $2 AND business_id = ANY($1) GROUP BY 1`, [ids, new Date(ctx.now.getTime() - 3600_000)]))
    add({ priority: r.urgent ? 1 : 2, kind: 'calls_overdue', business_id: r.business_id, business: name.get(r.business_id) ?? null, summary: `${r.n} people waiting for a call for over an hour${r.urgent ? ` (${r.urgent} urgent)` : ''}: remind reception`, tools: ['wa_list_calls', 'wa_call_outcome'] });
  for (const r of await q(ctx, `SELECT n.id, n.business_id, n.display_phone, n.provider, count(*)::int AS n, max(m.error) AS error FROM wa.messages m JOIN wa.numbers n ON n.id = m.number_id
      WHERE m.error_code = 'auth' AND m.status IN ('queued','dead') AND m.created_at > $2 AND (n.business_id = ANY($1) OR n.business_id IS NULL) GROUP BY 1,2,3,4`, [ids, d3]))
    add({ priority: 1, kind: 'provider_account', business_id: r.business_id, business: r.business_id ? name.get(r.business_id) ?? null : 'Shared number', summary: `${r.n} messages on ${r.display_phone} held back: the ${r.provider} account or key does not work (${String(r.error ?? '').slice(0, 80)}). Check the key, the plan and that the number is connected, then retry`, tools: ['wa_number_health', 'wa_list_queue', 'wa_retry_message'], ref: r.id });
  for (const r of await q(ctx, `SELECT c.number_id, n.business_id, n.display_phone, n.provider, count(DISTINCT c.id)::int AS n, array_agg(DISTINCT f) FILTER (WHERE f IS NOT NULL) AS fields
      FROM wa.webhook_captures c JOIN wa.numbers n ON n.id = c.number_id LEFT JOIN LATERAL unnest(c.unknown_fields) f ON true
      WHERE c.reason <> 'capture' AND c.received_at > $2 AND (n.business_id = ANY($1) OR n.business_id IS NULL) GROUP BY 1,2,3,4`, [ids, d3]))
    add({ priority: 2, kind: 'webhook_unrecognised', business_id: r.business_id, business: r.business_id ? name.get(r.business_id) ?? null : 'Shared number', summary: `${r.n} ${r.provider} webhook bodies on ${r.display_phone} not fully understood${r.fields?.length ? ` (new fields: ${r.fields.join(', ')})` : ''}: add the shape to the adapter`, tools: ['wa_list_webhook_captures'], ref: r.number_id });
  for (const r of await q(ctx, `SELECT DISTINCT n.business_id, t.name, s.status, s.rejected_reason FROM wa.template_submissions s JOIN wa.templates t ON t.id = s.template_id JOIN wa.numbers n ON n.id = s.number_id
      WHERE s.status IN ('REJECTED','PAUSED','DISABLED') AND (n.business_id = ANY($1) OR n.business_id IS NULL) AND n.status = 'connected' LIMIT 50`, [ids]))
    add({ priority: 1, kind: 'template_problem', business_id: r.business_id, business: r.business_id ? name.get(r.business_id) ?? null : 'Shared number', summary: `Template ${r.name} is ${r.status}${r.rejected_reason ? ` (${r.rejected_reason})` : ''}`, tools: ['wa_lint_template', 'wa_save_template_version', 'wa_submit_templates'] });
  for (const r of await q(ctx, `SELECT id, business_id, quality, display_phone FROM wa.numbers WHERE quality IN ('YELLOW','RED') AND status = 'connected' AND (business_id = ANY($1) OR business_id IS NULL)`, [ids]))
    add({ priority: r.quality === 'RED' ? 1 : 2, kind: 'number_quality', business_id: r.business_id, business: r.business_id ? name.get(r.business_id) ?? null : 'Shared number', summary: `Number ${r.display_phone} quality ${r.quality}: marketing ${r.quality === 'RED' ? 'stopped' : 'halved'}`, tools: ['wa_number_health', 'wa_agency_overview'], ref: r.id });
  for (const r of await q(ctx, `SELECT business_id, count(*)::int AS n FROM wa.messages WHERE business_id = ANY($1) AND status = 'dead' AND created_at > $2 GROUP BY 1`, [ids, d3]))
    add({ priority: 2, kind: 'failed_sends', business_id: r.business_id, business: name.get(r.business_id) ?? null, summary: `${r.n} messages could not be sent (dead letters)`, tools: ['wa_list_queue', 'wa_retry_message', 'wa_engine_health'] });
  for (const r of await q(ctx, `SELECT business_id, count(*)::int AS n FROM wa.conversations WHERE business_id = ANY($1) AND awaiting_reply_since < $2 AND NOT private AND ('handover' = ANY(labels) OR bot_paused_until > $3) GROUP BY 1`, [ids, new Date(ctx.now.getTime() - 30 * 60_000), ctx.now]))
    add({ priority: 1, kind: 'unanswered_chats', business_id: r.business_id, business: name.get(r.business_id) ?? null, summary: `${r.n} chats waiting for a person for over 30 minutes`, tools: ['wa_list_conversations', 'wa_get_thread', 'wa_reply'] });
  for (const r of await q(ctx, `SELECT business_id, count(*)::int AS n, count(*) FILTER (WHERE high_value)::int AS hot FROM leads WHERE business_id = ANY($1) AND status = 'new' AND last_activity_at < $2 GROUP BY 1`, [ids, new Date(ctx.now.getTime() - 4 * 3600_000)]))
    add({ priority: r.hot ? 1 : 2, kind: 'leads_untouched', business_id: r.business_id, business: name.get(r.business_id) ?? null, summary: `${r.n} leads untouched for 4+ hours${r.hot ? ` (${r.hot} high value)` : ''}`, tools: ['wa_lead_pipeline', 'update_lead', 'wa_lead_sequence'] });
  for (const r of await q(ctx, `SELECT business_id, count(*)::int AS n FROM approvals WHERE agency_id = $1 AND status = 'pending' GROUP BY 1`, [agencyId]))
    add({ priority: 2, kind: 'approvals_waiting', business_id: r.business_id, business: r.business_id ? name.get(r.business_id) ?? null : null, summary: `${r.n} approvals waiting for a human`, tools: ['list_approvals'] });
  for (const r of await q(ctx, `SELECT b.id FROM businesses b WHERE b.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.business_id = b.id AND o.created_at > $2) AND EXISTS (SELECT 1 FROM orders o WHERE o.business_id = b.id)`, [ids, d2]))
    add({ priority: 2, kind: 'no_bills', business_id: r.id, business: name.get(r.id) ?? null, summary: 'No bills in 2 days', tools: ['agency_health', 'dashboard_today'] });
  for (const r of await q(ctx, `SELECT business_id, count(*)::int AS n FROM complaints WHERE business_id = ANY($1) AND status <> 'resolved' AND opened_at < $2 GROUP BY 1`, [ids, d1]))
    add({ priority: 1, kind: 'complaint_unresolved', business_id: r.business_id, business: name.get(r.business_id) ?? null, summary: `${r.n} complaints unresolved after 24 hours: call the salon`, tools: ['list_complaints', 'update_complaint'] });
  for (const r of await q(ctx, `SELECT business_id, count(*)::int AS n FROM wa.ai_reviews WHERE business_id = ANY($1) AND status = 'open' GROUP BY 1`, [ids]))
    add({ priority: 3, kind: 'ai_review', business_id: r.business_id, business: name.get(r.business_id) ?? null, summary: `${r.n} AI hand-overs to review (fix with an FAQ or flow change)`, tools: ['wa_list_ai_reviews', 'wa_save_faq', 'wa_update_flow_draft', 'wa_close_ai_review'] });
  for (const r of await q(ctx, `SELECT business_id, count(*)::int AS n FROM wa.suggestions WHERE business_id = ANY($1) AND status = 'open' GROUP BY 1`, [ids]))
    add({ priority: 3, kind: 'growth_suggestions', business_id: r.business_id, business: name.get(r.business_id) ?? null, summary: `${r.n} growth suggestions waiting for the owner`, tools: ['wa_list_suggestions', 'list_approvals'] });
  for (const b of bizs) {
    const f = await flags(ctx, b.id);
    const cap = Number(f['whatsapp.budget_monthly_paise'] ?? 0);
    if (cap) {
      const spent = (await one<{ p: number }>(ctx, `SELECT coalesce(sum(cost_paise), 0)::int AS p FROM wa.messages WHERE business_id = $1 AND category = 'marketing' AND sent_at >= date_trunc('month', $2::timestamptz)`, [b.id, ctx.now]))!.p;
      if (spent >= cap * 0.8) add({ priority: 2, kind: 'budget', business_id: b.id, business: b.name, summary: `Marketing budget ${Math.round((spent / cap) * 100)}% used`, tools: ['wa_metrics', 'set_flag'] });
    }
    const optOut = await one(ctx, `SELECT count(*)::int AS n FROM consent_events WHERE business_id = $1 AND status = 'opted_out' AND created_at > $2`, [b.id, d3]);
    if ((optOut?.n ?? 0) >= 10) add({ priority: 2, kind: 'opt_out_spike', business_id: b.id, business: b.name, summary: `${optOut.n} opt-outs in 3 days`, tools: ['wa_metrics', 'list_campaigns'] });
    const gaps = await intakeGaps(ctx, b.id);
    const cl = await onboardingChecklist(ctx, b.id, { skipPerm: true });
    if (cl.percent < 100) add({ priority: 3, kind: 'onboarding', business_id: b.id, business: b.name, summary: `Onboarding ${cl.percent}%: ${cl.steps.filter((s) => !s.done).slice(0, 4).map((s) => s.key).join(', ')}${gaps.length ? `; ${gaps.length} intake items missing` : ''}`, tools: ['get_onboarding', 'wa_get_intake', 'wa_save_intake'] });
  }
  return items.sort((a, b) => a.priority - b.priority);
}
