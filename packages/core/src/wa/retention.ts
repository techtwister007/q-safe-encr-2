import crypto from 'node:crypto';
import { one, q, requirePerm, type Ctx } from '../context.ts';
import { AppError, badRequest, conflict } from '../errors.ts';
import { addDays, localDate, signToken } from '../util.ts';
import { audit } from '../services/audit.ts';
import { mark } from '../services/automations.ts';
import { flags } from '../services/flags.ts';
import { customerBalances } from '../services/ledger.ts';
import { openComplaint, submitFeedback } from '../services/operations.ts';
import { customerLinks } from '../services/urls.ts';
import { bookFromChat, findSlots } from './actions.ts';
import { getSession, registerAction, registerNodeHandler, setSession, type ActionContext, type Session } from './bot.ts';
import { conversationFor, windowOpen, type Conversation } from './conversations.ts';
import { requestHandover } from './inbox.ts';
import { BTN } from './library.ts';
import { dateLabel, rupee, whenLabel } from './nlu.ts';
import { numberForBusiness } from './numbers.ts';
import { salonPack } from './packs.ts';
import { queueOutgoing } from './send.ts';

/* ───────────── Personal codes: every discount has a minimum bill (spec §23) ───────────── */

/**
 * A one-use code for one customer (birthday, referral, win-back, welcome…). The minimum bill is the salon's
 * `offers.min_order_paise`, or higher when given; the text always states it.
 */
export async function createPersonalCode(ctx: Ctx, bid: string, input: { customer_id: string; purpose: string; kind: 'flat' | 'percent'; value: number; min_bill_paise?: number; valid_days: number; prefix?: string }) {
  const f = await flags(ctx, bid);
  const min = Math.max(Number(f['offers.min_order_paise'] ?? 50000), input.min_bill_paise ?? 0);
  if (input.purpose === 'welcome') {
    const c = await one(ctx, 'SELECT phone FROM customers WHERE id = $1', [input.customer_id]);
    const had = await one(ctx, `SELECT 1 FROM offers o JOIN customers c ON c.id = o.customer_id WHERE o.business_id = $1 AND o.purpose = 'welcome' AND c.phone = $2`, [bid, c?.phone ?? '']);
    if (had) throw conflict('One welcome code per phone number');
  }
  const code = `${(input.prefix ?? input.purpose).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5)}${crypto.randomInt(10000, 99999)}`;
  const validTo = addDays(localDate(ctx.now), input.valid_days);
  const label = input.kind === 'percent' ? `${input.value}% off` : `${rupee(input.value)} off`;
  const o = await one(ctx, `INSERT INTO offers (business_id, code, name, kind, value, scope, valid_from, valid_to, min_bill_paise, max_uses, active, show_on_site, customer_id, purpose)
    VALUES ($1,$2,$3,$4,$5,'bill',$6,$7,$8,1,true,false,$9,$10) RETURNING *`, [bid, code, `${input.purpose} ${label}`, input.kind, input.value, localDate(ctx.now), validTo, min, input.customer_id, input.purpose]);
  return { offer: o, code, text: `${label} on bills of ${rupee(min)} or more, code ${code}, valid till ${dateLabel(validTo, ctx.now)}` };
}

/* ───────────── Referral programme (spec §9.2) ───────────── */

export async function referralCode(ctx: Ctx, bid: string, customerId: string) {
  const ex = await one(ctx, 'SELECT code FROM referral_codes WHERE business_id = $1 AND customer_id = $2', [bid, customerId]);
  if (ex) return ex.code as string;
  const c = await one(ctx, 'SELECT name FROM customers WHERE id = $1', [customerId]);
  const code = `${String(c?.name ?? 'FRIEND').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) || 'FRIEND'}${crypto.randomInt(100, 999)}`;
  await q(ctx, 'INSERT INTO referral_codes (business_id, customer_id, code, created_at) VALUES ($1,$2,$3,$4)', [bid, customerId, code, ctx.now]);
  return code;
}

