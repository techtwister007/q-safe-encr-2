import crypto from 'node:crypto';
import { one, q, publicActor, type Actor, type Ctx } from '../context.ts';
import { AppError, badRequest, notFound, unauthorized } from '../errors.ts';
import type { Permission } from '../permissions.ts';
import { hmac, normalizePhone, randomToken, sha256, localDate } from '../util.ts';
import { audit } from './audit.ts';
import { createCustomer } from './customers.ts';
import { customerBalances } from './ledger.ts';
import { enqueueMessage } from './messaging.ts';
import { rateLimit } from './ratelimit.ts';
import { customerLinks } from './urls.ts';

export const OTP_TTL_MS = 5 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_PER_PHONE = { max: 3, windowMs: 10 * 60_000 };
export const CUSTOMER_SESSION_DAYS = 90;

/** What the customer app may do. Services check the customer id themselves; these only open the doors. */
export const CUSTOMER_APP_PERMS: Permission[] = ['catalogue.read', 'customers.read', 'customers.write', 'bookings.read', 'bookings.write', 'billing.write', 'consent.write'];
export const customerActor = (businessId: string): Actor => publicActor(businessId, CUSTOMER_APP_PERMS);

const codeHash = (businessId: string, phone: string, code: string) => hmac(`otp:${businessId}:${phone}:${code}`);
const safeEq = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isDev = () => process.env.NODE_ENV !== 'production';

/**
 * Step 1 of customer login: send a 6-digit code on WhatsApp (through the outbox, as a transactional `login_otp`
 * message). At most 3 codes per phone per 10 minutes. Outside production the code is also logged and returned so
 * the flow can be tried without the WhatsApp system.
 */
export async function requestLoginOtp(ctx: Ctx, businessId: string, input: { phone: string }) {
  const phone = normalizePhone(input.phone);
  if (!phone) throw badRequest('Please enter a valid mobile number');
  const b = await one(ctx, 'SELECT id, status, name FROM businesses WHERE id = $1', [businessId]);
  if (!b) throw notFound('Business');
  if (!await rateLimit(`otp:${businessId}:${phone}`, OTP_PER_PHONE.max, OTP_PER_PHONE.windowMs, ctx.now)) throw new AppError(429, 'rate_limited', 'Too many codes requested. Please wait a few minutes and try again.');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await q(ctx, `UPDATE customer_otps SET consumed_at = $3 WHERE business_id = $1 AND phone = $2 AND consumed_at IS NULL`, [businessId, phone, ctx.now]);
  await q(ctx, 'INSERT INTO customer_otps (business_id, phone, code_hash, expires_at, created_at) VALUES ($1,$2,$3,$4,$5)',
    [businessId, phone, codeHash(businessId, phone, code), new Date(ctx.now.getTime() + OTP_TTL_MS), ctx.now]);
  // no customer_id: the code goes to whoever holds the number, regardless of marketing consent
  const r = await enqueueMessage(ctx, { business_id: businessId, phone, type: 'login_otp', category: 'transactional', data: { code }, send_after: ctx.now });
  if (isDev()) console.log(`[dev] login code for ${phone} at ${b.name}: ${code}`);
  return { sent: r.queued, expires_in: OTP_TTL_MS / 1000, ...(isDev() ? { dev_code: code } : {}) };
}

export interface VerifyInput { phone: string; code: string; name?: string | null; birthday?: string | null; consent?: boolean }

/**
 * Step 2: check the code. Existing customers are logged in (the code is used up). A new number first gets
 * `needs_profile: true` (the code stays valid) and is created once a name is sent. Returns a session token.
 */
