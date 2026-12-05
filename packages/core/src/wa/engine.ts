import crypto from 'node:crypto';
import { one, q, requirePerm, SYSTEM, withTx, type Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { normalizePhone } from '../util.ts';
import { flags } from '../services/flags.ts';
import { ingestEvents, pollInbound, processInbound, expireStopScopes, pruneWebhookCaptures } from './inbound.ts';
import { numberForBusiness, registerNumber, type NumberRow } from './numbers.ts';
import { pumpOutbox } from './outbox.ts';
import { fakeWa, type InboundEvent } from './providers/index.ts';
import { pollStatuses, processQueue } from './send.ts';
import { alertUnanswered } from './inbox.ts';
import { catalogueJob } from './catalogue.ts';
import { fillEmptySlots, membershipRenewals, optOutAlarm, sendApprovalRequests, weeklySuggestions } from './growth.ts';
import { runJourneys } from './retention.ts';
import { leadReminders, leadSlaAlerts, runLeadSequences } from './leads.ts';
import { nudgeAbandoned } from './bot.ts';
import { expireProposals } from './ai.ts';
import { callTriggers } from './calls.ts';
import { noShowFollowups } from './visits.ts';
import { approveAllOnFake, syncLibrary, syncTemplateStatuses } from './templates.ts';

type Job = (now: Date) => Promise<unknown>;
const extraJobs: { name: string; every_ms: number; fn: Job }[] = [];
const lastRun = new Map<string, number>();
/** Later build steps (journeys, sequences, proposals…) register their periodic work here. */
export function registerEngineJob(name: string, every_ms: number, fn: Job) {
  if (!extraJobs.some((j) => j.name === name)) extraJobs.push({ name, every_ms, fn });
}

/**
 * One pass of the engine: inbound events → outbox pull → send queue, then any periodic jobs that are due.
 * Tests call this with a time-travelled `now`; the server runs it every few seconds.
 */
export async function runEngine(opts: { now?: Date; periodic?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const out: Record<string, unknown> = {};
  out.inbound = await processInbound({ now });
  out.outbox = await pumpOutbox({ now });
  out.queue = await processQueue({ now });
  if (opts.periodic !== false) {
    for (const j of extraJobs) {
      const last = lastRun.get(j.name) ?? 0;
      if (opts.periodic === true || now.getTime() - last >= j.every_ms || now.getTime() < last) {
        lastRun.set(j.name, now.getTime());
        try { out[j.name] = await j.fn(now); } catch (e) { out[j.name] = { error: (e as Error).message }; console.error(`[wa] job ${j.name} failed`, e); }
      }
    }
    out.queue_after = await processQueue({ now });
  }
  return out;
}

registerEngineJob('template_status', 10 * 60_000, (now) => syncTemplateStatuses({ now }));
registerEngineJob('status_poll', 60_000, (now) => pollStatuses({ now }));
registerEngineJob('inbound_poll', 5 * 60_000, (now) => pollInbound({ now }));
registerEngineJob('webhook_capture_prune', 24 * 60 * 60_000, (now) => withTx(SYSTEM, (ctx) => pruneWebhookCaptures(ctx), { now }));
registerEngineJob('unanswered_alerts', 60_000, (now) => withTx(SYSTEM, (ctx) => alertUnanswered(ctx), { now }));
registerEngineJob('abandoned_bookings', 5 * 60_000, (now) => withTx(SYSTEM, (ctx) => nudgeAbandoned(ctx), { now }));
registerEngineJob('ai_proposals', 60_000, (now) => withTx(SYSTEM, (ctx) => expireProposals(ctx), { now }));
registerEngineJob('lead_sequences', 60_000, (now) => withTx(SYSTEM, (ctx) => runLeadSequences(ctx), { now }));
registerEngineJob('lead_sla', 10 * 60_000, (now) => withTx(SYSTEM, (ctx) => leadSlaAlerts(ctx), { now }));
registerEngineJob('lead_reminders', 10 * 60_000, (now) => withTx(SYSTEM, (ctx) => leadReminders(ctx), { now }));
registerEngineJob('no_show_followups', 15 * 60_000, (now) => withTx(SYSTEM, (ctx) => noShowFollowups(ctx), { now }));
registerEngineJob('call_triggers', 5 * 60_000, (now) => withTx(SYSTEM, (ctx) => callTriggers(ctx), { now }));
registerEngineJob('journeys', 60 * 60_000, (now) => withTx(SYSTEM, (ctx) => runJourneys(ctx), { now }));
registerEngineJob('optout_alarm', 10 * 60_000, (now) => withTx(SYSTEM, (ctx) => optOutAlarm(ctx), { now }));
registerEngineJob('empty_slots', 30 * 60_000, (now) => withTx(SYSTEM, (ctx) => fillEmptySlots(ctx), { now }));
registerEngineJob('growth_suggestions', 60 * 60_000, (now) => withTx(SYSTEM, (ctx) => weeklySuggestions(ctx), { now }));
registerEngineJob('whatsapp_approvals', 60_000, (now) => withTx(SYSTEM, (ctx) => sendApprovalRequests(ctx), { now }));
registerEngineJob('membership_renewals', 60 * 60_000, (now) => withTx(SYSTEM, (ctx) => membershipRenewals(ctx), { now }));
registerEngineJob('catalogue', 15 * 60_000, (now) => withTx(SYSTEM, (ctx) => catalogueJob(ctx), { now }));
registerEngineJob('stop_scope', 60 * 60_000, (now) => withTx(SYSTEM, (ctx) => expireStopScopes(ctx), { now }));

let timer: NodeJS.Timeout | null = null;
let running = false;
/** Background loop for the server (JOBS != off). */
export function startEngineLoop(intervalMs = Number(process.env.WA_ENGINE_INTERVAL_MS ?? 5000)) {
  if (timer) return;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await runEngine(); } catch (e) { console.error('[wa] engine pass failed', e); } finally { running = false; }
  }, intervalMs);
  timer.unref?.();
}
export function stopEngineLoop() { if (timer) clearInterval(timer); timer = null; }

