import { z } from 'zod';
import * as core from '@vs/core';
import { route, zAny, zDate, zId, zMonth, zPaise, zPhone } from './registry.ts';

const B = '/businesses/:bid';
const A = '/agencies/:aid';
const opt = <T extends z.ZodType>(t: T) => t.optional().nullable();

// ───────── Me / auth-adjacent ─────────
route({ method: 'GET', path: '/me', tag: 'auth', summary: 'Who am I: businesses and agencies I can access, with permissions', mcp: 'whoami', noTx: true, handler: ({ actor }) => core.me(actor) });
route({ method: 'GET', path: `${B}/pin-members`, tag: 'auth', summary: 'Team members who can switch in with a PIN at the counter', handler: ({ ctx, bid }) => core.pinMembers(ctx, bid) });

// ───────── Businesses ─────────
route({ method: 'GET', path: '/businesses', tag: 'businesses', summary: 'List businesses', mcp: 'list_businesses',
  query: z.object({ agency_id: zId.optional(), vertical: z.string().optional(), plan: z.string().optional(), tag: z.string().optional(), search: z.string().optional() }),
  handler: ({ ctx, query }) => core.listBusinesses(ctx, query) });
route({ method: 'POST', path: '/businesses', tag: 'businesses', summary: 'Create a client business (agency)', mcp: 'create_business',
  body: z.object({ agency_id: zId, name: z.string().min(2), vertical: z.string().default('salon'), slug: z.string().optional(), plan: z.enum(['basic', 'premium']).optional(), tags: z.array(z.string()).optional(), profile: zAny.optional(), template_key: z.string().optional() }),
  handler: ({ ctx, body }) => core.createBusiness(ctx, body as any) });
route({ method: 'GET', path: B, tag: 'businesses', summary: 'Business profile, plan and labels', mcp: 'get_business', handler: ({ ctx, bid }) => core.getBusiness(ctx, bid) });
route({ method: 'PATCH', path: B, tag: 'businesses', summary: 'Update business profile (owner) or plan/status/tags (agency)', mcp: 'update_business',
  body: z.object({ name: z.string().optional(), profile: zAny.optional(), tags: z.array(z.string()).optional(), plan: z.enum(['basic', 'premium']).optional(), status: z.enum(['active', 'paused']).optional(), settings: zAny.optional() }),
  handler: ({ ctx, bid, body }) => core.updateBusiness(ctx, bid, body) });
route({ method: 'GET', path: `${B}/flags`, tag: 'settings', summary: 'Resolved feature flags with where each value comes from', mcp: 'get_flags', handler: ({ ctx, bid }) => core.resolveFlags(ctx, bid) });
route({ method: 'GET', path: '/flag-definitions', tag: 'settings', summary: 'All feature flags with descriptions', mcp: 'list_flag_definitions', handler: async () => core.flagDefinitions() });
route({ method: 'PUT', path: '/flags/:key', tag: 'settings', summary: 'Set a feature flag at a scope (platform, vertical, plan, group, business, location); value null resets', mcp: 'set_flag',
  body: z.object({ scope: z.object({ type: z.enum(['platform', 'vertical', 'plan', 'group', 'business', 'location']), key: z.string(), agency_id: zId.optional(), business_id: zId.optional() }), value: z.any() }),
  handler: ({ ctx, params, body }) => core.setFlag(ctx, body.scope, params.key, body.value ?? null) });
route({ method: 'GET', path: `${B}/onboarding`, tag: 'businesses', summary: 'Onboarding checklist', mcp: 'get_onboarding', handler: ({ ctx, bid }) => core.onboardingChecklist(ctx, bid) });
route({ method: 'POST', path: `${B}/onboarding/:step`, tag: 'businesses', summary: 'Mark a manual onboarding step done/undone', body: z.object({ done: z.boolean() }), handler: ({ ctx, bid, params, body }) => core.setOnboardingStep(ctx, bid, params.step, body.done) });

// ───────── Team ─────────
route({ method: 'GET', path: `${B}/members`, tag: 'team', summary: 'Team members and roles', handler: ({ ctx, bid }) => core.listMembers(ctx, bid) });
route({ method: 'POST', path: `${B}/members`, tag: 'team', summary: 'Add a team member (owner, manager, receptionist, staff) with optional PIN',
  body: z.object({ email: z.string().email().optional().nullable(), name: z.string().min(1), password: z.string().min(6).optional().nullable(), role: z.enum(['owner', 'manager', 'receptionist', 'staff']), pin: z.string().regex(/^\d{4,6}$/).optional().nullable(), staff_id: zId.optional().nullable() }),
  handler: ({ ctx, bid, body }) => core.addBusinessMember(ctx, bid, body as any) });
route({ method: 'PATCH', path: `${B}/members/:mid`, tag: 'team', summary: 'Activate or deactivate a member', body: z.object({ active: z.boolean() }), handler: ({ ctx, bid, params, body }) => core.setMemberActive(ctx, bid, params.mid, body.active) });

// ───────── Catalogue ─────────
const zVariant = z.object({ id: zId.optional(), dimension: z.string().optional(), name: z.string(), price_paise: zPaise, duration_min: z.number().int().optional().nullable(), active: z.boolean().optional(), sort: z.number().optional() });
const zItem = z.object({
  id: zId.optional(), category_id: zId.optional().nullable(), name: z.string().min(1), description: z.string().optional().nullable(), kind: z.enum(['service', 'product']).optional(),
  price_type: z.enum(['fixed', 'from', 'variable']).optional(), price_paise: zPaise, min_price_paise: zPaise.optional().nullable(), max_price_paise: zPaise.optional().nullable(),
  duration_min: z.number().int().optional().nullable(), revisit_min_days: z.number().int().optional().nullable(), revisit_max_days: z.number().int().optional().nullable(),
  gst_rate_bps: z.number().int().optional(), hsn_sac: z.string().optional().nullable(), taxonomy_key: z.string().optional().nullable(), tags: z.array(z.string()).optional(), active: z.boolean().optional(), sort: z.number().optional(),
  variants: z.array(zVariant).optional(), addons: z.array(z.object({ id: zId.optional(), name: z.string(), price_paise: zPaise, active: z.boolean().optional() })).optional(),
});
route({ method: 'GET', path: `${B}/menu`, tag: 'catalogue', summary: 'Services and products by category with variants and add-ons', mcp: 'get_menu', query: z.object({ include_inactive: z.coerce.boolean().optional() }), handler: ({ ctx, bid, query }) => core.getMenu(ctx, bid, { includeInactive: query.include_inactive }) });
route({ method: 'GET', path: `${B}/items/frequent`, tag: 'catalogue', summary: 'Most used services (counter quick picks)', handler: ({ ctx, bid }) => core.frequentItems(ctx, bid) });
route({ method: 'GET', path: `${B}/items/search`, tag: 'catalogue', summary: 'Search services by name', query: z.object({ q: z.string() }), handler: ({ ctx, bid, query }) => core.searchItems(ctx, bid, query.q) });
route({ method: 'GET', path: `${B}/items/:id`, tag: 'catalogue', summary: 'One service with variants and add-ons', handler: ({ ctx, bid, params }) => core.getItem(ctx, bid, params.id) });
route({ method: 'POST', path: `${B}/items`, tag: 'catalogue', summary: 'Create or update a service/product (with variants, add-ons, member prices via cards)', mcp: 'upsert_item', body: zItem, handler: ({ ctx, bid, body }) => core.upsertItem(ctx, bid, body as any) });
route({ method: 'POST', path: `${B}/categories`, tag: 'catalogue', summary: 'Create or update a category', mcp: 'upsert_category',
  body: z.object({ id: zId.optional(), name: z.string().min(1), kind: z.enum(['service', 'product']).optional(), taxonomy_key: z.string().optional().nullable(), sort: z.number().optional() }), handler: ({ ctx, bid, body }) => core.upsertCategory(ctx, bid, body) });
