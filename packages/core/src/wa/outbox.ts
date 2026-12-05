import { one, q, SYSTEM, withTx, type Ctx } from '../context.ts';
import { claimDueMessages } from '../services/messaging.ts';
import { conversationFor } from './conversations.ts';
import { stripSalonPrefix, typeInfo } from './library.ts';
import { numberForBusiness, salonMode } from './numbers.ts';
import { queueOutgoing, type Render } from './send.ts';

/**
 * Outbox consumer (spec §1.2, §15 step 1): pulls due message requests from core (which already enforced consent,
 * quiet hours and the daily cap), turns each into a WhatsApp send with the cheapest compliant route, and reports
 * status back to core through the existing status callback.
 */
export async function pumpOutbox(opts: { now?: Date; limit?: number; business_id?: string } = {}) {
  const now = opts.now ?? new Date();
  return withTx(SYSTEM, async (ctx) => {
    const due = await claimDueMessages(ctx, { limit: opts.limit ?? 200, business_id: opts.business_id });
    let queued = 0;
    for (const m of due) { await consumeOutboxMessage(ctx, m); queued++; }
    return { claimed: due.length, queued };
  }, { now });
}

export async function consumeOutboxMessage(ctx: Ctx, m: any) {
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [m.business_id]);
  const mode = await salonMode(ctx, m.business_id);
  const info = typeInfo(m.type, m.category);
  const data: Record<string, unknown> = { business: b?.name ?? '', name: m.name ?? '', ...(m.data ?? {}), ...(m.links ?? {}) };
  // a customer created from a chat without a WhatsApp profile name is called "WhatsApp contact": never say that to them
  if (!data.name || data.name === 'WhatsApp contact') data.name = 'there';
  const number = await numberForBusiness(ctx, m.business_id);
  const conv = await conversationFor(ctx, m.business_id, m.phone, number?.id ?? null, m.name);
  if (m.recipient !== 'customer' && !conv.private) await q(ctx, `UPDATE wa.conversations SET private = true, labels = array_append(labels, $2) WHERE id = $1`, [conv.id, m.recipient === 'owner' ? 'owner' : 'vectorscale']);
  let text: string = String(m.preview_text ?? '').replace(/ WhatsApp contact\b/g, '');
  if (mode === 'B' && b) text = stripSalonPrefix(text, b.name);
  if (m.type === 'login_otp') text = `${data.code} is your login code for ${b?.name}. It is valid for 5 minutes. Do not share it.`;
  const ref = info.ref ? (data[info.ref] as string | undefined) ?? null : null;
  // the confirmation reads like a receipt: stylist, address and map, add to calendar, booking code
  if (m.type === 'booking_confirmation' && data.booking_id) text += await (await import('./visits.ts')).confirmationDetails(ctx, String(data.booking_id));
  // campaign A/B variants: the customer's variant decides the wording and the template variant
  let ab: string | null = null;
  if (m.campaign_id && m.customer_id) {
    const c = await one<{ data: any }>(ctx, 'SELECT data FROM campaigns WHERE id = $1', [m.campaign_id]);
    const variants = (c?.data?.ab ?? []) as { label: string; message: string }[];
    const { abVariant } = await import('./growth.ts');
    const v = abVariant(m.campaign_id, m.customer_id, variants);
    if (v) { ab = v.label; data.message = v.message; data.__ab = v.label; text = text.replace(String(m.data?.message ?? '\u0000'), v.message); }
  }
  const value = m.customer_id ? Number((await one<{ v: number }>(ctx, 'SELECT total_spent_paise AS v FROM customers WHERE id = $1', [m.customer_id]))?.v ?? 0) : 0;
  const render: Render = info.buttons?.length ? { kind: 'buttons', body: text, buttons: info.buttons } : { kind: 'text', body: text };
  return queueOutgoing(ctx, {
    business_id: m.business_id, conversation: conv, source: m.campaign_id ? 'campaign' : 'journey', type: m.type, render, raw: true,
    template: { key: m.template_key ?? m.type, data }, outbox_id: m.id, campaign_id: m.campaign_id ?? null, ref, priority: info.priority, ab, value,
  });
}

/** Outbox health for the deep health check: queue depth and the oldest waiting message. */
export async function queueHealth(ctx: Ctx) {
  const r = await one(ctx, `SELECT count(*) FILTER (WHERE status = 'queued')::int AS queued, min(created_at) FILTER (WHERE status = 'queued') AS oldest_queued,
    count(*) FILTER (WHERE status = 'dead')::int AS dead FROM wa.messages WHERE created_at > $1`, [new Date(ctx.now.getTime() - 7 * 86400000)]);
  const lag = await one(ctx, `SELECT count(*)::int AS pending, min(received_at) AS oldest FROM wa.inbound_log WHERE processed_at IS NULL`);
  return { queued: r?.queued ?? 0, oldest_queued: r?.oldest_queued ?? null, dead_7d: r?.dead ?? 0, inbound_pending: lag?.pending ?? 0, inbound_oldest: lag?.oldest ?? null };
}