/** Invite after a happy rating: one-tap share link that opens the salon's chat with the code. */
export async function sendReferralInvite(ctx: Ctx, conv: Conversation, sendAfter?: Date) {
  const f = await flags(ctx, conv.business_id);
  if (!f['whatsapp.referral'] || !conv.customer_id) return null;
  const code = await referralCode(ctx, conv.business_id, conv.customer_id);
  const n = await numberForBusiness(ctx, conv.business_id);
  const b = await one(ctx, 'SELECT name FROM businesses WHERE id = $1', [conv.business_id]);
  const share = n ? `https://wa.me/${n.display_phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Hi ${b.name}! (ref:ref-${code.toLowerCase()})`)}` : '';
  const reward = rupee(Number(f['referral.reward_paise'] ?? 20000));
  const min = rupee(Number(f['referral.min_bill_paise'] ?? 80000));
  const body = `Gift a friend ${reward} off their first visit and get ${reward} credit yourself (on bills of ${min} or more). Your code: ${code}. Share this link with them: ${share}`;
  return queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'referral_invite', render: { kind: 'text', body }, template: { key: 'referral_invite', data: { business: b.name, reward, code, min_bill: min, share_url: share } }, send_after: sendAfter ?? null });
}

/**
 * A friend wrote in through a referral link ("ref:ref-<code>"): if the number is new to the salon, they get the
 * friend reward as a personal code; the referrer is rewarded after the friend's first paid visit.
 */
export async function attachReferral(ctx: Ctx, conv: Conversation, refCode: string) {
  const bid = conv.business_id;
  const r = await one(ctx, 'SELECT customer_id FROM referral_codes WHERE business_id = $1 AND upper(code) = upper($2)', [bid, refCode]);
  if (!r) return null;
  const f = await flags(ctx, bid);
  const referrer = await one(ctx, 'SELECT id, phone, family_id FROM customers WHERE id = $1', [r.customer_id]);
  const seen = await one(ctx, `SELECT id, visits_count, family_id, created_at FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY created_at LIMIT 1`, [bid, conv.phone]);
  const voidReason = referrer?.phone === conv.phone ? 'same phone' : seen && (seen.visits_count > 0 || new Date(seen.created_at) < new Date(ctx.now.getTime() - 3600_000)) ? 'number already known to the salon' : seen && seen.family_id === referrer?.family_id ? 'family member' : null;
  const month = localDate(ctx.now).slice(0, 7);
  const thisMonth = (await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM referrals WHERE business_id = $1 AND referrer_id = $2 AND to_char(created_at, 'YYYY-MM') = $3`, [bid, r.customer_id, month]))!.n;
  const { ensureCustomer } = await import('./inbound.ts');
  const friendId = await ensureCustomer(ctx, bid, conv, 'referral');
  const reward = Number(f['referral.reward_paise'] ?? 20000);
  if (voidReason || thisMonth >= Number(f['referral.monthly_cap'] ?? 10)) {
    await q(ctx, `INSERT INTO referrals (business_id, referrer_id, friend_id, status, void_reason, reward_paise, created_at) VALUES ($1,$2,$3,'void',$4,$5,$6) ON CONFLICT (business_id, friend_id) DO NOTHING`, [bid, r.customer_id, friendId, voidReason ?? 'monthly cap', reward, ctx.now]);
    return { void: voidReason ?? 'monthly cap' };
  }
  const code = await createPersonalCode(ctx, bid, { customer_id: friendId, purpose: 'referral', kind: 'flat', value: reward, min_bill_paise: Number(f['referral.min_bill_paise'] ?? 80000), valid_days: 60, prefix: 'FRND' });
  await q(ctx, `INSERT INTO referrals (business_id, referrer_id, friend_id, reward_paise, friend_offer_id, created_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (business_id, friend_id) DO NOTHING`, [bid, r.customer_id, friendId, reward, code.offer.id, ctx.now]);
  await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'journey', type: 'service_reply', render: { kind: 'buttons', body: `Welcome! Your friend's gift: ${code.text}.`, buttons: [BTN.book, BTN.prices] } });
  return { code: code.code };
}

/** Referrer reward after the friend's first paid visit (credit as a personal code with the referral minimum). */
export async function rewardReferrals(ctx: Ctx) {
  const rows = await q(ctx, `SELECT r.*, o.id AS order_id FROM referrals r JOIN LATERAL (SELECT id FROM orders WHERE customer_id = r.friend_id AND status = 'completed' AND total_paise > 0 ORDER BY created_at LIMIT 1) o ON true WHERE r.status = 'pending' LIMIT 200`);
  for (const r of rows) {
    const f = await flags(ctx, r.business_id);
    const code = await createPersonalCode(ctx, r.business_id, { customer_id: r.referrer_id, purpose: 'referral', kind: 'flat', value: r.reward_paise, min_bill_paise: Number(f['referral.min_bill_paise'] ?? 80000), valid_days: 90, prefix: 'THANK' });
    await q(ctx, `UPDATE referrals SET status = 'rewarded', rewarded_at = $2, order_id = $3, referrer_offer_id = $4 WHERE id = $1`, [r.id, ctx.now, r.order_id, code.offer.id]);
    const ref = await one(ctx, 'SELECT phone, name FROM customers WHERE id = $1', [r.referrer_id]);
    const friend = await one(ctx, 'SELECT name FROM customers WHERE id = $1', [r.friend_id]);
    if (ref?.phone) {
      const conv = await conversationFor(ctx, r.business_id, ref.phone, null, ref.name);
      const b = await one(ctx, 'SELECT name FROM businesses WHERE id = $1', [r.business_id]);
      await queueOutgoing(ctx, { business_id: r.business_id, conversation: conv, source: 'journey', type: 'referral_reward', render: { kind: 'text', body: `${friend?.name ?? 'Your friend'} just had their first visit. Thank you! Your reward: ${code.text}.` },
        template: { key: 'referral_reward', data: { business: b.name, friend: friend?.name ?? 'Your friend', reward: rupee(r.reward_paise), min_bill: rupee(Number(f['referral.min_bill_paise'] ?? 80000)) } } });
    }
  }
  return { rewarded: rows.length };
}

/* ───────────── Review routing via buttons (spec §24, soft by default) ───────────── */