route({ method: 'POST', path: `${B}/catalogue/bulk-price`, tag: 'catalogue', summary: 'Raise/lower prices by % or set prices (agents: needs owner approval)', mcp: 'bulk_price_update',
  body: z.object({ percent: z.number().optional(), category_id: zId.optional().nullable(), prices: z.array(z.object({ item_id: zId, variant_id: zId.optional(), price_paise: zPaise })).optional() }), handler: ({ ctx, bid, body }) => core.bulkPriceUpdate(ctx, bid, body) });
route({ method: 'GET', path: `${B}/staff`, tag: 'catalogue', summary: 'Stylists / staff', mcp: 'list_staff', query: z.object({ include_inactive: z.coerce.boolean().optional() }), handler: ({ ctx, bid, query }) => core.listStaff(ctx, bid, query.include_inactive) });
route({ method: 'POST', path: `${B}/staff`, tag: 'catalogue', summary: 'Create or update a staff member and commission', mcp: 'upsert_staff',
  body: z.object({ id: zId.optional(), name: z.string().min(1), role_label: z.string().optional().nullable(), level: z.string().optional().nullable(), phone: z.string().optional().nullable(), commission_bps: z.number().int().min(0).max(10000).optional(), commission_overrides: z.record(z.string(), z.number()).optional(), active: z.boolean().optional(), sort: z.number().optional() }),
  handler: ({ ctx, bid, body }) => core.upsertStaff(ctx, bid, body) });
route({ method: 'GET', path: `${B}/offers`, tag: 'catalogue', summary: 'Offer codes', mcp: 'list_offers', handler: ({ ctx, bid }) => core.listOffers(ctx, bid) });
route({ method: 'POST', path: `${B}/offers`, tag: 'catalogue', summary: 'Create or update an offer code', mcp: 'upsert_offer', body: zAny, handler: ({ ctx, bid, body }) => core.upsertOffer(ctx, bid, body as any) });
route({ method: 'GET', path: `${B}/products`, tag: 'catalogue', summary: 'Prepaid cards, packages and memberships for sale', mcp: 'list_card_products', handler: ({ ctx, bid }) => core.listStoredValueProducts(ctx, bid) });
route({ method: 'POST', path: `${B}/products`, tag: 'catalogue', summary: 'Create or update a prepaid card / package / membership', mcp: 'upsert_card_product', body: zAny, handler: ({ ctx, bid, body }) => core.upsertStoredValueProduct(ctx, bid, body as any) });

// ───────── Customers ─────────
const zCustomer = z.object({ name: z.string().min(1), phone: z.string().optional().nullable(), gender: z.string().optional().nullable(), birthday: zDate.optional().nullable(), anniversary: zDate.optional().nullable(), notes: z.string().optional().nullable(), tags: z.array(z.string()).optional(), source: z.string().optional(), consent: z.enum(['opted_in', 'opted_out', 'unknown']).optional(), preferred_staff_id: zId.optional().nullable(), force: z.boolean().optional() });
route({ method: 'GET', path: `${B}/customers`, tag: 'customers', summary: 'Search (name, first or last digits of phone) or list customers', mcp: 'search_customers',
  query: z.object({ q: z.string().optional(), sort: z.enum(['recent', 'spend', 'name']).optional(), limit: z.coerce.number().int().max(200).optional(), offset: z.coerce.number().int().optional() }),
  handler: ({ ctx, bid, query }) => (query.q ? core.searchCustomers(ctx, bid, query.q, query.limit ?? 15) : core.listCustomers(ctx, bid, query)) });
route({ method: 'POST', path: `${B}/customers`, tag: 'customers', summary: 'Add a customer (duplicate phone → 409 with existing id unless force)', mcp: 'create_customer', body: zCustomer, handler: ({ ctx, bid, body }) => core.createCustomer(ctx, bid, body as any) });
route({ method: 'GET', path: `${B}/customers/duplicates`, tag: 'customers', summary: 'Possible duplicate customers', handler: ({ ctx, bid }) => core.findDuplicates(ctx, bid) });
route({ method: 'GET', path: `${B}/customers/:cid`, tag: 'customers', summary: 'Customer sheet: balances, badges, history, family, upcoming', mcp: 'get_customer', handler: ({ ctx, bid, params }) => core.getCustomer(ctx, bid, params.cid) });
route({ method: 'PATCH', path: `${B}/customers/:cid`, tag: 'customers', summary: 'Update customer details', mcp: 'update_customer', body: zCustomer.partial(), handler: ({ ctx, bid, params, body }) => core.updateCustomer(ctx, bid, params.cid, body as any) });
route({ method: 'GET', path: `${B}/customers/:cid/ledger`, tag: 'customers', summary: 'Balance history (prepaid, sessions, points)', handler: async ({ ctx, bid, params }) => { core.requirePerm(ctx, bid, 'customers.read'); return core.ledgerHistory(ctx, params.cid); } });
route({ method: 'POST', path: `${B}/customers/:cid/family`, tag: 'customers', summary: 'Link to another customer as family (share family cards)', body: z.object({ other_id: zId }), handler: ({ ctx, bid, params, body }) => core.linkFamily(ctx, bid, params.cid, body.other_id) });
route({ method: 'DELETE', path: `${B}/customers/:cid/family`, tag: 'customers', summary: 'Remove from family', handler: ({ ctx, bid, params }) => core.unlinkFamily(ctx, bid, params.cid) });
route({ method: 'POST', path: `${B}/customers/:cid/merge`, tag: 'customers', summary: 'Merge a duplicate into this customer', mcp: 'merge_customers', body: z.object({ duplicate_id: zId }), handler: ({ ctx, bid, params, body }) => core.mergeCustomers(ctx, bid, params.cid, body.duplicate_id) });
route({ method: 'POST', path: `${B}/customers/:cid/send-link`, tag: 'customers', summary: 'Send a link on WhatsApp (review, card, booking, prices, instagram)', mcp: 'send_customer_link',
  body: z.object({ kind: z.enum(['review', 'card', 'booking', 'prices', 'instagram']) }), handler: ({ ctx, bid, params, body }) => core.sendLink(ctx, bid, params.cid, body.kind) });
