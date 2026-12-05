import { one, q, requirePerm, type Ctx } from '../context.ts';
import { AppError, badRequest, notFound } from '../errors.ts';
import { localDate, localTime } from '../util.ts';
import { confirmBooking, setBookingStatus } from '../services/bookings.ts';
import { flags } from '../services/flags.ts';
import { audit } from '../services/audit.ts';
import { bookableServices, bookFromChat, cancelFromChat, cardSummary, findSlots, hoursInfo, leadFromChat, offersList, priceText, rescheduleFromChat, upcomingFor } from './actions.ts';
import { type Conversation } from './conversations.ts';
import { ensureCustomer } from './inbound.ts';
import { alertOwner, requestHandover } from './inbox.ts';
import { llm, type ChatMessage, type ToolDef } from './llm.ts';
import { isInappropriate, maskPhones, matchServices, mustHandOver, whenLabel } from './nlu.ts';
import { salonPack } from './packs.ts';
import { queueOutgoing } from './send.ts';

/** The AI receptionist's tools: it never states a price, slot, balance or policy from memory (spec §6.8). */
export const AI_TOOLS: ToolDef[] = [
  { name: 'get_menu', description: 'Services with live prices and durations. Optional query narrows the list.', parameters: { type: 'object', properties: { query: { type: 'string' } } } },
  { name: 'get_offers', description: 'Active offers with their minimum bill', parameters: { type: 'object', properties: {} } },
  { name: 'get_hours', description: 'Opening hours, address and map link', parameters: { type: 'object', properties: {} } },
  { name: 'find_slots', description: 'Free times for a service (id from get_menu) on a date (YYYY-MM-DD); returns the next open day if that day is full', parameters: { type: 'object', properties: { item_id: { type: 'string' }, variant_id: { type: 'string' }, date: { type: 'string' }, staff_id: { type: 'string' }, time: { type: 'string' }, part: { type: 'string' } }, required: ['item_id', 'date'] } },
  { name: 'create_booking', description: 'Book a service at a start_at from find_slots. The salon booking mode decides whether it is confirmed or proposed to reception', parameters: { type: 'object', properties: { item_id: { type: 'string' }, variant_id: { type: 'string' }, start_at: { type: 'string' }, staff_id: { type: 'string' } }, required: ['item_id', 'start_at'] } },
  { name: 'reschedule_booking', description: 'Move one of the customer\'s appointments to a free start_at', parameters: { type: 'object', properties: { booking_id: { type: 'string' }, start_at: { type: 'string' } }, required: ['booking_id', 'start_at'] } },
  { name: 'cancel_booking', description: 'Cancel one of the customer\'s appointments (salon cancellation policy applies)', parameters: { type: 'object', properties: { booking_id: { type: 'string' } }, required: ['booking_id'] } },
  { name: 'get_card', description: 'The customer\'s points, prepaid balance, sessions and membership', parameters: { type: 'object', properties: {} } },
  { name: 'my_appointments', description: 'The customer\'s upcoming appointments', parameters: { type: 'object', properties: {} } },
  { name: 'create_lead', description: 'Record an enquiry the team should follow up', parameters: { type: 'object', properties: { interest: { type: 'string' }, notes: { type: 'string' } } } },
  { name: 'handover', description: 'Hand the chat to a person. Use when unsure, for complaints, refunds, discounts, medical questions', parameters: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] } },
];

async function systemPrompt(ctx: Ctx, conv: Conversation) {
  const b = await one<{ name: string; timezone: string; profile: any }>(ctx, 'SELECT name, timezone, profile FROM businesses WHERE id = $1', [conv.business_id]);
  const f = await flags(ctx, conv.business_id);
  const pack = await salonPack(ctx, conv.business_id);
  const mode = pack.force_booking_mode ?? f['whatsapp.ai_booking_mode'];
  return [
    `You are the WhatsApp receptionist of ${b!.name}, a salon (${pack.types.join(', ')}). Tone: ${pack.tone ?? f['whatsapp.tone']}. Reply in the customer's language (English, Hindi or Hinglish); in Hindi use gender-neutral forms.`,
    `TODAY: ${localDate(ctx.now, b!.timezone)} NOW: ${ctx.now.toISOString()} TZ: ${b!.timezone} LOCAL_TIME: ${localTime(ctx.now, b!.timezone)}`,
    'Never state a price, time slot, balance, offer or policy from memory: call a tool and answer from its result. "From" prices are a range with the final price after a quick look.',
    `Every discount needs a minimum bill of ${Math.round(Number(f['offers.min_order_paise']) / 100)} rupees or the offer's own minimum; never promise an offer below it.`,
    `Booking mode: ${mode}. ${mode === 'off' ? 'Collect the service and preferred time, then hand over.' : 'Find slots, confirm the customer\'s choice, then create_booking.'}`,
    'Hand over (handover tool) for complaints or angry tone, refunds or money disputes, discount bargaining, skin/allergy/medical questions, and whenever unsure. Keep replies short: 1–3 sentences.',
    ...pack.rules,
  ].join('\n');
}

