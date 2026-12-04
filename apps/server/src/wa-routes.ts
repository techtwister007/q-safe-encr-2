import { z } from 'zod';
import * as core from '@vs/core';
import { route, zId } from './registry.ts';

/**
 * WhatsApp engine routes. Salon routes live under /businesses/:bid/wa/… (the /whatsapp/… prefix is reserved for the
 * external WhatsApp-system key). Every route here is in OpenAPI, and the ones with `mcp` are MCP tools.
 */
const B = '/businesses/:bid';
const wa = core.wa;
const platformOnly = (actor: core.Actor) => { if (!actor.platform) throw core.forbidden('VectorScale platform admins only'); };

// ───────── Numbers (spec §3, §22) ─────────
route({ method: 'GET', path: '/wa/numbers', tag: 'whatsapp-engine', summary: 'WhatsApp numbers (shared Mode A number and salon Mode B numbers) with quality and status', mcp: 'wa_list_numbers',
  query: z.object({ business_id: zId.optional() }), handler: ({ ctx, query }) => wa.listNumbers(ctx, query) });
route({ method: 'POST', path: '/wa/numbers', tag: 'whatsapp-engine', summary: 'Register a WhatsApp number. api_key_ref is the NAME of the environment variable holding the provider key, never the key', mcp: 'wa_register_number',
  body: z.object({ business_id: zId.nullable().optional(), mode: z.enum(['A', 'B']), provider: z.string().default('chatsync').describe('Adapter: chatsync, meta (direct Cloud API), fake, or any registered adapter'), display_phone: z.string(), phone_number_id: z.string().min(1), account: z.string().nullable().optional(),
    api_key_ref: z.string().nullable().optional(), webhook_secret_ref: z.string().nullable().optional(), coexistence: z.boolean().optional(), per_minute: z.number().int().positive().optional(), status: z.enum(['pending', 'connected']).optional() }),
  handler: ({ ctx, body }) => wa.registerNumber(ctx, body as any) });
route({ method: 'PATCH', path: '/wa/numbers/:id', tag: 'whatsapp-engine', summary: 'Change a number: status, throughput, key/secret references, coexistence', mcp: 'wa_update_number',
  body: z.object({ status: z.enum(['pending', 'connected', 'disconnected']).optional(), per_minute: z.number().int().positive().optional(), api_key_ref: z.string().nullable().optional(), webhook_secret_ref: z.string().nullable().optional(), coexistence: z.boolean().optional() }),
  handler: ({ ctx, params, body }) => wa.updateNumber(ctx, params.id, body) });
route({ method: 'POST', path: '/wa/numbers/:id/activate', tag: 'whatsapp-engine', summary: 'Switch to this number (e.g. moving from ChatSync to Meta Cloud API or WATI): activates it once its templates are approved and disconnects the old one', mcp: 'wa_activate_number',
  body: z.object({ min_approved: z.number().int().min(0).optional() }), handler: ({ ctx, params, body }) => wa.activateNumber(ctx, params.id, body) });
route({ method: 'POST', path: '/wa/numbers/:id/submit-templates', tag: 'whatsapp-engine', summary: 'Submit the template library to a number (new or pending numbers too)', mcp: 'wa_submit_templates_for_number',
  body: z.object({ keys: z.array(z.string()).optional() }), handler: async ({ ctx, params, body }) => { const n = await wa.getNumber(ctx, params.id); if (n.business_id) core.requirePerm(ctx, n.business_id, 'flags.write'); else if (!ctx.actor.platform) throw core.forbidden(); return wa.submitTemplatesForNumber(ctx, params.id, body); } });
route({ method: 'GET', path: '/wa/providers', tag: 'whatsapp-engine', summary: 'Registered WhatsApp provider adapters (no vendor lock-in: chatsync, meta, fake, and any added later)', mcp: 'wa_list_providers', handler: async () => wa.providerNames() });
route({ method: 'GET', path: '/wa/numbers/:id/health', tag: 'whatsapp-engine', summary: 'Number health: quality, limit tier, sends in the last 24 h, failures, provider account usage', mcp: 'wa_number_health',
  handler: async ({ ctx, params }) => {
    const n = await wa.getNumber(ctx, params.id);
    const stats = await core.one(ctx, `SELECT count(*) FILTER (WHERE status IN ('sent','delivered','read'))::int AS sent, count(*) FILTER (WHERE status IN ('failed','dead'))::int AS failed,
      count(*) FILTER (WHERE status = 'queued')::int AS queued FROM wa.messages WHERE number_id = $1 AND created_at > $2`, [n.id, new Date(ctx.now.getTime() - 86400000)]);
    const account = await wa.providerFor(n).accountInfo(wa.numberRef(n)).catch((e: Error) => ({ error: e.message }));
    const usage = 'subscribers_used' in account && account.subscribers_limit ? Math.round((Number(account.subscribers_used) / account.subscribers_limit) * 100) : null;
    return { number: { ...n, api_key_ref: n.api_key_ref ? '(set)' : null }, last_24h: stats, account, subscriber_usage_percent: usage, alert: usage !== null && usage >= 80 ? 'ChatSync subscriber usage is above 80%' : null };
  } });