route({ method: 'POST', path: `${B}/customers/:cid/consent`, tag: 'customers', summary: 'Record WhatsApp opt-in / opt-out', mcp: 'set_consent',
  body: z.object({ status: z.enum(['opted_in', 'opted_out']), source: z.string().default('counter') }), handler: ({ ctx, bid, params, body }) => core.setConsent(ctx, bid, params.cid, body.status, body.source) });
route({ method: 'POST', path: `${B}/customers/import`, tag: 'customers', summary: 'Import customers from CSV, Excel (.xlsx, base64 content) or VCF (phone contacts); balances can come with them', mcp: 'import_customers',
  body: z.object({ format: z.enum(['csv', 'vcf', 'xlsx']), content: z.string().max(15_000_000), consent: z.enum(['opted_in', 'unknown']).optional() }), handler: ({ ctx, bid, body }) => core.importCustomers(ctx, bid, body) });
route({ method: 'POST', path: `${B}/customers/:cid/import-balance`, tag: 'customers', summary: 'Bring over an existing balance from a previous system',
  body: z.object({ prepaid_paise: zPaise.optional(), points: z.number().int().optional(), expires_at: z.string().optional().nullable(), package: z.array(z.object({ item_id: zId, sessions: z.number().int() })).optional(), note: z.string().optional() }),
  handler: ({ ctx, bid, params, body }) => core.importBalance(ctx, bid, params.cid, body as any) });

// ───────── Stored value corrections (owner only, otherwise approval) ─────────
route({ method: 'POST', path: `${B}/ledger/adjust`, tag: 'cards', summary: 'Correct a balance (owner; others create an approval)', mcp: 'adjust_balance',
  body: z.object({ customer_id: zId, entitlement_id: zId.optional().nullable(), kind: z.enum(['prepaid', 'session', 'points', 'stamps']), item_id: zId.optional().nullable(), delta: z.number().int(), note: z.string().min(1) }),
  handler: ({ ctx, bid, body }) => core.adjustBalance(ctx, bid, body) });
route({ method: 'POST', path: `${B}/entitlements/:id/extend`, tag: 'cards', summary: 'Extend expiry (owner)', body: z.object({ expires_at: z.string(), note: z.string().min(1) }), handler: ({ ctx, bid, params, body }) => core.extendEntitlement(ctx, bid, params.id, body.expires_at, body.note) });
route({ method: 'POST', path: `${B}/entitlements/:id/transfer`, tag: 'cards', summary: 'Transfer a card to another customer (owner)', body: z.object({ to_customer_id: zId, note: z.string().min(1) }), handler: ({ ctx, bid, params, body }) => core.transferEntitlement(ctx, bid, params.id, body.to_customer_id, body.note) });
route({ method: 'POST', path: `${B}/entitlements/:id/refund`, tag: 'cards', summary: 'Refund a card (owner)', body: z.object({ amount_paise: zPaise, mode: z.enum(['cash', 'upi', 'card', 'other']), note: z.string().min(1) }), handler: ({ ctx, bid, params, body }) => core.refundEntitlement(ctx, bid, params.id, body) });

// ───────── Billing ─────────
const zLine = z.object({ item_id: zId.optional(), variant_id: zId.optional().nullable(), addon_ids: z.array(zId).optional(), product_id: zId.optional(), staff_id: zId.optional().nullable(), qty: z.number().int().min(1).optional(), price_paise: zPaise.optional().nullable(), customer_id: zId.optional().nullable() });
const zPayment = z.object({ mode: z.enum(['cash', 'upi', 'card', 'prepaid', 'other']), amount_paise: zPaise, reference: z.string().optional().nullable() });
const zBill = z.object({
  customer_id: zId.optional().nullable(), booking_id: zId.optional().nullable(), lines: z.array(zLine), offer_code: z.string().optional().nullable(),
  discount: z.object({ kind: z.enum(['percent', 'flat']), value: z.number(), reason: z.string().optional() }).optional().nullable(),
  redeem_points: z.number().int().optional(), redeem_stamps: z.boolean().optional(), payments: z.array(zPayment).optional(), note: z.string().optional().nullable(),
});
route({ method: 'POST', path: `${B}/bills/preview`, tag: 'billing', summary: 'Price a bill without saving (member prices, package sessions, offers, points, GST, commission)', mcp: 'preview_bill', body: zBill, handler: ({ ctx, bid, body }) => core.previewBill(ctx, bid, body as any) });
route({ method: 'POST', path: `${B}/bills`, tag: 'billing', summary: 'Create a bill', mcp: 'create_bill', body: zBill, handler: ({ ctx, bid, body }) => core.createOrder(ctx, bid, body as any) });
route({ method: 'GET', path: `${B}/bills`, tag: 'billing', summary: 'List bills', mcp: 'list_bills',
  query: z.object({ date: zDate.optional(), from: z.string().optional(), to: z.string().optional(), customer_id: zId.optional(), status: z.string().optional(), approval_status: z.string().optional(), has_due: z.coerce.boolean().optional(), limit: z.coerce.number().int().optional() }),
  handler: ({ ctx, bid, query }) => core.listOrders(ctx, bid, query) });
route({ method: 'GET', path: `${B}/bills/:id`, tag: 'billing', summary: 'One bill with lines, payments and tax breakup', mcp: 'get_bill', handler: ({ ctx, bid, params }) => core.getOrder(ctx, bid, params.id) });
route({ method: 'POST', path: `${B}/bills/:id/edit`, tag: 'billing', summary: 'Edit a bill (reason required; owner is alerted)', body: zBill.extend({ reason: z.string() }), handler: ({ ctx, bid, params, body }) => core.editOrder(ctx, bid, params.id, body as any) });
route({ method: 'POST', path: `${B}/bills/:id/cancel`, tag: 'billing', summary: 'Cancel a bill (reason required; balances restored)', mcp: 'cancel_bill', body: z.object({ reason: z.string() }), handler: ({ ctx, bid, params, body }) => core.cancelOrder(ctx, bid, params.id, body.reason) });
route({ method: 'POST', path: `${B}/bills/:id/payments`, tag: 'billing', summary: 'Collect a pending payment', body: z.object({ payments: z.array(zPayment) }), handler: ({ ctx, bid, params, body }) => core.collectPayment(ctx, bid, params.id, body.payments as any) });
route({ method: 'POST', path: `${B}/bills/:id/refund`, tag: 'billing', summary: 'Refund (owner; others create an approval)', mcp: 'refund_bill', body: z.object({ amount_paise: zPaise, mode: z.enum(['cash', 'upi', 'card', 'other']), reason: z.string() }), handler: ({ ctx, bid, params, body }) => core.refundOrder(ctx, bid, params.id, body) });