/** Monthly AI spend so far vs the salon's cap (falls back to buttons when reached). */
export async function aiBudgetLeft(ctx: Ctx, bid: string) {
  const month = localDate(ctx.now).slice(0, 7);
  const used = (await one<{ c: number }>(ctx, 'SELECT cost_paise AS c FROM wa.ai_usage WHERE business_id = $1 AND month = $2', [bid, month]))?.c ?? 0;
  const cap = Number((await flags(ctx, bid))['whatsapp.ai_monthly_cap_paise'] ?? 0);
  return { used_paise: used, cap_paise: cap, left_paise: cap > 0 ? cap - used : Infinity };
}

async function recordUsage(ctx: Ctx, bid: string, usage: { input_tokens: number; output_tokens: number }) {
  const inP = Number(process.env.XAI_PRICE_IN_PAISE_PER_MTOK ?? 2000), outP = Number(process.env.XAI_PRICE_OUT_PAISE_PER_MTOK ?? 4000);
  const cost = Math.ceil((usage.input_tokens * inP + usage.output_tokens * outP) / 1_000_000);
  await q(ctx, `INSERT INTO wa.ai_usage (business_id, month, calls, input_tokens, output_tokens, cost_paise) VALUES ($1,$2,1,$3,$4,$5)
    ON CONFLICT (business_id, month) DO UPDATE SET calls = wa.ai_usage.calls + 1, input_tokens = wa.ai_usage.input_tokens + $3, output_tokens = wa.ai_usage.output_tokens + $4, cost_paise = wa.ai_usage.cost_paise + $5`,
    [bid, localDate(ctx.now).slice(0, 7), usage.input_tokens, usage.output_tokens, cost]);
}

async function runTool(ctx: Ctx, conv: Conversation, name: string, args: any): Promise<any> {
  const bid = conv.business_id;
  const f = await flags(ctx, bid);
  try {
    switch (name) {
      case 'get_menu': {
        const items = await bookableServices(ctx, bid);
        const found = args.query ? matchServices(String(args.query), items, 8) : [];
        const list = (found.length ? found : items).slice(0, 25);
        return { items: list.map((i: any) => ({ id: i.id, item_id: i.item_id, variant_id: i.variant_id, name: i.name, price: priceText(i), price_paise: i.price_paise, duration_min: i.duration_min, category: i.category })) };
      }
      case 'get_offers': return { offers: await offersList(ctx, bid) };
      case 'get_hours': return await hoursInfo(ctx, bid);
      case 'find_slots': { const [item, variant] = String(args.item_id).split(':'); return await findSlots(ctx, bid, { item_id: item, variant_id: args.variant_id ?? variant ?? null, date: args.date, staff_id: args.staff_id ?? null }); }
      case 'create_booking': {
        const pack = await salonPack(ctx, bid);
        const mode = pack.force_booking_mode ?? f['whatsapp.ai_booking_mode'];
        if (mode === 'off') return { error: 'booking_off', message: 'booking needs a person' };
        const [item, variant] = String(args.item_id).split(':');
        const r = await bookFromChat(ctx, conv, { item_id: item, variant_id: args.variant_id ?? variant ?? null, start_at: args.start_at, staff_id: args.staff_id ?? null, mode, source: 'ai' });
        return { booking_id: r.booking.id, mode: r.mode, when: whenLabel(r.booking.start_at!, ctx.now), service: r.booking.services };
      }
      case 'reschedule_booking': { const b = await rescheduleFromChat(ctx, conv, args.booking_id, args.start_at); return { booking_id: b.id, when: whenLabel(b.start_at!, ctx.now) }; }
      case 'cancel_booking': { await cancelFromChat(ctx, conv, args.booking_id); return { cancelled: true }; }
      case 'get_card': {
        if (!conv.customer_id) return { text: 'no card yet (first visit)' };
        return { text: (await cardSummary(ctx, conv.customer_id)).text };
      }
      case 'my_appointments': return { upcoming: conv.customer_id ? await upcomingFor(ctx, bid, conv.customer_id) : [] };
      case 'create_lead': { const l = await leadFromChat(ctx, conv, { interest: args.interest ?? null, notes: args.notes ?? null }); return { lead_id: l.id }; }
      case 'handover': { await requestHandover(ctx, conv, String(args.reason ?? 'AI unsure')); await reviewQueue(ctx, conv, `handover: ${args.reason}`); return { handed_over: true }; }
      default: return { error: 'unknown_tool', message: `No tool ${name}` };
    }
  } catch (e) {
    return { error: e instanceof AppError ? e.code : 'failed', message: (e as Error).message };
  }
}