/** Kick a pass soon (after a webhook or a simulator message) without waiting for the loop. */
export function kickEngine() {
  if (running) return;
  setImmediate(async () => {
    if (running) return;
    running = true;
    try { await runEngine({ periodic: false }); } catch (e) { console.error('[wa] engine kick failed', e); } finally { running = false; }
  });
}

/**
 * Local simulator (spec §6.1, §13): pretend a customer sent a message to a salon. Runs the real pipeline with the
 * fake provider and returns what the customer would see.
 */
export async function simulateInbound(ctx: Ctx, businessId: string, input: { phone: string; text?: string; button_id?: string; button_title?: string; name?: string | null; referral?: any; reply_to?: string | null; media?: { media_type: 'image' | 'audio' | 'voice' | 'document'; caption?: string } | null }) {
  requirePerm(ctx, businessId, 'outbox.read');
  const phone = normalizePhone(input.phone);
  if (!phone) throw badRequest('Enter a valid mobile number');
  const number = await numberForBusiness(ctx, businessId);
  if (!number) throw badRequest('No WhatsApp number is connected for this salon. Connect one (or the fake number) first.');
  if (number.provider !== 'fake') throw badRequest('The simulator only runs on the fake provider. Use a test salon or switch it to the fake number.');
  const event: InboundEvent = {
    type: 'message', event_id: `sim.${crypto.randomUUID()}`, from: phone, name: input.name ?? null, at: ctx.now.toISOString(), reply_to: input.reply_to ?? null, referral: input.referral ?? null,
    message: input.button_id ? { kind: 'button', id: input.button_id, title: input.button_title ?? input.button_id } : input.media ? { kind: 'media', media_type: input.media.media_type, caption: input.media.caption ?? null } : { kind: 'text', text: input.text ?? '' },
  };
  await ingestEvents(ctx, number.id, [event], 'simulator', businessId);
  return { event_id: event.event_id, number_id: number.id, phone };
}

/** What the simulated customer sees (outgoing messages to that phone after a point in time). */
export async function simulatorTranscript(ctx: Ctx, businessId: string, phone: string, sinceIso?: string | null) {
  requirePerm(ctx, businessId, 'outbox.read');
  const p = normalizePhone(phone);
  return q(ctx, `SELECT m.id, m.direction, m.source, m.kind, m.body, m.payload->'render'->'buttons' AS buttons, m.status, m.category, m.cost_paise, m.template_name, m.error_code, m.created_at
    FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE c.phone = $1 AND m.business_id = $2 AND m.created_at >= $3 ORDER BY m.created_at, m.direction DESC`,
    [p, businessId, sinceIso ? new Date(sinceIso) : new Date(ctx.now.getTime() - 86400000)]);
}

/**
 * Demo / test setup: a fake Mode A shared number, a fake Mode B number for each salon on its own number, the
 * template library submitted and approved on the fake provider.
 */
export async function setupFakeWhatsApp(ctx: Ctx, opts: { business_ids?: string[] } = {}) {
  await syncLibrary(ctx);
  let shared = await one<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE business_id IS NULL AND mode = 'A' AND status = 'connected' LIMIT 1`);
  if (!shared) shared = await registerNumber(ctx, { mode: 'A', provider: 'fake', display_phone: '+919000000000', phone_number_id: 'fake-shared', coexistence: false });
  await approveAllOnFake(ctx, shared.id);
  const bizs = opts.business_ids ?? (await q(ctx, 'SELECT id FROM businesses')).map((b) => b.id as string);
  const created: string[] = [];
  for (const bid of bizs) {
    if ((await flags(ctx, bid))['messaging.whatsapp_mode'] !== 'own') continue;
    let n = await one<NumberRow>(ctx, `SELECT * FROM wa.numbers WHERE business_id = $1 AND status = 'connected'`, [bid]);
    if (!n) {
      const idx = (await one<{ n: number }>(ctx, 'SELECT count(*)::int AS n FROM wa.numbers'))!.n;
      n = await registerNumber(ctx, { business_id: bid, mode: 'B', provider: 'fake', display_phone: `+9190000${String(10000 + idx).slice(-5)}`, phone_number_id: `fake-${bid.slice(0, 8)}`, coexistence: true });
      created.push(bid);
    }
    await approveAllOnFake(ctx, n.id);
  }
  return { shared_number_id: shared.id, own_numbers_created: created.length };
}

export async function getNumberOrThrow(ctx: Ctx, id: string) {
  const n = await one<NumberRow>(ctx, 'SELECT * FROM wa.numbers WHERE id = $1', [id]);
  if (!n) throw notFound('Number');
  return n;
}