// ───────── Bookings ─────────
const zBLine = z.object({ item_id: zId, variant_id: zId.optional().nullable(), staff_id: zId.optional().nullable(), start_at: z.string().optional().nullable(), duration_min: z.number().int().optional().nullable(), customer_id: zId.optional().nullable(), person_label: z.string().optional().nullable() });
route({ method: 'GET', path: `${B}/calendar`, tag: 'bookings', summary: 'Day view by stylist, plus open booking requests', mcp: 'get_calendar', query: z.object({ date: zDate }), handler: ({ ctx, bid, query }) => core.calendar(ctx, bid, query.date) });
route({ method: 'GET', path: `${B}/bookings`, tag: 'bookings', summary: 'List bookings', mcp: 'list_bookings', query: z.object({ status: z.string().optional(), from: z.string().optional(), to: z.string().optional(), customer_id: zId.optional() }), handler: ({ ctx, bid, query }) => core.listBookings(ctx, bid, query) });
route({ method: 'POST', path: `${B}/bookings`, tag: 'bookings', summary: 'Create an appointment (clashes come back as warnings)', mcp: 'create_booking',
  body: z.object({ customer_id: zId.optional().nullable(), contact: z.object({ name: z.string(), phone: z.string().optional().nullable() }).optional(), start_at: z.string().optional().nullable(), lines: z.array(zBLine), status: z.enum(['requested', 'confirmed']).optional(), source: z.string().optional(), notes: z.string().optional().nullable(), event_date: zDate.optional().nullable() }),
  handler: ({ ctx, bid, body }) => core.createBooking(ctx, bid, body as any) });
route({ method: 'GET', path: `${B}/bookings/:id`, tag: 'bookings', summary: 'One booking', handler: ({ ctx, bid, params }) => core.getBooking(ctx, bid, params.id) });
route({ method: 'POST', path: `${B}/bookings/:id/confirm`, tag: 'bookings', summary: 'Confirm a request with a time', mcp: 'confirm_booking', body: z.object({ start_at: z.string(), staff_id: zId.optional().nullable() }), handler: ({ ctx, bid, params, body }) => core.confirmBooking(ctx, bid, params.id, body) });
route({ method: 'POST', path: `${B}/bookings/:id/propose`, tag: 'bookings', summary: 'Offer the customer a time (WhatsApp)', body: z.object({ start_at: z.string() }), handler: ({ ctx, bid, params, body }) => core.proposeTime(ctx, bid, params.id, body.start_at) });
route({ method: 'POST', path: `${B}/bookings/:id/reschedule`, tag: 'bookings', summary: 'Move an appointment', body: z.object({ start_at: z.string().optional(), lines: z.array(zBLine).optional() }), handler: ({ ctx, bid, params, body }) => core.rescheduleBooking(ctx, bid, params.id, body as any) });
route({ method: 'POST', path: `${B}/bookings/:id/status`, tag: 'bookings', summary: 'Arrived / no-show / cancelled (reason)', mcp: 'set_booking_status', body: z.object({ status: z.enum(['arrived', 'no_show', 'cancelled']), reason: z.string().optional().nullable() }), handler: ({ ctx, bid, params, body }) => core.setBookingStatus(ctx, bid, params.id, body.status, body.reason) });
route({ method: 'POST', path: `${B}/bookings/:id/advance`, tag: 'bookings', summary: 'Record an advance payment', body: z.object({ amount_paise: zPaise, mode: z.enum(['cash', 'upi', 'card', 'other']), reference: z.string().optional().nullable() }), handler: ({ ctx, bid, params, body }) => core.addAdvance(ctx, bid, params.id, body) });
route({ method: 'GET', path: `${B}/bookings/:id/bill-draft`, tag: 'bookings', summary: 'Bill lines prefilled from the booking', handler: ({ ctx, bid, params }) => core.billDraftFromBooking(ctx, bid, params.id) });
route({ method: 'GET', path: `${B}/bookings/:id/suggest`, tag: 'bookings', summary: 'Suggested free times for a request', handler: ({ ctx, bid, params }) => core.suggestTimes(ctx, bid, params.id) });

// ───────── Operations ─────────
route({ method: 'GET', path: `${B}/inbox`, tag: 'operations', summary: 'Everything needing follow-up (requests, leads, unconfirmed, no-shows, complaints, dues, expiring)', mcp: 'get_inbox', handler: ({ ctx, bid }) => core.inbox(ctx, bid) });
route({ method: 'GET', path: `${B}/closing`, tag: 'operations', summary: 'Expected cash/UPI/card for a day and the closing if done', query: z.object({ date: zDate.optional() }), handler: ({ ctx, bid, query }) => core.getClosing(ctx, bid, query.date ?? core.localDate(ctx.now)) });
route({ method: 'POST', path: `${B}/closing`, tag: 'operations', summary: 'Close the day: counted cash (note required if different)', body: z.object({ date: zDate.optional(), counted_cash_paise: zPaise, denominations: z.record(z.string(), z.number()).optional().nullable(), note: z.string().optional().nullable() }), handler: ({ ctx, bid, body }) => core.submitClosing(ctx, bid, body) });
route({ method: 'POST', path: `${B}/closing/reopen`, tag: 'operations', summary: 'Reopen a closed day (owner)', body: z.object({ date: zDate, reason: z.string() }), handler: ({ ctx, bid, body }) => core.reopenClosing(ctx, bid, body.date, body.reason) });
route({ method: 'GET', path: `${B}/leads`, tag: 'leads', summary: 'Enquiries', mcp: 'list_leads', query: z.object({ status: z.string().optional() }), handler: ({ ctx, bid, query }) => core.listLeads(ctx, bid, query) });
route({ method: 'POST', path: `${B}/leads`, tag: 'leads', summary: 'Add an enquiry', mcp: 'create_lead',
  body: z.object({ name: z.string().optional().nullable(), phone: z.string().optional().nullable(), source: z.string().optional(), interested_item_id: zId.optional().nullable(), estimated_value_paise: zPaise.optional().nullable(), notes: z.string().optional().nullable() }), handler: ({ ctx, bid, body }) => core.createLead(ctx, bid, body) });
route({ method: 'PATCH', path: `${B}/leads/:id`, tag: 'leads', summary: 'Update an enquiry: stage (new → contacted → qualified → booked → visited, or lost with reason), assignee, next follow-up, value, event date', mcp: 'update_lead', body: z.object({ status: z.enum(['new', 'contacted', 'qualified', 'booked', 'visited', 'lost']).optional(), notes: z.string().optional().nullable(), lost_reason: z.string().optional().nullable(),
  assignee_user_id: zId.optional().nullable(), next_followup_at: z.string().optional().nullable(), estimated_value_paise: zPaise.optional().nullable(), event_date: zDate.optional().nullable() }), handler: ({ ctx, bid, params, body }) => core.updateLead(ctx, bid, params.id, body) });