route({ method: 'POST', path: '/wa/setup-fake', tag: 'whatsapp-engine', summary: 'Development: connect fake numbers and approve the template library on the fake provider (refused in production)',
  handler: ({ ctx, actor }) => { platformOnly(actor); if (core.isProduction()) throw core.forbidden('Not in production'); return wa.setupFakeWhatsApp(ctx); } });

// ───────── Engine ─────────
route({ method: 'GET', path: '/wa/health', tag: 'whatsapp-engine', summary: 'Engine health: send queue depth, dead letters, inbound webhook lag', mcp: 'wa_engine_health', handler: ({ ctx }) => wa.queueHealth(ctx) });
route({ method: 'GET', path: '/wa/price-table', tag: 'whatsapp-engine', summary: 'Price per message category (paise) used for cost logging', handler: ({ ctx }) => core.q(ctx, 'SELECT * FROM wa.price_table ORDER BY category') });
route({ method: 'PUT', path: '/wa/price-table/:category', tag: 'whatsapp-engine', summary: "Update Meta's price for a category (platform admin)",
  body: z.object({ paise: z.number().int().min(0), free_in_window: z.boolean().optional() }),
  handler: ({ ctx, actor, params, body }) => { platformOnly(actor); return core.one(ctx, 'UPDATE wa.price_table SET paise = $2, free_in_window = coalesce($3, free_in_window), updated_at = $4 WHERE category = $1 RETURNING *', [params.category, body.paise, body.free_in_window ?? null, ctx.now]); } });
route({ method: 'POST', path: '/wa/engine/run', tag: 'whatsapp-engine', summary: 'Run one engine pass now (inbound, outbox, send queue, periodic jobs)', noTx: true,
  handler: ({ actor }) => { platformOnly(actor); return wa.runEngine({ periodic: true }); } });
route({ method: 'GET', path: `${B}/wa/queue`, tag: 'whatsapp-engine', summary: 'Outgoing WhatsApp messages for a salon: queued, sent, failed and dead letters with reasons', mcp: 'wa_list_queue',
  query: z.object({ status: z.string().optional(), limit: z.coerce.number().int().max(500).optional() }),
  handler: ({ ctx, bid, query }) => { core.requirePerm(ctx, bid, 'outbox.read'); return core.q(ctx, `SELECT m.id, m.type, m.status, m.category, m.cost_paise, m.template_name, m.error_code, m.error, m.attempts, m.next_attempt_at, m.created_at, m.sent_at, c.phone
      FROM wa.messages m JOIN wa.conversations c ON c.id = m.conversation_id WHERE m.business_id = $1 AND m.direction = 'out' ${query.status ? 'AND m.status = $3' : ''} ORDER BY m.created_at DESC LIMIT $2`, query.status ? [bid, query.limit ?? 100, query.status] : [bid, query.limit ?? 100]); } });
route({ method: 'POST', path: `${B}/wa/queue/:id/retry`, tag: 'whatsapp-engine', summary: 'Retry a failed or dead message now', mcp: 'wa_retry_message',
  handler: async ({ ctx, bid, params }) => { core.requirePerm(ctx, bid, 'outbox.write'); return core.one(ctx, `UPDATE wa.messages SET status = 'queued', attempts = 0, next_attempt_at = $3, error_code = NULL, error = NULL WHERE id = $1 AND business_id = $2 AND status IN ('failed','dead') RETURNING id, status`, [params.id, bid, ctx.now]); } });

// ───────── Simulator (spec §6.1, §13) ─────────
route({ method: 'POST', path: `${B}/wa/simulate`, tag: 'whatsapp-engine', summary: 'Simulate a customer message to this salon (fake provider) and get what the customer would see back', mcp: 'wa_simulate_inbound', noTx: true,
  body: z.object({ phone: z.string(), text: z.string().max(2000).optional(), button_id: z.string().optional(), button_title: z.string().optional(), name: z.string().optional(), reply_to: z.string().optional(),
    referral: z.object({ source_type: z.string(), source_id: z.string().optional(), headline: z.string().optional() }).optional(), media: z.object({ media_type: z.enum(['image', 'audio', 'voice', 'document']), caption: z.string().optional() }).optional() }),
  handler: async ({ actor, bid, body }) => {
    const started = new Date();
    const r = await core.withTx(actor, (ctx) => wa.simulateInbound(ctx, bid, body as any));
    await wa.runEngine({ periodic: false });
    const transcript = await core.withTx(actor, (ctx) => wa.simulatorTranscript(ctx, bid, r.phone, new Date(started.getTime() - 1000).toISOString()));
    return { ...r, replies: transcript.filter((m: any) => m.direction === 'out') };
  } });
route({ method: 'GET', path: `${B}/wa/simulate/transcript`, tag: 'whatsapp-engine', summary: 'Simulator transcript for a phone',
  query: z.object({ phone: z.string(), since: z.string().optional() }), handler: ({ ctx, bid, query }) => wa.simulatorTranscript(ctx, bid, query.phone, query.since ?? null) });