export async function recordRating(ctx: Ctx, conv: Conversation, orderId: string | null, rating: number, comment: string | null) {
  if (orderId) {
    const token = signToken({ b: conv.business_id, o: orderId, c: conv.customer_id }, 60);
    try { return await submitFeedback(ctx, token, { rating, comment }); } catch (e) {
      if (!(e instanceof AppError && e.code === 'conflict')) throw e;
      if (comment) await q(ctx, `UPDATE feedback SET comment = coalesce(comment || ' ', '') || $2 WHERE order_id = $1`, [orderId, comment]);
      return { thanks: true, rating };
    }
  }
  const fb = await one(ctx, 'INSERT INTO feedback (business_id, customer_id, rating, comment, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING id', [conv.business_id, conv.customer_id, rating, comment, ctx.now]);
  if (rating < Number((await flags(ctx, conv.business_id))['reviews.google_min_rating'] ?? 4)) await openComplaint(ctx, conv.business_id, { customer_id: conv.customer_id, feedback_id: fb.id, description: comment || `Rated ${rating}/5 on WhatsApp`, category: 'service' }, true);
  return { thanks: true, rating };
}

async function googleLink(ctx: Ctx, bid: string) { return (await one(ctx, 'SELECT profile FROM businesses WHERE id = $1', [bid]))?.profile?.google_review_url ?? null; }

async function afterVisitChain(ctx: Ctx, conv: Conversation, orderId: string | null) {
  // inside the window opened by the tap, everything that follows is free (spec §17 Stage 4)
  const f = await flags(ctx, conv.business_id);
  if (!orderId || !conv.customer_id) return;
  const line = await one(ctx, `SELECT l.item_id, i.name, i.revisit_min_days, l.staff_id, s.name AS staff, o.created_at FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN catalogue_items i ON i.id = l.item_id LEFT JOIN staff s ON s.id = l.staff_id
    WHERE l.order_id = $1 AND l.kind = 'service' ORDER BY l.sort LIMIT 1`, [orderId]);
  if (!line) return;
  const pack = await salonPack(ctx, conv.business_id);
  const care = Object.entries(pack.aftercare).find(([k]) => line.name.toLowerCase().includes(k))?.[1];
  if (care && f['journeys.aftercare']) await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'aftercare', render: { kind: 'text', body: `Aftercare for your ${line.name}: ${care}` }, send_after: new Date(ctx.now.getTime() + 5 * 60_000) });
  if (f['journeys.rebook_prompt'] && line.revisit_min_days) {
    const due = addDays(localDate(new Date(line.created_at)), line.revisit_min_days);
    await setSession(ctx, conv, 'idle', { rebook: { item_id: line.item_id, date: due, staff_id: line.staff_id } });
    await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'rebook_prompt', send_after: new Date(ctx.now.getTime() + 10 * 60_000),
      render: { kind: 'buttons', body: `Your next ${line.name} is due around ${dateLabel(due, ctx.now)}. Shall we book it${line.staff ? ` with ${line.staff}` : ''}?`, buttons: [{ id: 'act:rebook_yes', title: 'Yes, book it' }, { id: 'act:rebook_other', title: 'Another time' }] } });
  }
}