route({ method: 'GET', path: `${B}/complaints`, tag: 'feedback', summary: 'Complaints', mcp: 'list_complaints', query: z.object({ status: z.string().optional() }), handler: ({ ctx, bid, query }) => core.listComplaints(ctx, bid, query) });
route({ method: 'POST', path: `${B}/complaints`, tag: 'feedback', summary: 'Log a complaint', body: z.object({ customer_id: zId.optional().nullable(), order_id: zId.optional().nullable(), staff_id: zId.optional().nullable(), description: z.string(), category: z.string().optional() }), handler: ({ ctx, bid, body }) => core.openComplaint(ctx, bid, body as any) });
route({ method: 'PATCH', path: `${B}/complaints/:id`, tag: 'feedback', summary: 'Update / resolve a complaint (resolution note required)', mcp: 'update_complaint',
  body: z.object({ status: z.enum(['open', 'in_progress', 'resolved']).optional(), assignee_user_id: zId.optional().nullable(), resolution_note: z.string().optional().nullable() }), handler: ({ ctx, bid, params, body }) => core.updateComplaint(ctx, bid, params.id, body) });
route({ method: 'GET', path: `${B}/feedback`, tag: 'feedback', summary: 'Private feedback received', handler: ({ ctx, bid }) => core.listFeedback(ctx, bid) });
route({ method: 'POST', path: `${B}/reputation`, tag: 'feedback', summary: 'Record Google rating and review count (snapshot)', mcp: 'add_reputation_snapshot', body: z.object({ date: zDate, rating: z.number().min(1).max(5), review_count: z.number().int(), source: z.string().optional() }), handler: ({ ctx, bid, body }) => core.addReputationSnapshot(ctx, bid, body) });

// ───────── Owner dashboards ─────────
route({ method: 'GET', path: `${B}/dashboard/today`, tag: 'dashboard', summary: 'Today vs usual weekday, by stylist, top services, closing', mcp: 'dashboard_today', query: z.object({ date: zDate.optional() }), handler: ({ ctx, bid, query }) => core.todayMetrics(ctx, bid, query.date) });
route({ method: 'GET', path: `${B}/dashboard/insights`, tag: 'dashboard', summary: 'Sales, collections, categories, stylists, repeat rate, prepaid liability, discounts', mcp: 'dashboard_insights', query: z.object({ from: zDate, to: zDate }), handler: ({ ctx, bid, query }) => core.insights(ctx, bid, query) });
route({ method: 'GET', path: `${B}/dashboard/customers`, tag: 'dashboard', summary: 'Customer base: active, inactive, members, top spenders', mcp: 'dashboard_customers', handler: ({ ctx, bid }) => core.customerMetrics(ctx, bid) });
route({ method: 'GET', path: `${B}/dashboard/feedback`, tag: 'dashboard', summary: 'Ratings and complaints', query: z.object({ from: zDate.optional(), to: zDate.optional() }), handler: ({ ctx, bid, query }) => core.feedbackMetrics(ctx, bid, query.from && query.to ? { from: query.from, to: query.to } : undefined) });
route({ method: 'GET', path: `${B}/dashboard/growth`, tag: 'dashboard', summary: 'Reviews, taps, leads, messages, customers who returned after reminders', mcp: 'dashboard_growth', query: z.object({ from: zDate, to: zDate }), handler: ({ ctx, bid, query }) => core.growthMetrics(ctx, bid, query) });

// ───────── Messaging ─────────
route({ method: 'GET', path: `${B}/messages`, tag: 'messaging', summary: 'Outbox: queued and sent WhatsApp messages', mcp: 'list_messages', query: z.object({ status: z.string().optional(), customer_id: zId.optional(), type: z.string().optional(), limit: z.coerce.number().int().optional() }), handler: ({ ctx, bid, query }) => core.listMessages(ctx, { ...query, business_id: bid }) });
route({ method: 'POST', path: `${B}/messages/:id/cancel`, tag: 'messaging', summary: 'Cancel a queued message', handler: ({ ctx, params }) => core.cancelMessage(ctx, params.id) });
route({ method: 'GET', path: `${B}/message-templates`, tag: 'messaging', summary: 'Message wording (with business overrides)', mcp: 'list_message_templates', handler: ({ ctx, bid }) => core.listTemplates(ctx, bid) });
route({ method: 'PUT', path: `${B}/message-templates/:key`, tag: 'messaging', summary: 'Override wording for this business (null resets)', mcp: 'override_message_template', body: z.object({ body: z.string().nullable() }), handler: ({ ctx, bid, params, body }) => core.overrideTemplate(ctx, bid, params.key, body.body) });

// ───────── Growth: segments, campaigns, reports ─────────
const zSegment = z.object({ key: z.enum(Object.keys(core.SEGMENTS) as [string, ...string[]]), params: zAny.optional() });
route({ method: 'GET', path: '/segments', tag: 'growth', summary: 'Available customer segments', handler: async () => core.SEGMENTS });
route({ method: 'POST', path: `${B}/segments/preview`, tag: 'growth', summary: 'How many customers a segment reaches', mcp: 'preview_segment', body: zSegment, handler: ({ ctx, bid, body }) => core.previewSegment(ctx, bid, body as any) });
route({ method: 'GET', path: `${B}/campaigns`, tag: 'growth', summary: 'Campaigns', mcp: 'list_campaigns', handler: ({ ctx, bid }) => core.listCampaigns(ctx, bid) });
route({ method: 'POST', path: `${B}/campaigns`, tag: 'growth', summary: 'Draft a WhatsApp campaign', mcp: 'create_campaign',
  body: z.object({ name: z.string(), segment: zSegment, template_key: z.enum(['campaign', 'win_back', 'festival_wish', 'birthday_wish']).optional(), data: zAny.optional(), scheduled_at: z.string().optional().nullable() }), handler: ({ ctx, bid, body }) => core.createCampaign(ctx, bid, body as any) });