export async function verifyLoginOtp(ctx: Ctx, businessId: string, input: VerifyInput) {
  const phone = normalizePhone(input.phone);
  if (!phone) throw badRequest('Please enter a valid mobile number');
  const code = String(input.code ?? '').replace(/\D/g, '');
  const otp = await one(ctx, `SELECT * FROM customer_otps WHERE business_id = $1 AND phone = $2 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [businessId, phone]);
  if (!otp || otp.expires_at <= ctx.now) throw badRequest('This code has expired. Please ask for a new one.');
  if (otp.attempts >= OTP_MAX_ATTEMPTS) throw badRequest('Too many wrong attempts. Please ask for a new code.');
  if (!safeEq(otp.code_hash, codeHash(businessId, phone, code))) {
    // returned, not thrown: a thrown error would roll back the attempt counter
    await q(ctx, 'UPDATE customer_otps SET attempts = attempts + 1 WHERE id = $1', [otp.id]);
    const left = OTP_MAX_ATTEMPTS - otp.attempts - 1;
    return { failed: left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong attempts. Please ask for a new code.' };
  }
  const existing = (await q(ctx, `SELECT id, name FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY last_visit_at DESC NULLS LAST, created_at LIMIT 1`, [businessId, phone]))[0];
  const name = input.name?.trim();
  if (!existing && !name) return { needs_profile: true as const };
  let customerId: string;
  if (existing) customerId = existing.id;
  else {
    const c = await createCustomer(ctx, businessId, { name: name!, phone, birthday: input.birthday || null, source: 'website', consent: input.consent ? 'opted_in' : 'unknown', force: true });
    customerId = c.id;
  }
  if (existing && input.consent) await recordConsent(ctx, businessId, customerId, 'opted_in', 'customer_app');
  await q(ctx, 'UPDATE customer_otps SET consumed_at = $2 WHERE id = $1', [otp.id, ctx.now]);
  const token = randomToken(32);
  await q(ctx, 'INSERT INTO customer_sessions (business_id, customer_id, token_hash, expires_at, created_at, last_seen_at) VALUES ($1,$2,$3,$4,$5,$5)',
    [businessId, customerId, sha256(token), new Date(ctx.now.getTime() + CUSTOMER_SESSION_DAYS * 86400000), ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'customer.login', entity: 'customer', entity_id: customerId, after: { new: !existing } });
  return { token, customer_id: customerId, is_new: !existing, max_age_s: CUSTOMER_SESSION_DAYS * 86400 };
}

async function recordConsent(ctx: Ctx, businessId: string, customerId: string, status: 'opted_in' | 'opted_out', source: string) {
  const c = await one(ctx, 'SELECT whatsapp_consent FROM customers WHERE id = $1 AND business_id = $2', [customerId, businessId]);
  if (!c || c.whatsapp_consent === status) return;
  await q(ctx, 'UPDATE customers SET whatsapp_consent = $2 WHERE id = $1', [customerId, status]);
  await q(ctx, 'INSERT INTO consent_events (business_id, customer_id, status, source, created_at) VALUES ($1,$2,$3,$4,$5)', [businessId, customerId, status, source, ctx.now]);
  if (status === 'opted_out') await q(ctx, `UPDATE message_requests SET status = 'cancelled', status_at = $2 WHERE customer_id = $1 AND status = 'pending' AND category = 'promotional'`, [customerId, ctx.now]);
}

/** The logged-in customer for a session token, or null (unknown, expired or from another business). */
export async function customerFromSession(ctx: Ctx, businessId: string, token: string | null | undefined) {
  if (!token) return null;
  const s = await one(ctx, `SELECT s.id, s.customer_id, s.last_seen_at, c.name, c.phone, c.merged_into FROM customer_sessions s JOIN customers c ON c.id = s.customer_id
    WHERE s.token_hash = $1 AND s.business_id = $2 AND s.expires_at > $3`, [sha256(token), businessId, ctx.now]);
  if (!s) return null;
  if (!s.last_seen_at || ctx.now.getTime() - new Date(s.last_seen_at).getTime() > 3600_000) await q(ctx, 'UPDATE customer_sessions SET last_seen_at = $2 WHERE id = $1', [s.id, ctx.now]);
  let id = s.customer_id as string;
  if (s.merged_into) id = s.merged_into;
  return { id, name: s.name as string, phone: s.phone as string };
}

export async function requireCustomer(ctx: Ctx, businessId: string, token: string | null | undefined) {
  const c = await customerFromSession(ctx, businessId, token);
  if (!c) throw unauthorized('Please log in to continue');
  return c;
}

export async function customerLogout(ctx: Ctx, businessId: string, token: string) {
  await q(ctx, 'DELETE FROM customer_sessions WHERE token_hash = $1 AND business_id = $2', [sha256(token), businessId]);
  return { ok: true };
}

/** Everything the profile screen shows: details, card (points, prepaid, packages, membership), visit history. */
export async function customerProfile(ctx: Ctx, businessId: string, customerId: string) {
  const c = await one(ctx, `SELECT id, name, phone, birthday, anniversary, whatsapp_consent, visits_count, created_at, first_visit_at FROM customers WHERE id = $1 AND business_id = $2`, [customerId, businessId]);
  if (!c) throw notFound('Customer');
  const balances = await customerBalances(ctx, customerId);
  const orders = await q(ctx, `SELECT o.id, o.number, o.created_at, o.total_paise, (SELECT string_agg(l.name, ', ' ORDER BY l.sort) FROM order_lines l WHERE l.order_id = o.id) AS items
    FROM orders o WHERE o.customer_id = $1 AND o.status = 'completed' ORDER BY o.created_at DESC LIMIT 20`, [customerId]);
  const visits = [];
  for (const o of orders) visits.push({ number: o.number, at: o.created_at, total_paise: o.total_paise, items: o.items, bill_url: (await customerLinks(ctx, businessId, customerId, { order_id: o.id })).bill_url });
  const links = await customerLinks(ctx, businessId, customerId);
  return {
    customer: { id: c.id, name: c.name, phone: c.phone, birthday: c.birthday ? localDate(new Date(c.birthday), 'UTC') : null, anniversary: c.anniversary ? localDate(new Date(c.anniversary), 'UTC') : null, whatsapp_consent: c.whatsapp_consent, visits: c.visits_count, member_since: c.first_visit_at ?? c.created_at },
    card: { points: balances.points, points_value_paise: balances.points_value_paise, stamps: balances.stamps, prepaid_paise: balances.prepaid_paise, is_member: balances.is_member, entitlements: balances.entitlements },
    visits, card_url: links.card_url ?? null,
  };
}

export async function updateCustomerProfile(ctx: Ctx, businessId: string, customerId: string, patch: { name?: string; birthday?: string | null; anniversary?: string | null; whatsapp_consent?: boolean }) {
  const c = await one(ctx, 'SELECT id, name FROM customers WHERE id = $1 AND business_id = $2', [customerId, businessId]);
  if (!c) throw notFound('Customer');
  const date = (v: string | null | undefined) => { if (v == null || v === '') return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw badRequest('Use a valid date'); return v; };
  if (patch.name !== undefined && !patch.name.trim()) throw badRequest('Name cannot be empty');
  await q(ctx, `UPDATE customers SET name = coalesce($3, name), birthday = CASE WHEN $4::boolean THEN $5::date ELSE birthday END, anniversary = CASE WHEN $6::boolean THEN $7::date ELSE anniversary END WHERE id = $1 AND business_id = $2`,
    [customerId, businessId, patch.name?.trim() ?? null, patch.birthday !== undefined, date(patch.birthday), patch.anniversary !== undefined, date(patch.anniversary)]);
  if (patch.whatsapp_consent !== undefined) await recordConsent(ctx, businessId, customerId, patch.whatsapp_consent ? 'opted_in' : 'opted_out', 'customer_app');
  await audit(ctx, { business_id: businessId, action: 'customer.self_update', entity: 'customer', entity_id: customerId, after: { fields: Object.keys(patch) } });
  return customerProfile(ctx, businessId, customerId);
}

/** Delete expired codes and sessions (background job). */
export async function cleanupCustomerAuth(ctx: Ctx) {
  const a = await q(ctx, `DELETE FROM customer_otps WHERE expires_at < $1 RETURNING 1`, [new Date(ctx.now.getTime() - 86400000)]);
  const b = await q(ctx, `DELETE FROM customer_sessions WHERE expires_at < $1 RETURNING 1`, [ctx.now]);
  return { otps: a.length, sessions: b.length };
}
