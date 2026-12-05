import { z } from 'zod';
import { serialize } from 'hono/utils/cookie';
import * as core from '@vs/core';
import { route, zDate, zId, zMonth, zPhone } from './registry.ts';
import { listUiTemplates } from './templates/registry.ts';

/** One cookie per salon: the name carries the salon id, the token is bound to that salon in the database. */
export const customerCookieName = (businessId: string) => `vsc_${businessId.replace(/-/g, '').slice(0, 12)}`;
export const customerCookie = (businessId: string, token: string, maxAgeS: number) =>
  serialize(customerCookieName(businessId), token, { httpOnly: true, sameSite: 'Lax', path: '/', secure: core.publicBase().startsWith('https'), maxAge: maxAgeS });

const json = (data: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
const P = '/public/:bid';
const zAddons = z.preprocess((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(zId)).optional();
const zLine = z.object({ item_id: zId, variant_id: zId.nullable().optional(), addon_ids: z.array(zId).optional() });
/** one service (item_id, variant_id, addon_ids) or several (items, or cart="item:variant:addon+addon,item2") */
const withCart = <T extends Record<string, any>>(q: T) => ({ ...q, items: q.items ?? (q.cart ? core.parseCart(q.cart) : undefined) });
const slotQuery = z.object({ item_id: zId.optional(), variant_id: zId.optional(), addon_ids: zAddons, cart: z.string().max(1000).optional(), staff_id: z.preprocess((v) => (v === 'any' || v === '' ? undefined : v), zId.optional()) });
const tooMany = () => new core.AppError(429, 'rate_limited', 'Too many attempts. Please try again in a few minutes.');

// ───────── Customer app (what a salon's customers use; no staff login) ─────────
route({ method: 'POST', path: `${P}/auth/request-otp`, tag: 'customer-app', summary: 'Send a login code to a customer on WhatsApp (3 per phone per 10 minutes)', public: true, customer: 'optional', noTx: true,
  body: z.object({ phone: zPhone }),
  handler: async ({ actor, bid, body, ip }) => {
    if (!await core.rateLimit(`otpip:${bid}:${ip}`, 20, 10 * 60000)) throw tooMany();
    return core.withTx(actor, (ctx) => core.requestLoginOtp(ctx, bid, body));
  } });
route({ method: 'POST', path: `${P}/auth/verify-otp`, tag: 'customer-app', summary: 'Check the code and log the customer in (cookie). New numbers first get needs_profile, then send a name', public: true, customer: 'optional', noTx: true, raw: true,
  body: z.object({ phone: zPhone, code: z.string().min(4).max(8), name: z.string().max(80).optional().nullable(), birthday: z.string().optional().nullable(), consent: z.boolean().optional() }),
  handler: async ({ actor, bid, body, ip }) => {
    if (!await core.rateLimit(`otpverify:${bid}:${ip}`, 30, 10 * 60000)) throw tooMany();
    const r: any = await core.withTx(actor, (ctx) => core.verifyLoginOtp(ctx, bid, body));
    if (r.failed) throw core.badRequest(r.failed);
    if (r.needs_profile) return json({ needs_profile: true });
    return json({ ok: true, is_new: r.is_new }, { 'set-cookie': customerCookie(bid, r.token, r.max_age_s) });
  } });
route({ method: 'POST', path: `${P}/auth/logout`, tag: 'customer-app', summary: 'Log the customer out', public: true, customer: 'optional', noTx: true, raw: true,
  handler: async ({ actor, bid, raw }) => {
    const m = (raw.headers.get('cookie') ?? '').match(new RegExp(`${customerCookieName(bid)}=([^;]+)`));
    if (m) await core.withTx(actor, (ctx) => core.customerLogout(ctx, bid, decodeURIComponent(m[1])));
    return json({ ok: true }, { 'set-cookie': customerCookie(bid, '', 0) });
  } });
route({ method: 'GET', path: `${P}/me`, tag: 'customer-app', summary: 'The logged-in customer: details, card (points, prepaid, packages, membership), visits', public: true, customer: 'required',
  handler: ({ ctx, bid, customer }) => core.customerProfile(ctx, bid, customer!.id) });
route({ method: 'PATCH', path: `${P}/me`, tag: 'customer-app', summary: 'Update name, birthday, anniversary or WhatsApp offers on/off', public: true, customer: 'required',
  body: z.object({ name: z.string().max(80).optional(), birthday: z.string().nullable().optional(), anniversary: z.string().nullable().optional(), whatsapp_consent: z.boolean().optional() }),
  handler: ({ ctx, bid, customer, body }) => core.updateCustomerProfile(ctx, bid, customer!.id, body) });
route({ method: 'GET', path: `${P}/services/:id`, tag: 'customer-app', summary: 'One service with options, add-ons, stylists and the member price', public: true, customer: 'optional',
  handler: ({ ctx, bid, params, customer }) => core.serviceDetail(ctx, bid, params.id, customer?.id ?? null) });
route({ method: 'GET', path: `${P}/staff`, tag: 'customer-app', summary: 'Stylists with photo, level, specialities and rating (shown from 3 ratings)', public: true, customer: 'optional', query: z.object({ item_id: zId.optional(), cart: z.string().max(1000).optional() }),
  handler: ({ ctx, bid, query }) => core.publicStaff(ctx, bid, { item_id: query.item_id, item_ids: query.cart ? core.parseCart(query.cart).map((l) => l.item_id) : undefined }) });
route({ method: 'GET', path: `${P}/availability/days`, tag: 'customer-app', summary: 'Which days of a month have free times for a service', public: true, customer: 'optional', query: slotQuery.extend({ month: zMonth }),
  handler: ({ ctx, bid, query }) => core.availableDays(ctx, bid, withCart(query)) });
route({ method: 'GET', path: `${P}/availability/slots`, tag: 'customer-app', summary: 'Free start times for one day (hours, duration, stylist, clashes, notice and horizon applied)', public: true, customer: 'optional', query: slotQuery.extend({ date: zDate }),
  handler: ({ ctx, bid, query }) => core.slotsForDay(ctx, bid, withCart(query)) });
route({ method: 'POST', path: `${P}/quote`, tag: 'customer-app', summary: 'Price breakdown for a booking: subtotal, member discount, offer code, GST, total', public: true, customer: 'optional',
  body: z.object({ items: z.array(zLine).max(6).optional(), item_id: zId.optional(), variant_id: zId.nullable().optional(), addon_ids: z.array(zId).optional(), offer_code: z.string().nullable().optional() }),
  handler: ({ ctx, bid, body, customer }) => core.quoteBooking(ctx, bid, customer?.id ?? null, body) });
route({ method: 'POST', path: `${P}/bookings`, tag: 'customer-app', summary: 'Book a slot for one or several services (customer login needed). Pay at salon; online payment only when payments.online is on', public: true, customer: 'required',
  body: z.object({ items: z.array(zLine).max(6).optional(), item_id: zId.optional(), variant_id: zId.nullable().optional(), addon_ids: z.array(zId).optional(), staff_id: zId.nullable().optional(), start_at: z.string(), offer_code: z.string().nullable().optional(), payment_method: z.enum(['pay_at_salon', 'online']).optional(), notes: z.string().max(300).nullable().optional() }),
  handler: ({ ctx, bid, body, customer }) => core.createCustomerBooking(ctx, bid, customer!.id, body as any) });
route({ method: 'GET', path: `${P}/bookings`, tag: 'customer-app', summary: 'My appointments: upcoming and past', public: true, customer: 'required',
  handler: ({ ctx, bid, customer }) => core.listCustomerBookings(ctx, bid, customer!.id) });
route({ method: 'POST', path: `${P}/bookings/:id/cancel`, tag: 'customer-app', summary: 'Cancel my appointment (until the salon\'s cancel window)', public: true, customer: 'required',
  handler: ({ ctx, bid, params, customer }) => core.cancelCustomerBooking(ctx, bid, customer!.id, params.id) });
route({ method: 'POST', path: `${P}/bookings/:id/reschedule`, tag: 'customer-app', summary: 'Move my appointment to another free time', public: true, customer: 'required',
  body: z.object({ start_at: z.string(), staff_id: zId.nullable().optional() }),
  handler: ({ ctx, bid, params, body, customer }) => core.rescheduleCustomerBooking(ctx, bid, customer!.id, params.id, body) });
route({ method: 'GET', path: `${P}/bookings/:id/ics`, tag: 'customer-app', summary: 'Calendar file for one appointment', public: true, customer: 'required', raw: true,
  handler: async ({ ctx, bid, params, customer }) => new Response(await core.bookingIcs(ctx, bid, customer!.id, params.id), { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="appointment.ics"' } }) });

// ───────── Agency / owner: templates and colours ─────────
route({ method: 'GET', path: '/ui-templates', tag: 'site', summary: 'Customer-app templates with default colours, presets and preview images', mcp: 'list_ui_templates', handler: async () => listUiTemplates() });
route({ method: 'GET', path: '/businesses/:bid/site/palette', tag: 'site', summary: 'Contrast check of the draft colours (WCAG AA), an auto-fixed palette and the derived tokens', mcp: 'check_site_palette', handler: ({ ctx, bid }) => core.sitePalette(ctx, bid) });
route({ method: 'POST', path: '/businesses/:bid/site/palette/check', tag: 'site', summary: 'Check a set of colours for readability and get an auto-fixed version (nothing saved)', body: z.object({ colors: z.record(z.string(), z.string()) }), handler: ({ ctx, bid, body }) => core.checkColors(ctx, bid, body.colors) });

// ───────── Login with WhatsApp (free: the customer sends "LOGIN 1234", gets a one-tap link back) ─────────
route({ method: 'POST', path: `${P}/auth/whatsapp/start`, tag: 'customer-app', summary: 'Start "Login with WhatsApp": returns a wa.me link with LOGIN code and a poll token', public: true, customer: 'optional', noTx: true,
  handler: async ({ actor, bid, ip }) => {
    if (!await core.rateLimit(`walogin:${bid}:${ip}`, 20, 10 * 60000)) throw tooMany();
    return core.withTx(actor, (ctx) => core.wa.startWhatsAppLogin(ctx, bid));
  } });
route({ method: 'GET', path: `${P}/auth/whatsapp/poll`, tag: 'customer-app', summary: 'Poll a WhatsApp login; logs this browser in (cookie) once the customer has sent the code', public: true, customer: 'optional', noTx: true, raw: true,
  query: z.object({ token: z.string().min(10).max(100) }),
  handler: async ({ actor, bid, query }) => {
    const r: any = await core.withTx(actor, (ctx) => core.wa.pollWhatsAppLogin(ctx, bid, query.token));
    if (r.status !== 'verified') return json({ status: r.status });
    return json({ status: 'verified' }, { 'set-cookie': customerCookie(bid, r.token, r.max_age_s) });
  } });
route({ method: 'GET', path: `${P}/auth/whatsapp/link/:token`, tag: 'customer-app', summary: 'One-tap login link sent on WhatsApp: sets the cookie and opens the app', public: true, customer: 'optional', noTx: true, raw: true,
  handler: async ({ actor, bid, params }) => {
    const site = await core.withTx(actor, (ctx) => core.siteBase(ctx, bid));
    try {
      const r = await core.withTx(actor, (ctx) => core.wa.redeemWhatsAppLink(ctx, bid, params.token));
      return new Response(null, { status: 302, headers: { location: `${site}/`, 'set-cookie': customerCookie(bid, r.token, r.max_age_s) } });
    } catch {
      return new Response(null, { status: 302, headers: { location: `${site}/login?expired=1` } });
    }
  } });