route({ method: 'GET', path: `${B}/campaigns/:id`, tag: 'growth', summary: 'Campaign with delivery and results', mcp: 'get_campaign', handler: ({ ctx, bid, params }) => core.getCampaign(ctx, bid, params.id) });
route({ method: 'POST', path: `${B}/campaigns/:id/submit`, tag: 'growth', summary: 'Owner: send/schedule. Others: request owner approval', mcp: 'submit_campaign', handler: ({ ctx, bid, params }) => core.submitCampaign(ctx, bid, params.id) });
route({ method: 'POST', path: `${B}/campaigns/:id/cancel`, tag: 'growth', summary: 'Cancel a campaign (queued messages are cancelled)', handler: ({ ctx, bid, params }) => core.cancelCampaign(ctx, bid, params.id) });
route({ method: 'GET', path: `${B}/reports`, tag: 'growth', summary: 'Monthly reports', mcp: 'list_reports', handler: ({ ctx, bid }) => core.listReports(ctx, bid) });
route({ method: 'GET', path: `${B}/reports/:period`, tag: 'growth', summary: 'One monthly report', mcp: 'get_report', handler: ({ ctx, bid, params }) => core.getReport(ctx, bid, params.period) });
route({ method: 'POST', path: `${B}/reports`, tag: 'growth', summary: 'Generate (or regenerate) a monthly report draft', mcp: 'generate_report', body: z.object({ month: zMonth }), handler: ({ ctx, bid, body }) => core.generateMonthlyReport(ctx, bid, body.month) });
route({ method: 'GET', path: `${B}/reports/:period/pdf`, tag: 'growth', summary: 'Monthly report as PDF', raw: true, handler: async ({ ctx, bid, params }) => {
  const r = await core.getReport(ctx, bid, params.period);
  const b = await core.one(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
  return new Response(await core.reportPdf(r, b.name) as any, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="report-${params.period}.pdf"` } });
} });
route({ method: 'POST', path: `${B}/reports/:period/send`, tag: 'growth', summary: 'Agency reviewed: send report to the owner', mcp: 'send_report', body: z.object({ note: z.string().optional() }), handler: ({ ctx, bid, params, body }) => core.sendReport(ctx, bid, params.period, body.note) });

// ───────── Approvals, audit, events ─────────
route({ method: 'GET', path: '/approvals', tag: 'approvals', summary: 'Approvals (owner and agency)', mcp: 'list_approvals', query: z.object({ business_id: zId.optional(), agency_id: zId.optional(), status: z.string().optional() }), handler: ({ ctx, query }) => core.listApprovals(ctx, query) });
route({ method: 'POST', path: '/approvals/:id/decide', tag: 'approvals', summary: 'Approve or reject (humans only)', body: z.object({ decision: z.enum(['approve', 'reject']), note: z.string().optional() }), handler: ({ ctx, params, body }) => core.decideApproval(ctx, params.id, body.decision, body.note) });
route({ method: 'GET', path: '/audit', tag: 'audit', summary: 'Who changed what', mcp: 'list_audit', query: z.object({ business_id: zId.optional(), agency_id: zId.optional(), entity: z.string().optional(), entity_id: z.string().optional(), limit: z.coerce.number().int().optional(), before_id: z.coerce.number().int().optional() }),
  handler: ({ ctx, query }) => { if (query.business_id) core.requirePerm(ctx, query.business_id, 'audit.read'); else if (query.agency_id) core.requireAgencyPerm(ctx, query.agency_id, 'agency.read'); else if (!ctx.actor.platform) throw core.badRequest('business_id or agency_id required'); return core.listAudit(ctx, query); } });
route({ method: 'GET', path: `${B}/events`, tag: 'audit', summary: 'Event stream (poll with since_id)', mcp: 'list_events', query: z.object({ type: z.string().optional(), since_id: z.coerce.number().int().optional(), limit: z.coerce.number().int().optional() }), handler: ({ ctx, bid, query }) => { core.requirePerm(ctx, bid, 'business.read'); return core.listEvents(ctx, bid, query); } });

// ───────── Website, links, domains, media ─────────
route({ method: 'GET', path: `${B}/site`, tag: 'site', summary: 'Site draft, resolved theme/sections, versions', mcp: 'get_site', handler: ({ ctx, bid }) => core.getSite(ctx, bid) });
route({ method: 'PATCH', path: `${B}/site/draft`, tag: 'site', summary: 'Edit the draft (overrides on the template, content, custom CSS/homepage). null resets a value to the template', mcp: 'update_site_draft',
  body: z.object({ overrides: zAny.optional(), content: zAny.optional(), custom_css: z.string().optional(), custom_home_html: z.string().nullable().optional(), seo: zAny.optional() }), handler: ({ ctx, bid, body }) => core.updateSiteDraft(ctx, bid, body as any) });
route({ method: 'POST', path: `${B}/site/publish`, tag: 'site', summary: 'Publish the draft', mcp: 'publish_site', body: z.object({ note: z.string().optional() }), handler: ({ ctx, bid, body }) => core.publishSite(ctx, bid, body.note) });
route({ method: 'POST', path: `${B}/site/rollback`, tag: 'site', summary: 'Re-publish an earlier version', mcp: 'rollback_site', body: z.object({ version: z.number().int() }), handler: ({ ctx, bid, body }) => core.rollbackSite(ctx, bid, body.version) });
route({ method: 'POST', path: `${B}/site/discard`, tag: 'site', summary: 'Discard unpublished changes', handler: ({ ctx, bid }) => core.discardSiteDraft(ctx, bid) });
route({ method: 'POST', path: `${B}/site/template`, tag: 'site', summary: 'Switch template', mcp: 'set_site_template', body: z.object({ template_key: z.string() }), handler: ({ ctx, bid, body }) => core.setSiteTemplate(ctx, bid, body.template_key) });
route({ method: 'GET', path: '/site-templates', tag: 'site', summary: 'Shared site templates', mcp: 'list_site_templates', query: z.object({ vertical: z.string().optional() }), handler: ({ ctx, query }) => core.listSiteTemplates(ctx, query.vertical) });
route({ method: 'GET', path: '/site-templates/:key', tag: 'site', summary: 'Template config and versions', handler: ({ ctx, params }) => core.getSiteTemplate(ctx, params.key) });
route({ method: 'PATCH', path: '/site-templates/:key', tag: 'site', summary: 'Edit a shared template (platform admin; reaches every site using it)', body: z.object({ config: zAny.optional(), patch: zAny.optional(), name: z.string().optional() }), handler: ({ ctx, params, body }) => core.updateSiteTemplate(ctx, params.key, body) });
route({ method: 'POST', path: '/site-templates/:key/rollback', tag: 'site', summary: 'Restore an earlier template version', body: z.object({ version: z.number().int() }), handler: ({ ctx, params, body }) => core.rollbackSiteTemplate(ctx, params.key, body.version) });
route({ method: 'GET', path: `${B}/links`, tag: 'links', summary: 'NFC / QR smart links with taps and clicks', mcp: 'list_links', handler: ({ ctx, bid }) => core.listSmartLinks(ctx, bid) });
route({ method: 'POST', path: `${B}/links`, tag: 'links', summary: 'Create a smart link for an NFC card / QR standee', mcp: 'create_link',
  body: z.object({ placement: z.string(), label: z.string().optional().nullable(), kind: z.enum(['tap_page', 'redirect']).optional(), destination: z.string().optional().nullable(), buttons: z.array(z.enum(core.TAP_BUTTONS)).optional().nullable(), code: z.string().optional() }),
  handler: ({ ctx, bid, body }) => core.createSmartLink(ctx, bid, body) });
route({ method: 'PATCH', path: `${B}/links/:id`, tag: 'links', summary: 'Change where a printed card points (no reprint needed)', mcp: 'update_link',
  body: z.object({ placement: z.string().optional(), label: z.string().optional().nullable(), kind: z.enum(['tap_page', 'redirect']).optional(), destination: z.string().optional().nullable(), buttons: z.array(z.enum(core.TAP_BUTTONS)).optional().nullable(), active: z.boolean().optional() }),
  handler: ({ ctx, bid, params, body }) => core.updateSmartLink(ctx, bid, params.id, body) });
route({ method: 'GET', path: `${B}/links/print.pdf`, tag: 'links', summary: 'Printable QR artwork for every active placement + NFC write-and-lock guide (PDF)', raw: true,
  handler: async ({ ctx, bid }) => {
    const links = (await core.listSmartLinks(ctx, bid)).filter((l: any) => l.active);
    const b = await core.one(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
    const pdf = await core.qrSheetPdf(b.name, links);
    return new Response(pdf as any, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="qr-cards.pdf"` } });
  } });