export async function reviewQueue(ctx: Ctx, conv: Conversation, reason: string) {
  await q(ctx, `INSERT INTO wa.ai_reviews (business_id, conversation_id, reason, created_at) VALUES ($1,$2,$3,$4)`, [conv.business_id, conv.id, reason.slice(0, 300), ctx.now]);
}

/**
 * Answer a free-text message with the AI receptionist. Returns false when the AI is off, over budget or failed,
 * so the caller falls back to the button bot.
 */
export async function aiReply(ctx: Ctx, conv: Conversation, text: string): Promise<boolean> {
  const bid = conv.business_id;
  const f = await flags(ctx, bid);
  if (!f['whatsapp.ai']) return false;
  const pack = await salonPack(ctx, bid);
  const cust = conv.customer_id ? await one(ctx, 'SELECT tags FROM customers WHERE id = $1', [conv.customer_id]) : null;
  if (f['whatsapp.ai_handover_vip'] && cust?.tags?.includes('vip')) { await requestHandover(ctx, conv, 'VIP customer', { alert_owner: false }); return true; }
  if (isInappropriate(text)) {
    await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'ai', type: 'block_notice', render: { kind: 'text', body: 'This is a professional salon. We cannot help with this request.' } });
    await q(ctx, 'UPDATE wa.conversations SET blocked = true, labels = array_append(labels, \'blocked_inappropriate\') WHERE id = $1', [conv.id]);
    await alertOwner(ctx, conv, `Chat ${conv.name ?? ''} was blocked after an inappropriate message`, `blocked:${conv.id}`);
    return true;
  }
  const hand = mustHandOver(text, { clinic: pack.clinic });
  if (hand) {
    await requestHandover(ctx, conv, hand, { alert_owner: /complaint|refund/.test(hand) });
    await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'ai', type: 'service_reply', render: { kind: 'text', body: /complaint/.test(hand) ? "I'm sorry to hear that. I've passed this to the owner, who will personally get back to you today." : "I've asked a team member to help you with this. They'll reply here shortly." } });
    await reviewQueue(ctx, conv, hand);
    return true;
  }
  const budget = await aiBudgetLeft(ctx, bid);
  if (budget.left_paise <= 0) return false;
  const session = await one(ctx, 'SELECT vars FROM wa.bot_sessions WHERE conversation_id = $1', [conv.id]);
  const history: ChatMessage[] = (session?.vars?.ai_history ?? []).slice(-16);
  const messages: ChatMessage[] = [{ role: 'system', content: await systemPrompt(ctx, conv) }, ...history, { role: 'user', content: maskPhones(text) }];
  const toolsUsed: string[] = [];
  let reply: string | null = null;
  const provider = llm();
  try {
    for (let i = 0; i < 6; i++) {
      const r = await provider.chat({ messages, tools: AI_TOOLS });
      await recordUsage(ctx, bid, r.usage);
      if (!r.tool_calls.length) { reply = r.content; break; }
      messages.push({ role: 'assistant', content: r.content, tool_calls: r.tool_calls });
      for (const c of r.tool_calls) {
        toolsUsed.push(c.name);
        const result = await runTool(ctx, conv, c.name, c.arguments);
        messages.push({ role: 'tool', tool_call_id: c.id, name: c.name, content: JSON.stringify(result) });
      }
    }
  } catch (e) {
    console.error('[wa] AI failed', (e as Error).message);
    return false;
  }
  if (!reply) return false;
  // keep a short memory (without the system prompt); tool results are trimmed
  const keep = messages.slice(1).map((m) => (m.role === 'tool' ? { ...m, content: (m.content ?? '').slice(0, 3000) } : m)).slice(-16);
  keep.push({ role: 'assistant', content: reply });
  await q(ctx, `INSERT INTO wa.bot_sessions (conversation_id, business_id, node, vars, updated_at) VALUES ($1,$2,'ai',$3,$4)
    ON CONFLICT (conversation_id) DO UPDATE SET node = 'ai', vars = wa.bot_sessions.vars || $3, updated_at = $4, ended_at = NULL`, [conv.id, bid, JSON.stringify({ ai_history: keep }), ctx.now]);
  const handedOver = toolsUsed.includes('handover');
  await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'ai', type: 'service_reply', render: { kind: 'text', body: reply }, sent_by: { type: 'ai', provider: provider.name, tools: toolsUsed } });
  if (handedOver) await q(ctx, `UPDATE wa.conversations SET labels = array_append(array_remove(labels, 'handover'), 'handover') WHERE id = $1`, [conv.id]);
  return true;
}