registerAction('rate_happy', async ({ ctx, conv, ref }: ActionContext) => {
  await recordRating(ctx, conv, ref, 5, null);
  const link = await googleLink(ctx, conv.business_id);
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'review_link', render: { kind: 'text', body: `Thank you! 😊 It would mean a lot if you shared it on Google${link ? `: ${link}` : '.'}` } });
  const f = await flags(ctx, conv.business_id);
  if (f['reviews.google_reminder'] && link) await setSession(ctx, conv, 'idle', { review_reminder_at: new Date(ctx.now.getTime() + 20 * 3600_000).toISOString() });
  await sendReferralInvite(ctx, conv, new Date(ctx.now.getTime() + 2 * 3600_000));
  await afterVisitChain(ctx, conv, ref);
});
/** What could be better: tap a reason (typing is optional, only for "Something else"). */
const REVIEW_REASONS: Record<string, string> = { wait: 'Waiting time', service: 'The service', staff: 'Staff behaviour', price: 'Price', clean: 'Cleanliness', other: 'Something else' };
const reasonButtons = (keys: string[]) => keys.map((k) => ({ id: `act:review_reason:${k}`, title: REVIEW_REASONS[k] }));
registerAction('rate_ok', async ({ ctx, conv, ref }) => { await setSession(ctx, conv, 'review.ok', { order_id: ref }); await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'service_reply', render: { kind: 'buttons', body: 'Thanks for telling us. What could we do better?', buttons: reasonButtons(['wait', 'price', 'other']) } }); });
registerAction('rate_unhappy', async ({ ctx, conv, ref }) => { await setSession(ctx, conv, 'review.unhappy', { order_id: ref }); await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'service_reply', render: { kind: 'buttons', body: "We're sorry. What went wrong?", buttons: reasonButtons(['wait', 'service', 'other']) } }); });
registerAction('review_reason', async ({ ctx, conv, ref }) => {
  const session = await getSession(ctx, conv);
  if (!session?.node?.startsWith('review.')) return;
  if (ref === 'other' || !ref || !REVIEW_REASONS[ref]) {
    await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'service_reply', render: { kind: 'text', body: 'Please tell us in a few words. The owner reads every message.' } });
    return;
  }
  await finishReview(ctx, conv, session, REVIEW_REASONS[ref]);
});
registerAction('rate', async ({ ctx, conv, ref }) => {
  // bill button "Rate your visit": the same three choices
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'post_visit_feedback_review', ref, render: { kind: 'buttons', body: 'How was your visit today?', buttons: [BTN.loved, BTN.ok, BTN.unhappy] } });
});
registerNodeHandler('review.', async (ctx, conv, session, a) => {
  const comment = a.text.trim().slice(0, 1000);
  if (!comment || a.buttonId) return false;
  return finishReview(ctx, conv, session, comment);
});
async function finishReview(ctx: Ctx, conv: Conversation, session: Session, comment: string) {
  const unhappy = session.node === 'review.unhappy';
  await recordRating(ctx, conv, session.vars?.order_id ?? null, unhappy ? 1 : 3, comment);
  await setSession(ctx, conv, 'idle', {}, { replaceVars: true });
  if (unhappy) await (await import('./calls.ts')).requestCallFor(ctx, conv, 'unhappy', comment.slice(0, 200));
  const f = await flags(ctx, conv.business_id);
  const link = f['reviews.routing'] === 'soft' ? await googleLink(ctx, conv.business_id) : null;
  const body = unhappy ? `Thank you for telling us, and we're sorry. The owner will personally look into this today.${link ? `\n\nYou can also review us on Google: ${link}` : ''}` : `Thank you, we'll work on it!${link ? `\nYou can also review us on Google: ${link}` : ''}`;
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'journey', type: 'service_reply', render: { kind: 'text', body } });
  return true;
}
registerAction('rebook_yes', async ({ ctx, conv }) => {
  const s = await getSession(ctx, conv);
  const r = s?.vars?.rebook;
  if (!r) return;
  const slots = await findSlots(ctx, conv.business_id, { item_id: r.item_id, date: r.date, staff_id: r.staff_id ?? null });
  const pick = slots.slots[0];
  if (!pick) { await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'buttons', body: 'That day is full. Pick another day in a few taps, or we can call you.', buttons: [BTN.book, BTN.callme] } }); return; }
  try { await bookFromChat(ctx, conv, { item_id: r.item_id, start_at: pick.start_at, staff_id: r.staff_id ?? null, mode: 'auto', source: 'whatsapp' }); }
  catch (e) { if (!(e instanceof AppError)) throw e; await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'buttons', body: `${e.message} Pick another time in a few taps, or we can call you.`, buttons: [BTN.book, BTN.callme] } }); }
});
registerAction('rebook_other', async ({ ctx, conv }) => { await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'buttons', body: 'No problem. Book whenever it suits you.', buttons: [BTN.book, BTN.menu] } }); });
registerAction('referral_share', async ({ ctx, conv }) => { await sendReferralInvite(ctx, conv); });
registerAction('membership_info', async ({ ctx, conv }) => { await requestHandover(ctx, conv, 'wants membership details'); await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'text', body: 'Great! The team will share the membership details and can activate it at your next visit.' } }); });
registerAction('keep_one', async ({ ctx, conv }) => { await requestHandover(ctx, conv, 'keep a product ready (replenishment)'); await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'text', body: "Done! We'll keep one ready for your next visit." } }); });
for (const [id, reason] of [['why_price', 'price'], ['why_service', 'service'], ['why_other', 'other']] as const) {
  registerAction(id, async ({ ctx, conv }) => {
    if (conv.customer_id) await q(ctx, `UPDATE customers SET tags = array_append(array_remove(tags, $2), $2) WHERE id = $1`, [conv.customer_id, `left:${reason}`]);
    await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'text', body: reason === 'other' ? 'Thank you. Tell us more if you like (optional); the owner reads every message.' : 'Thank you for telling us. The owner will see this.' } });
  });
}
registerAction('advance_paid', async ({ ctx, conv, ref }) => {
  await requestHandover(ctx, conv, `customer says the advance is paid${ref ? ` (booking ${ref.slice(0, 8)})` : ''}: check UPI and record it`);
  await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'text', body: 'Thank you! We will check and confirm shortly.' } });
});
registerAction('keep_new_stylist', async ({ ctx, conv }) => { await queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'text', body: 'Perfect, see you at the same time!' } }); });

/* ───────────── Waitlist (spec §6.3) ───────────── */