route({ method: 'GET', path: `${B}/links/:id/qr`, tag: 'links', summary: 'QR code for printing (svg, png, or pdf with the NFC guide)', raw: true, query: z.object({ format: z.enum(['svg', 'png', 'pdf']).optional() }),
  handler: async ({ ctx, bid, params, query }) => {
    const l = (await core.listSmartLinks(ctx, bid)).find((x: any) => x.id === params.id);
    if (!l) throw core.notFound('Link');
    const fmt = query.format ?? 'svg';
    if (fmt === 'pdf') {
      const b = await core.one(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
      return new Response(await core.qrSheetPdf(b.name, [l]) as any, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${l.code}.pdf"` } });
    }
    const body = await core.qrCode(`${l.url}?s=qr`, fmt);
    return new Response(body as any, { headers: { 'content-type': fmt === 'png' ? 'image/png' : 'image/svg+xml', 'content-disposition': `inline; filename="${l.code}.${fmt}"` } });
  } });
route({ method: 'GET', path: `${B}/domains`, tag: 'site', summary: 'Custom domains', handler: ({ ctx, bid }) => core.listDomains(ctx, bid) });
route({ method: 'POST', path: `${B}/domains`, tag: 'site', summary: 'Add a custom domain (premium)', mcp: 'add_domain', body: z.object({ host: z.string() }), handler: ({ ctx, bid, body }) => core.addDomain(ctx, bid, body.host) });
route({ method: 'POST', path: `${B}/domains/:id/verify`, tag: 'site', summary: 'Check DNS and activate', handler: ({ ctx, bid, params }) => core.verifyDomain(ctx, bid, params.id) });
route({ method: 'DELETE', path: `${B}/domains/:id`, tag: 'site', summary: 'Remove a domain', handler: ({ ctx, bid, params }) => core.removeDomain(ctx, bid, params.id) });
route({ method: 'GET', path: `${B}/media`, tag: 'site', summary: 'Uploaded images', handler: ({ ctx, bid }) => core.listMedia(ctx, bid) });
route({ method: 'POST', path: `${B}/media`, tag: 'site', summary: 'Upload an image (base64)', mcp: 'upload_media', body: z.object({ filename: z.string(), mime: z.string(), data: z.string() }), handler: ({ ctx, bid, body }) => core.saveMedia(ctx, bid, body) });

// ───────── Data ─────────
route({ method: 'GET', path: `${B}/export`, tag: 'data', summary: 'Export all business data (JSON)', handler: ({ ctx, bid }) => core.exportBusinessData(ctx, bid) });
route({ method: 'GET', path: `${B}/export/customers.csv`, tag: 'data', summary: 'Customers as CSV', raw: true,
  handler: async ({ ctx, bid }) => new Response(await core.exportCustomersCsv(ctx, bid), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="customers.csv"' } }) });

// ───────── Agency / Control Centre ─────────
route({ method: 'GET', path: `${A}/health`, tag: 'agency', summary: 'Health of every client with alerts', mcp: 'agency_health', query: z.object({ tag: z.string().optional(), plan: z.string().optional(), vertical: z.string().optional() }), handler: ({ ctx, params, query }) => core.agencyHealth(ctx, params.aid, query) });
route({ method: 'GET', path: `${A}/settings`, tag: 'agency', summary: 'Agency settings (alert number for low ratings and complaints)', mcp: 'get_agency_settings', handler: ({ ctx, params }) => core.getAgencySettings(ctx, params.aid) });
route({ method: 'PATCH', path: `${A}/settings`, tag: 'agency', summary: 'Change agency settings, e.g. the WhatsApp number that gets low-rating and complaint alerts from every client', mcp: 'update_agency_settings', body: z.object({ alert_phone: z.string().nullable().optional() }), handler: ({ ctx, params, body }) => core.updateAgencySettings(ctx, params.aid, body) });
route({ method: 'GET', path: `${A}/network`, tag: 'agency', summary: 'All clients together: sales, customers, messages', mcp: 'agency_network', query: z.object({ days: z.coerce.number().int().optional() }), handler: ({ ctx, params, query }) => core.networkSummary(ctx, params.aid, query.days) });
const zBulk = z.object({ filter: z.object({ business_ids: z.array(zId).optional(), tags: z.array(z.string()).optional(), plan: z.string().optional(), vertical: z.string().optional(), status: z.string().optional() }), change: zAny });
route({ method: 'POST', path: `${A}/bulk/preview`, tag: 'agency', summary: 'Preview a change across many businesses (nothing saved)', mcp: 'bulk_preview', body: zBulk, handler: ({ ctx, params, body }) => core.previewBulk(ctx, params.aid, body.filter, body.change as any) });
route({ method: 'POST', path: `${A}/bulk/apply`, tag: 'agency', summary: 'Apply a change across many businesses (agents: needs approval)', mcp: 'bulk_apply', body: zBulk, handler: ({ ctx, params, body }) => core.applyBulk(ctx, params.aid, body.filter, body.change as any) });
route({ method: 'POST', path: `${A}/bulk/:id/rollback`, tag: 'agency', summary: 'Undo a bulk change', mcp: 'bulk_rollback', handler: ({ ctx, params }) => core.rollbackBulk(ctx, params.aid, params.id) });
route({ method: 'GET', path: `${A}/bulk`, tag: 'agency', summary: 'Bulk change history', handler: ({ ctx, params }) => core.listBulkOperations(ctx, params.aid) });
route({ method: 'GET', path: `${A}/outbox`, tag: 'agency', summary: 'Outbox totals across clients', handler: async ({ ctx, params }) => { core.requireAgencyPerm(ctx, params.aid, 'agency.read'); return core.outboxStats(ctx, params.aid); } });
route({ method: 'GET', path: `${A}/api-keys`, tag: 'agency', summary: 'API keys', handler: ({ ctx, params }) => core.listApiKeys(ctx, params.aid) });
route({ method: 'POST', path: `${A}/api-keys`, tag: 'agency', summary: 'Create an API key (token shown once). kind: agent | whatsapp | integration',
  body: z.object({ name: z.string(), kind: z.enum(['agent', 'whatsapp', 'integration']).optional(), business_id: zId.optional().nullable(), permissions: z.array(z.string()).optional(), risky_requires_approval: z.boolean().optional() }),
  handler: ({ ctx, params, body }) => core.createApiKey(ctx, { ...body, agency_id: params.aid }) });
route({ method: 'DELETE', path: `${A}/api-keys/:id`, tag: 'agency', summary: 'Revoke an API key', handler: ({ ctx, params }) => core.revokeApiKey(ctx, params.aid, params.id) });
route({ method: 'GET', path: `${A}/webhooks`, tag: 'agency', summary: 'Webhook endpoints', handler: ({ ctx, params }) => { core.requireAgencyPerm(ctx, params.aid, 'agency.read'); return core.listWebhookEndpoints(ctx, params.aid); } });
route({ method: 'POST', path: `${A}/webhooks`, tag: 'agency', summary: 'Add a webhook endpoint (secret shown once)', body: z.object({ url: z.string().url(), business_id: zId.optional().nullable(), events: z.array(z.string()).optional() }), handler: ({ ctx, params, body }) => core.createWebhookEndpoint(ctx, { ...body, agency_id: params.aid }) });
route({ method: 'PATCH', path: `${A}/webhooks/:id`, tag: 'agency', summary: 'Enable / disable a webhook', body: z.object({ active: z.boolean() }), handler: ({ ctx, params, body }) => core.setWebhookActive(ctx, params.aid, params.id, body.active) });
route({ method: 'POST', path: `${A}/webhooks/retry`, tag: 'agency', summary: 'Retry failed deliveries', handler: ({ ctx, params }) => core.retryWebhookDeliveries(ctx, params.aid) });
route({ method: 'POST', path: `${A}/members`, tag: 'agency', summary: 'Add an agency team member', body: z.object({ email: z.string().email(), name: z.string(), password: z.string().min(6).optional(), role: z.enum(['agency_admin', 'agency_manager']), business_ids: z.array(zId).optional() }), handler: ({ ctx, params, body }) => core.addAgencyMember(ctx, params.aid, body) });

// ───────── WhatsApp system (VectorScale's chatbot / sender) ─────────
const waBusinesses = (ctx: core.Ctx, only?: string) => {
  const ids = (only ? [only] : ctx.actor.businessIds).filter((b) => ctx.actor.platform || core.hasPerm(ctx, b, 'whatsapp'));
  if (only && !ids.length) throw core.forbidden('WhatsApp system key required');
  return ids;
};
route({ method: 'GET', path: '/whatsapp/outbox', tag: 'whatsapp', summary: 'Pull due messages (marks them dispatched)', query: z.object({ business_id: zId.optional(), limit: z.coerce.number().int().max(500).optional() }),
  handler: async ({ ctx, query }) => {
    if (ctx.actor.platform && !query.business_id) return core.claimDueMessages(ctx, query);
    const out: any[] = [];
    for (const b of waBusinesses(ctx, query.business_id)) { if (out.length >= (query.limit ?? 100)) break; out.push(...(await core.claimDueMessages(ctx, { business_id: b, limit: (query.limit ?? 100) - out.length }))); }
    return out;
  } });
route({ method: 'POST', path: '/whatsapp/messages/:id/status', tag: 'whatsapp', summary: 'Report delivery status', body: z.object({ status: z.enum(['sent', 'delivered', 'read', 'failed', 'pending']), error: z.string().optional().nullable() }), handler: async ({ ctx, params, body }) => {
    const m = await core.one(ctx, 'SELECT business_id FROM message_requests WHERE id = $1', [params.id]);
    if (!m) throw core.notFound('Message');
    waBusinesses(ctx, m.business_id);
    return core.updateMessageStatus(ctx, params.id, body.status, body.error);
  } });
route({ method: 'POST', path: `/whatsapp${B}/customers`, tag: 'whatsapp', summary: 'Find or create a customer by phone (from a chat)',
  body: z.object({ phone: zPhone, name: z.string().optional(), consent: z.enum(['opted_in', 'opted_out']).optional() }),
  handler: async ({ ctx, bid, body }) => {
    const phone = core.requirePhone(body.phone);
    const existing = await core.one(ctx, 'SELECT id FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY created_at LIMIT 1', [bid, phone]);
    const id = existing?.id ?? (await core.createCustomer(ctx, bid, { name: body.name || 'WhatsApp customer', phone, source: 'whatsapp', consent: body.consent })).id;
    if (existing && body.consent) await core.setConsent(ctx, bid, id, body.consent, 'whatsapp');
    const c = await core.getCustomer(ctx, bid, id);
    return { created: !existing, customer: { id: c.id, name: c.name, phone: c.phone, whatsapp_consent: c.whatsapp_consent, balances: c.balances, badges: c.badges, upcoming: c.upcoming } };
  } });
route({ method: 'POST', path: `/whatsapp${B}/booking-requests`, tag: 'whatsapp', summary: 'Booking request from the chatbot',
  body: z.object({ name: z.string(), phone: zPhone, items: z.array(z.object({ item_id: zId, variant_id: zId.optional().nullable() })).min(1), date: zDate, time_of_day: z.enum(['morning', 'afternoon', 'evening']).optional().nullable(), time: z.string().optional().nullable(), notes: z.string().optional().nullable(), event_date: zDate.optional().nullable() }),
  handler: ({ ctx, bid, body }) => core.requestBooking(ctx, bid, { ...body, source: 'whatsapp' }) });
route({ method: 'POST', path: `/whatsapp${B}/leads`, tag: 'whatsapp', summary: 'Enquiry from the chatbot', body: z.object({ phone: zPhone, name: z.string().optional().nullable(), interested_item_id: zId.optional().nullable(), notes: z.string().optional().nullable() }), handler: ({ ctx, bid, body }) => core.createLead(ctx, bid, { ...body, source: 'whatsapp' }) });
route({ method: 'POST', path: `/whatsapp${B}/consent`, tag: 'whatsapp', summary: 'Opt-in / opt-out by phone (STOP / START)', body: z.object({ phone: zPhone, status: z.enum(['opted_in', 'opted_out']) }),
  handler: async ({ ctx, bid, body }) => {
    const phone = core.requirePhone(body.phone);
    const rows = await core.q(ctx, 'SELECT id FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL', [bid, phone]);
    for (const r of rows) await core.setConsent(ctx, bid, r.id, body.status, 'whatsapp');
    return { updated: rows.length };
  } });
route({ method: 'GET', path: `/whatsapp${B}/context`, tag: 'whatsapp', summary: 'Everything the chatbot needs: profile, hours, menu with prices, cards, offers, links, mode',
  handler: async ({ ctx, bid }) => {
    const b = await core.getBusiness(ctx, bid);
    const f = await core.flags(ctx, bid);
    const links = await core.customerLinks(ctx, bid, null);
    return { business: { id: b.id, name: b.name, slug: b.slug, plan: b.plan, profile: b.profile }, whatsapp_mode: f['messaging.whatsapp_mode'], catalogue_enabled: f['whatsapp.catalogue'], booking_requests: f['booking_requests.enabled'],
      menu: await core.getMenu(ctx, bid), products: await core.listStoredValueProducts(ctx, bid, true), offers: await core.listOffers(ctx, bid, true), links };
  } });
route({ method: 'GET', path: `/whatsapp${B}/customers/:cid/card`, tag: 'whatsapp', summary: 'Balance/points/sessions for a customer (to answer "what is my balance")', handler: async ({ ctx, bid, params }) => { core.requirePerm(ctx, bid, 'customers.read'); return { balances: await core.customerBalances(ctx, params.cid), links: await core.customerLinks(ctx, bid, params.cid) }; } });
import './wa-routes.ts';