/** Proposals: reception confirms with one tap; the customer gets the confirmation from core. */
export async function listProposals(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'bookings.read');
  return q(ctx, `SELECT p.*, c.name AS customer, c.phone, b.start_at, (SELECT string_agg(i.name, ', ') FROM booking_lines l JOIN catalogue_items i ON i.id = l.item_id WHERE l.booking_id = b.id) AS services
    FROM wa.ai_proposals p JOIN wa.conversations c ON c.id = p.conversation_id JOIN bookings b ON b.id = p.booking_id WHERE p.business_id = $1 AND p.status IN ('pending','escalated') ORDER BY p.created_at`, [bid]);
}

export async function decideProposal(ctx: Ctx, bid: string, id: string, decision: 'confirm' | 'decline', note?: string) {
  requirePerm(ctx, bid, 'bookings.write');
  const p = await one(ctx, `SELECT * FROM wa.ai_proposals WHERE id = $1 AND business_id = $2 FOR UPDATE`, [id, bid]);
  if (!p) throw notFound('Proposal');
  if (!['pending', 'escalated'].includes(p.status)) throw badRequest(`Already ${p.status}`);
  const b = await one(ctx, 'SELECT start_at, status FROM bookings WHERE id = $1', [p.booking_id]);
  if (decision === 'confirm') await confirmBooking(ctx, bid, p.booking_id, { start_at: new Date(b.start_at).toISOString() });
  else {
    await setBookingStatus(ctx, bid, p.booking_id, 'cancelled', note ?? 'Slot not available');
    const conv = await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE id = $1', [p.conversation_id]);
    if (conv) await queueOutgoing(ctx, { business_id: bid, conversation: conv, source: 'staff', type: 'service_reply', render: { kind: 'text', body: `Sorry, we could not hold that slot${note ? ` (${note})` : ''}. Reply with another day or time and we will find one for you.` } });
  }
  await q(ctx, `UPDATE wa.ai_proposals SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1`, [id, decision === 'confirm' ? 'confirmed' : 'declined', ctx.actor.name, ctx.now]);
  await q(ctx, `UPDATE wa.conversations SET labels = array_remove(labels, 'proposal') WHERE id = $1`, [p.conversation_id]);
  await audit(ctx, { business_id: bid, action: `wa.proposal.${decision}`, entity: 'booking', entity_id: p.booking_id });
  return { id, status: decision === 'confirm' ? 'confirmed' : 'declined' };
}

/** Nobody confirmed within 15 minutes during opening hours: escalate to the owner, or auto-confirm (setting). */
export async function expireProposals(ctx: Ctx) {
  const rows = await q(ctx, `SELECT * FROM wa.ai_proposals WHERE status = 'pending' AND expires_at <= $1 LIMIT 200`, [ctx.now]);
  let n = 0;
  for (const p of rows) {
    const h = await hoursInfo(ctx, p.business_id);
    if (!h.open_now) continue; // the 15 minutes count in opening hours
    const action = (await flags(ctx, p.business_id))['whatsapp.ai_propose_timeout'];
    if (action === 'auto_confirm') {
      const b = await one(ctx, 'SELECT start_at FROM bookings WHERE id = $1', [p.booking_id]);
      await confirmBooking(ctx, p.business_id, p.booking_id, { start_at: new Date(b.start_at).toISOString() });
      await q(ctx, `UPDATE wa.ai_proposals SET status = 'auto_confirmed', decided_at = $2, decided_by = 'system' WHERE id = $1`, [p.id, ctx.now]);
    } else {
      await q(ctx, `UPDATE wa.ai_proposals SET status = 'escalated' WHERE id = $1`, [p.id]);
      const pc = await one(ctx, 'SELECT * FROM wa.conversations WHERE id = $1', [p.conversation_id]);
      if (pc) await (await import('./calls.ts')).requestCallFor(ctx, pc, 'proposal_expired', 'confirm the AI-proposed time with the customer');
      await alertOwner(ctx, { business_id: p.business_id, id: p.conversation_id }, 'A booking proposed by the AI has waited 15 minutes for confirmation. Open the inbox to confirm it.', `proposal:${p.id}`);
    }
    n++;
  }
  return { handled: n };
}

export async function listAiReviews(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'inbox.read');
  return q(ctx, `SELECT r.*, c.name, c.phone FROM wa.ai_reviews r JOIN wa.conversations c ON c.id = r.conversation_id WHERE r.business_id = $1 AND r.status = 'open' ORDER BY r.created_at DESC LIMIT 200`, [bid]);
}
export async function closeAiReview(ctx: Ctx, bid: string, id: string, status: 'fixed' | 'dismissed', note?: string) {
  requirePerm(ctx, bid, 'inbox.write');
  return one(ctx, 'UPDATE wa.ai_reviews SET status = $3, note = $4 WHERE id = $1 AND business_id = $2 RETURNING *', [id, bid, status, note ?? null]);
}
export { ensureCustomer };