export async function joinWaitlist(ctx: Ctx, conv: Conversation, input: { item_id: string; variant_id?: string | null; date: string; customer_id?: string | null }) {
  const { ensureCustomer } = await import('./inbound.ts');
  const cid = input.customer_id ?? await ensureCustomer(ctx, conv.business_id, conv);
  return one(ctx, `INSERT INTO waitlist (business_id, customer_id, item_id, variant_id, date_from, date_to, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [conv.business_id, cid, input.item_id, input.variant_id ?? null, input.date, addDays(input.date, 3), ctx.now]);
}

/** A cancellation frees a slot: waitlisted customers are told in order; the first to tap gets it. */
export async function processWaitlist(ctx: Ctx) {
  const freed = await q(ctx, `SELECT b.id, b.business_id, l.item_id, l.start_at, b.start_at AS booking_start FROM bookings b JOIN booking_lines l ON l.booking_id = b.id
    WHERE b.status = 'cancelled' AND b.start_at > $1 AND EXISTS (SELECT 1 FROM events e WHERE e.entity_id = b.id::text AND e.type = 'booking.cancelled' AND e.created_at > $2) LIMIT 200`, [ctx.now, new Date(ctx.now.getTime() - 2 * 86400000)]);
  let offered = 0;
  for (const fr of freed) {
    if (!(await mark(ctx, fr.business_id, `waitlist:${fr.id}`))) continue;
    if (!(await flags(ctx, fr.business_id))['whatsapp.waitlist']) continue;
    const biz = await one(ctx, 'SELECT timezone, name FROM businesses WHERE id = $1', [fr.business_id]);
    const day = localDate(new Date(fr.booking_start), biz.timezone);
    const waiting = await q(ctx, `SELECT w.*, c.phone, c.name FROM waitlist w JOIN customers c ON c.id = w.customer_id WHERE w.business_id = $1 AND w.item_id = $2 AND w.status = 'waiting' AND $3::date BETWEEN w.date_from AND w.date_to ORDER BY w.created_at LIMIT 5`, [fr.business_id, fr.item_id, day]);
    for (const wl of waiting) {
      const conv = await conversationFor(ctx, fr.business_id, wl.phone, null, wl.name);
      const item = await one(ctx, 'SELECT name FROM catalogue_items WHERE id = $1', [wl.item_id]);
      await q(ctx, `UPDATE waitlist SET status = 'offered', offered_start_at = $2, offered_at = $3 WHERE id = $1`, [wl.id, fr.booking_start, ctx.now]);
      await queueOutgoing(ctx, { business_id: fr.business_id, conversation: conv, source: 'journey', type: 'waitlist_slot_open', ref: wl.id,
        render: { kind: 'buttons', body: `Good news ${String(wl.name).split(' ')[0]}, ${whenLabel(fr.booking_start, ctx.now, biz.timezone)} just opened up for ${item?.name}. Tap to book it before someone else does.`, buttons: [{ id: 'act:waitlist_take', title: 'Book this slot' }, { id: 'act:waitlist_pass', title: 'No thanks' }] },
        template: { key: 'waitlist_slot_open', data: { business: biz.name, name: wl.name, when: whenLabel(fr.booking_start, ctx.now, biz.timezone), services: item?.name } } });
      offered++;
    }
  }
  return { offered };
}

registerAction('waitlist_take', async ({ ctx, conv, ref }) => {
  const wl = ref ? await one(ctx, `SELECT * FROM waitlist WHERE id = $1 AND business_id = $2 FOR UPDATE`, [ref, conv.business_id]) : null;
  const say = (body: string) => queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: 'service_reply', render: { kind: 'text', body } });
  if (!wl || wl.status !== 'offered') { await say('Sorry, that slot has just been taken. We will keep you on the list.'); return; }
  try {
    const r = await bookFromChat(ctx, conv, { customer_id: wl.customer_id, item_id: wl.item_id, variant_id: wl.variant_id, start_at: new Date(wl.offered_start_at).toISOString(), mode: 'auto', source: 'whatsapp' });
    await q(ctx, `UPDATE waitlist SET status = 'booked', booking_id = $2 WHERE id = $1`, [wl.id, r.booking.id]);
    await q(ctx, `UPDATE waitlist SET status = 'waiting', offered_start_at = NULL WHERE business_id = $1 AND status = 'offered' AND offered_start_at = $2 AND id <> $3`, [wl.business_id, wl.offered_start_at, wl.id]);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    await q(ctx, `UPDATE waitlist SET status = 'waiting', offered_start_at = NULL WHERE id = $1`, [wl.id]);
    await say('Sorry, someone was quicker! We will tell you when the next slot opens.');
  }
});
registerAction('waitlist_pass', async ({ ctx, conv, ref }) => { if (ref) await q(ctx, `UPDATE waitlist SET status = 'waiting', offered_start_at = NULL WHERE id = $1 AND business_id = $2`, [ref, conv.business_id]); });

/* ───────────── Advance by UPI link (spec §17 Stage 2) ───────────── */

/** Bridal, big bookings and customers with 2+ no-shows are asked for an advance by UPI link (no gateway). */
export async function maybeAskAdvance(ctx: Ctx, conv: Conversation, bookingId: string) {
  const bid = conv.business_id;
  const f = await flags(ctx, bid);
  if (!f['journeys.advance_upi']) return null;
  const b = await one(ctx, `SELECT b.*, c.no_show_count, (SELECT string_agg(i.name, ', ') FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id WHERE l.booking_id = b.id) AS services FROM bookings b LEFT JOIN customers c ON c.id = b.customer_id WHERE b.id = $1`, [bookingId]);
  const value = Number(b?.meta?.quote_total_paise ?? 0);
  const bridal = /bridal|bride|wedding/i.test(b?.services ?? '');
  if (!(bridal || value >= Number(f['journeys.advance_threshold_paise'] ?? 500000) || (b?.no_show_count ?? 0) >= 2)) return null;
  const biz = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [bid]);
  const upi = biz?.profile?.upi_id;
  if (!upi) return null;
  const amount = Math.max(50000, Math.round((value * (bridal ? 30 : 20)) / 100 / 100) * 100);
  const link = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(biz.name)}&am=${(amount / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Advance ${bookingId.slice(0, 8)}`)}`;
  return queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'journey', type: 'advance_request', ref: bookingId, send_after: new Date(ctx.now.getTime() + 60_000),
    render: { kind: 'buttons', body: `To hold your ${b.start_at ? whenLabel(b.start_at, ctx.now) : ''} booking please pay an advance of ${rupee(amount)} by UPI to ${upi}: ${link}`, buttons: [{ id: 'act:advance_paid', title: 'I have paid' }, BTN.human] },
    template: { key: 'advance_request', data: { business: biz.name, when: b.start_at ? whenLabel(b.start_at, ctx.now) : 'your', amount: rupee(amount), upi_url: link } } });
}

/* ───────────── Salon-side changes (spec §17 Stage 2) ───────────── */

async function upcomingBookings(ctx: Ctx, bid: string, from: Date, to: Date, staffId?: string | null) {
  return q(ctx, `SELECT DISTINCT b.id, b.start_at, c.id AS customer_id, c.name, c.phone FROM bookings b JOIN customers c ON c.id = b.customer_id JOIN booking_lines l ON l.booking_id = b.id
    WHERE b.business_id = $1 AND b.status = 'confirmed' AND b.start_at >= $2 AND b.start_at < $3 AND c.phone IS NOT NULL ${staffId ? 'AND l.staff_id = $4' : ''} ORDER BY b.start_at`, staffId ? [bid, from, to, staffId] : [bid, from, to]);
}

/** "Running 20 minutes late, sorry!" to the next customers (cuts walk-outs). */
export async function salonRunningLate(ctx: Ctx, bid: string, input: { minutes: number; staff_id?: string | null; hours_ahead?: number }) {
  requirePerm(ctx, bid, 'bookings.write');
  const list = await upcomingBookings(ctx, bid, ctx.now, new Date(ctx.now.getTime() + (input.hours_ahead ?? 2) * 3600_000), input.staff_id);
  const b = await one(ctx, 'SELECT name, timezone FROM businesses WHERE id = $1', [bid]);
  for (const x of list) {
    const conv = await conversationFor(ctx, bid, x.phone, null, x.name);
    const time = whenLabel(x.start_at, ctx.now, b.timezone);
    await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'staff', type: 'running_late_notice', ref: x.id,
      render: { kind: 'buttons', body: `Sorry ${String(x.name).split(' ')[0]}, we are running about ${input.minutes} minutes late today. Your ${time} slot will start a little later.`, buttons: [BTN.reschedule, BTN.confirm] },
      template: { key: 'running_late_notice', data: { business: b.name, name: x.name, minutes: input.minutes, time } } });
  }
  await audit(ctx, { business_id: bid, action: 'wa.running_late', entity: 'business', entity_id: bid, after: { minutes: input.minutes, told: list.length } });
  return { told: list.length };
}

/** Stylist on leave or salon closed: affected customers get options (keep the time with someone else, or reschedule). */
export async function salonDisruption(ctx: Ctx, bid: string, input: { date: string; staff_id?: string | null; reason?: string | null; closure?: boolean }) {
  requirePerm(ctx, bid, 'bookings.write');
  const b = await one(ctx, 'SELECT name, timezone FROM businesses WHERE id = $1', [bid]);
  const { zonedTime } = await import('../util.ts');
  const list = await upcomingBookings(ctx, bid, zonedTime(input.date, '00:00', b.timezone), zonedTime(addDays(input.date, 1), '00:00', b.timezone), input.closure ? null : input.staff_id);
  const staff = input.staff_id ? await one(ctx, 'SELECT name FROM staff WHERE id = $1', [input.staff_id]) : null;
  for (const x of list) {
    const conv = await conversationFor(ctx, bid, x.phone, null, x.name);
    const time = whenLabel(x.start_at, ctx.now, b.timezone);
    let other: string | null = null;
    if (!input.closure && input.staff_id) {
      const alt = await one(ctx, `SELECT s.name FROM staff s WHERE s.business_id = $1 AND s.active AND s.id <> $2 AND NOT EXISTS (SELECT 1 FROM booking_lines l JOIN bookings bb ON bb.id = l.booking_id WHERE l.staff_id = s.id AND bb.status = 'confirmed' AND l.start_at = $3) ORDER BY s.sort LIMIT 1`, [bid, input.staff_id, x.start_at]);
      other = alt?.name ?? null;
    }
    const message = input.closure
      ? `Sorry, the salon is closed on ${dateLabel(input.date, ctx.now)}${input.reason ? ` (${input.reason})` : ''}. Please pick another time for your ${time} appointment.`
      : `${staff?.name ?? 'Your stylist'} is unavailable for your ${time} appointment.${other ? ` Keep the time with ${other}, or pick another slot?` : ' Please pick another slot.'}`;
    await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'staff', type: 'disruption_notice', ref: x.id,
      render: { kind: 'buttons', body: message, buttons: other ? [{ id: 'act:keep_new_stylist', title: 'Keep the time' }, BTN.reschedule] : [BTN.reschedule, BTN.cancel] },
      template: { key: 'disruption_notice', data: { business: b.name, message } } });
  }
  await audit(ctx, { business_id: bid, action: 'wa.disruption', entity: 'business', entity_id: bid, after: { ...input, told: list.length } });
  return { told: list.length };
}

/* ───────────── Lifecycle journeys (spec §9.1, §17) ───────────── */

/**
 * Daily journeys (idempotent per customer and period): service prep, retail replenishment, loyalty milestones,
 * membership upsell, win-back at 60 days and the 90-day "what could we do better" survey, Google review reminder,
 * "did we make it right?" after a resolved complaint, referral rewards, waitlist offers.
 */
export async function runJourneys(ctx: Ctx, businessId?: string) {
  const out: Record<string, number> = {};
  const inc = (k: string) => { out[k] = (out[k] ?? 0) + 1; };
  const bizs = businessId ? [{ id: businessId }] : await q(ctx, `SELECT id FROM businesses WHERE status = 'active'`);
  for (const { id: bid } of bizs) {
    const f = await flags(ctx, bid);
    const biz = await one(ctx, 'SELECT name, timezone FROM businesses WHERE id = $1', [bid]);
    const pack = await salonPack(ctx, bid);
    const send = async (c: { phone: string; name: string }, type: string, body: string, data: Record<string, unknown>, buttons?: { id: string; title: string }[], marketing?: boolean) => {
      const conv = await conversationFor(ctx, bid, c.phone, null, c.name);
      await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'journey', type, marketing, render: buttons ? { kind: 'buttons', body, buttons } : { kind: 'text', body }, template: { key: type, data: { business: biz.name, name: c.name, ...data } } });
      inc(type);
    };
    // prep: e.g. patch test 48 h before colour
    if (f['journeys.prep_messages'] && Object.keys(pack.prep).length) {
      const rows = await q(ctx, `SELECT b.id, b.start_at, c.name, c.phone, i.name AS service FROM bookings b JOIN customers c ON c.id = b.customer_id JOIN booking_lines l ON l.booking_id = b.id JOIN catalogue_items i ON i.id = l.item_id
        WHERE b.business_id = $1 AND b.status = 'confirmed' AND b.start_at BETWEEN $2 AND $3 AND c.phone IS NOT NULL`, [bid, new Date(ctx.now.getTime() + 40 * 3600_000), new Date(ctx.now.getTime() + 52 * 3600_000)]);
      for (const r of rows) {
        const note = Object.entries(pack.prep).find(([k]) => r.service.toLowerCase().includes(k))?.[1];
        if (!note || !(await mark(ctx, bid, `prep:${r.id}`))) continue;
        await send(r, 'prep_message', `Before your ${r.service} on ${whenLabel(r.start_at, ctx.now, biz.timezone)}: ${note}`, { service: r.service, when: whenLabel(r.start_at, ctx.now, biz.timezone), note });
      }
    }
    // retail replenishment ~45 days after buying a product
    if (f['journeys.replenishment']) {
      const rows = await q(ctx, `SELECT DISTINCT ON (o.customer_id, l.item_id) o.customer_id, l.item_id, l.name AS product, c.name, c.phone FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN customers c ON c.id = o.customer_id
        WHERE o.business_id = $1 AND o.status = 'completed' AND l.kind = 'product' AND o.created_at BETWEEN $2 AND $3 AND c.phone IS NOT NULL`, [bid, new Date(ctx.now.getTime() - 46 * 86400000), new Date(ctx.now.getTime() - 45 * 86400000)]);
      for (const r of rows) if (await mark(ctx, bid, `replenish:${r.customer_id}:${r.item_id}:${localDate(ctx.now).slice(0, 7)}`)) await send(r, 'replenishment', `Running low on ${r.product}? We can keep one ready for your next visit.`, { product: r.product }, [{ id: 'act:keep_one', title: 'Keep one for me' }, BTN.stop], true);
    }
    // loyalty milestone: within 50 points of the redeem threshold
    const rule = f['loyalty.rule'];
    if (f['journeys.loyalty_milestone'] && f['loyalty.enabled'] && rule?.type === 'percent') {
      const rows = await q(ctx, `SELECT c.id, c.name, c.phone, sum(le.delta)::int AS points FROM customers c JOIN ledger_entries le ON le.customer_id = c.id AND le.kind = 'points'
        WHERE c.business_id = $1 AND c.phone IS NOT NULL AND c.merged_into IS NULL GROUP BY 1,2,3 HAVING sum(le.delta) BETWEEN $2 AND $3`, [bid, Math.max(1, rule.min_redeem_points - 50), rule.min_redeem_points - 1]);
      for (const r of rows) {
        if (!(await mark(ctx, bid, `loyalty:${r.id}:${localDate(ctx.now).slice(0, 7)}`))) continue;
        const left = rule.min_redeem_points - r.points;
        await send(r, 'loyalty_milestone', `${r.name.split(' ')[0]}, you are only ${left} points away from ${rupee(rule.min_redeem_points * rule.point_value_paise)} off. Book your next visit!`, { points_left: left, reward: `${rupee(rule.min_redeem_points * rule.point_value_paise)} off`, book_url: '' }, [BTN.book, BTN.stop], true);
      }
    }
    // membership upsell: 3rd visit in 60 days, not a member, showing actual savings
    if (f['journeys.membership_upsell'] && f['memberships.enabled']) {
      const m = await one(ctx, `SELECT id, name, price_paise, member_benefits FROM stored_value_products WHERE business_id = $1 AND type = 'membership' AND active ORDER BY price_paise LIMIT 1`, [bid]);
      if (m) {
        const rows = await q(ctx, `SELECT c.id, c.name, c.phone, count(*)::int AS visits, sum(o.total_paise)::bigint AS spent FROM orders o JOIN customers c ON c.id = o.customer_id
          WHERE o.business_id = $1 AND o.status = 'completed' AND o.created_at > $2 AND c.phone IS NOT NULL GROUP BY 1,2,3 HAVING count(*) >= 3`, [bid, new Date(ctx.now.getTime() - 60 * 86400000)]);
        for (const r of rows) {
          const bal = await customerBalances(ctx, r.id);
          if (bal.is_member || !(await mark(ctx, bid, `upsell:${r.id}:${Math.floor(ctx.now.getTime() / (90 * 86400000))}`))) continue;
          const bps = Math.max(...((m.member_benefits?.category_discounts ?? []).map((d: any) => d.bps) as number[]), 1000);
          const savings = Math.round((Number(r.spent) * bps) / 10000);
          if (savings < 10000) continue;
          await send(r, 'membership_upsell', `${r.name.split(' ')[0]}, with ${m.name} you would have saved ${rupee(savings)} on your last ${r.visits} visits. Want the details?`, { membership: m.name, savings: rupee(savings), visits: r.visits }, [{ id: 'act:membership_info', title: 'Show me' }, BTN.stop], true);
        }
      }
    }
    // win-back at 60 days, survey at 90
    if (f['journeys.win_back']) {
      for (const [days, type] of [[60, 'win_back'], [90, 'win_back_survey']] as const) {
        const rows = await q(ctx, `SELECT id, name, phone FROM customers WHERE business_id = $1 AND merged_into IS NULL AND phone IS NOT NULL AND visits_count > 0 AND last_visit_at BETWEEN $2 AND $3`, [bid, new Date(ctx.now.getTime() - (days + 1) * 86400000), new Date(ctx.now.getTime() - days * 86400000)]);
        for (const r of rows) {
          if (!(await mark(ctx, bid, `${type}:${r.id}:${days}`))) continue;
          if (type === 'win_back') await send(r, 'win_back', `We miss you, ${r.name.split(' ')[0]}! It has been a while. Come back for your favourite service.`, { message: 'It has been a while. Come back for your favourite service.', book_url: '' }, [BTN.book, BTN.stop], true);
          else await send(r, 'win_back_survey', `We miss you, ${r.name.split(' ')[0]}. Was there anything we could do better? Your answer goes straight to the owner.`, {}, [{ id: 'act:why_price', title: 'Price' }, { id: 'act:why_service', title: 'Service' }, { id: 'act:why_other', title: 'Other reason' }], true);
        }
      }
    }
    // one gentle Google reminder, inside the window only (free)
    const reminders = await q(ctx, `SELECT s.conversation_id FROM wa.bot_sessions s WHERE s.business_id = $1 AND (s.vars->>'review_reminder_at')::timestamptz <= $2`, [bid, ctx.now]);
    for (const r of reminders) {
      await q(ctx, `UPDATE wa.bot_sessions SET vars = vars - 'review_reminder_at' WHERE conversation_id = $1`, [r.conversation_id]);
      const conv = (await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE id = $1', [r.conversation_id]))!;
      const link = (await one(ctx, 'SELECT profile FROM businesses WHERE id = $1', [bid]))?.profile?.google_review_url;
      if (windowOpen(conv, ctx.now) && link) { await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'journey', type: 'review_reminder', render: { kind: 'text', body: `If you have a minute, a Google review helps us a lot: ${link}` } }); inc('review_reminder'); }
    }
    // after a complaint is resolved: "Are you happy with how we handled it?"
    const resolved = await q(ctx, `SELECT k.id, c.phone, c.name FROM complaints k JOIN customers c ON c.id = k.customer_id WHERE k.business_id = $1 AND k.status = 'resolved' AND k.resolved_at BETWEEN $2 AND $3 AND c.phone IS NOT NULL`, [bid, new Date(ctx.now.getTime() - 2 * 86400000), new Date(ctx.now.getTime() - 30 * 60_000)]);
    for (const k of resolved) {
      if (!(await mark(ctx, bid, `complaint_followup:${k.id}`))) continue;
      const conv = await conversationFor(ctx, bid, k.phone, null, k.name);
      if (!windowOpen(conv, ctx.now)) continue;
      await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'journey', type: 'service_reply', render: { kind: 'buttons', body: 'Are you happy with how we handled it?', buttons: [{ id: 'act:rate_happy', title: 'Yes, thank you' }, { id: 'act:rate_unhappy', title: 'Not really' }] } });
      inc('complaint_followup');
    }
  }
  const rew = await rewardReferrals(ctx);
  if (rew.rewarded) out.referral_rewards = rew.rewarded;
  const wl = await processWaitlist(ctx);
  if (wl.offered) out.waitlist_offered = wl.offered;
  return out;
}

export { requestHandover };
