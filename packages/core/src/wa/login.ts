import crypto from 'node:crypto';
import { one, q, type Ctx } from '../context.ts';
import { AppError, badRequest } from '../errors.ts';
import { randomToken, sha256 } from '../util.ts';
import { audit } from '../services/audit.ts';
import { CUSTOMER_SESSION_DAYS } from '../services/customerAuth.ts';
import { flags } from '../services/flags.ts';
import { siteBase } from '../services/urls.ts';
import { type Conversation } from './conversations.ts';
import { ensureCustomer } from './inbound.ts';
import { numberForBusiness } from './numbers.ts';
import { queueOutgoing } from './send.ts';

/**
 * "Login with WhatsApp" (spec §21.3): the app's button opens WhatsApp with "LOGIN 4821" pre-filled; the customer
 * sends it (free, and it proves the number), and gets a one-tap login link back inside the window (free). The app
 * that started it also logs in by polling. Paid authentication OTPs stay as the fallback.
 */
const TTL_MS = 10 * 60_000;

export async function startWhatsAppLogin(ctx: Ctx, bid: string) {
  if (!(await flags(ctx, bid))['whatsapp.login_with_whatsapp']) throw badRequest('Login with WhatsApp is off for this salon; use the code login');
  const n = await numberForBusiness(ctx, bid);
  if (!n) throw badRequest('WhatsApp is not connected yet; use the code login');
  let code = '';
  for (let i = 0; i < 10; i++) {
    code = String(crypto.randomInt(1000, 10000));
    if (!(await one(ctx, `SELECT 1 FROM wa.login_intents WHERE business_id = $1 AND code = $2 AND status = 'waiting' AND expires_at > $3`, [bid, code, ctx.now]))) break;
  }
  const poll = randomToken(24);
  await q(ctx, `INSERT INTO wa.login_intents (business_id, code, poll_hash, expires_at, created_at) VALUES ($1,$2,$3,$4,$5)`, [bid, code, sha256(poll), new Date(ctx.now.getTime() + TTL_MS), ctx.now]);
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
  // Mode A: name the salon in the text so the shared number knows which salon it is for
  const text = n.mode === 'A' ? `LOGIN ${code} ${b?.name}` : `LOGIN ${code}`;
  return { code, poll_token: poll, expires_in: TTL_MS / 1000, wa_link: `https://wa.me/${n.display_phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}` };
}

export const LOGIN_RE = /^\s*login\s*(\d{4})\b/i;

/** Inbound "LOGIN 4821": verify the intent for this phone and reply with the one-tap link. */
export async function handleLoginMessage(ctx: Ctx, conv: Conversation, code: string) {
  const intent = await one(ctx, `SELECT * FROM wa.login_intents WHERE business_id = $1 AND code = $2 AND status = 'waiting' AND expires_at > $3 FOR UPDATE`, [conv.business_id, code, ctx.now]);
  if (!intent) {
    await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'text', body: 'That login code has expired. Open the app and tap "Login with WhatsApp" again.' } });
    return false;
  }
  const cid = await ensureCustomer(ctx, conv.business_id, conv, 'website');
  const link = randomToken(24);
  await q(ctx, `UPDATE wa.login_intents SET status = 'verified', phone = $2, customer_id = $3, link_hash = $4 WHERE id = $1`, [intent.id, conv.phone, cid, sha256(link)]);
  const site = await siteBase(ctx, conv.business_id);
  const url = `${new URL(site).origin}/api/v1/public/${conv.business_id}/auth/whatsapp/link/${link}`;
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'text', body: `Tap to log in: ${url}\nThe app you started from logs in by itself too. Didn't ask for this? Ignore this message.` } });
  return true;
}

async function newSession(ctx: Ctx, bid: string, customerId: string) {
  const token = randomToken(32);
  await q(ctx, 'INSERT INTO customer_sessions (business_id, customer_id, token_hash, expires_at, created_at, last_seen_at) VALUES ($1,$2,$3,$4,$5,$5)',
    [bid, customerId, sha256(token), new Date(ctx.now.getTime() + CUSTOMER_SESSION_DAYS * 86400000), ctx.now]);
  await audit(ctx, { business_id: bid, action: 'customer.login', entity: 'customer', entity_id: customerId, after: { via: 'whatsapp' } });
  return { token, customer_id: customerId, max_age_s: CUSTOMER_SESSION_DAYS * 86400 };
}

/** The app that started the login polls until the customer has sent the code. */
export async function pollWhatsAppLogin(ctx: Ctx, bid: string, pollToken: string) {
  const i = await one(ctx, `SELECT * FROM wa.login_intents WHERE business_id = $1 AND poll_hash = $2 FOR UPDATE`, [bid, sha256(pollToken)]);
  if (!i || i.expires_at <= ctx.now) return { status: 'expired' as const };
  if (i.status === 'waiting') return { status: 'waiting' as const };
  if (i.status === 'used') return { status: 'used' as const };
  await q(ctx, `UPDATE wa.login_intents SET status = 'used' WHERE id = $1`, [i.id]);
  return { status: 'verified' as const, ...(await newSession(ctx, bid, i.customer_id)) };
}

/** The one-tap link from WhatsApp (works once, within 10 minutes). */
export async function redeemWhatsAppLink(ctx: Ctx, bid: string, linkToken: string) {
  const i = await one(ctx, `SELECT * FROM wa.login_intents WHERE business_id = $1 AND link_hash = $2 FOR UPDATE`, [bid, sha256(linkToken)]);
  if (!i || i.expires_at <= ctx.now || i.status !== 'verified') throw new AppError(400, 'link_expired', 'This login link has expired or was already used. Please log in again.');
  await q(ctx, `UPDATE wa.login_intents SET status = 'used' WHERE id = $1`, [i.id]);
  return newSession(ctx, bid, i.customer_id);
}
