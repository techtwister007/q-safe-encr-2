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
route({ method: 'POST', path: '/wa/numbers/:id/webhook-capture', tag: 'whatsapp-engine', summary: 'Keep every raw webhook body from this number for N minutes (max 7 days; 0 stops) to see the provider\'s real payloads', mcp: 'wa_capture_webhooks',
  body: z.object({ minutes: z.number().int().min(0).max(10080) }), handler: ({ ctx, params, body }) => wa.setWebhookCapture(ctx, params.id, body.minutes) });
route({ method: 'GET', path: '/wa/numbers/:id/webhook-captures', tag: 'whatsapp-engine', summary: 'Raw webhook bodies kept for a number (capture mode, unknown fields, unreadable) with what the adapter makes of each now', mcp: 'wa_list_webhook_captures',
  query: z.object({ reason: z.enum(['capture', 'unrecognised', 'new_fields', 'bad_payload']).optional(), limit: z.coerce.number().int().min(1).max(200).optional() }),
  handler: ({ ctx, params, query }) => wa.listWebhookCaptures(ctx, params.id, query) });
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

// ───────── Templates (spec §4, §22 G4) ─────────
const A = '/agencies/:aid';
route({ method: 'GET', path: '/wa/templates', tag: 'whatsapp-templates', summary: 'Template library (VectorScale + a salon\'s wording overrides), newest versions first', mcp: 'wa_list_templates',
  query: z.object({ business_id: zId.optional(), key: z.string().optional() }), handler: ({ ctx, query }) => wa.listLibrary(ctx, query) });
route({ method: 'POST', path: '/wa/templates', tag: 'whatsapp-templates', summary: 'New template version (templates cannot be edited, so a change is a new versioned name). With business_id: a per-salon wording override (Mode B). Old version keeps sending until the new one is approved', mcp: 'wa_save_template_version',
  body: z.object({ key: z.string(), variant: z.enum(['A', 'B']), body: z.string().min(5).max(1024), business_id: zId.nullable().optional(), category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION']).optional(), header_text: z.string().max(60).nullable().optional(), footer: z.string().max(60).nullable().optional(), ab: z.string().max(8).nullable().optional(), force: z.boolean().optional() }),
  handler: ({ ctx, body }) => wa.saveTemplateVersion(ctx, body as any) });
route({ method: 'POST', path: '/wa/templates/lint', tag: 'whatsapp-templates', summary: 'Check template wording (category discipline, variables, limits) and get a compliant suggestion for a rejection', mcp: 'wa_lint_template',
  body: z.object({ body: z.string(), category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION']), rejected_reason: z.string().nullable().optional() }),
  handler: async ({ body }) => ({ problems: wa.lintTemplate(body), ...wa.suggestCompliantWording(body.body, body.rejected_reason ?? null, body.category) }) });
route({ method: 'GET', path: `${B}/wa/templates/status`, tag: 'whatsapp-templates', summary: 'Approval status of every template on the salon\'s number (pending / approved / rejected with reason / paused)', mcp: 'wa_template_status',
  handler: ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'outbox.read'); return wa.templateStatusBoard(ctx, { business_id: bid }); } });
route({ method: 'POST', path: `${B}/wa/templates/submit`, tag: 'whatsapp-templates', summary: 'Submit templates not yet submitted to the salon\'s number', mcp: 'wa_submit_templates',
  body: z.object({ keys: z.array(z.string()).optional() }), handler: ({ ctx, bid, body }) => wa.submitTemplatesForBusiness(ctx, bid, body) });
route({ method: 'POST', path: `${A}/wa/templates/bulk-submit`, tag: 'whatsapp-templates', summary: 'Submit templates to many salon numbers at once (dry_run to preview; AI agents may need approval)', mcp: 'wa_bulk_submit_templates',
  body: z.object({ business_ids: z.array(zId).optional(), keys: z.array(z.string()).optional(), include_shared: z.boolean().optional() }),
  handler: ({ ctx, params, body }) => wa.bulkSubmitTemplates(ctx, params.aid, body) });
route({ method: 'POST', path: '/wa/templates/sync-status', tag: 'whatsapp-templates', summary: 'Fetch template statuses from the providers now', noTx: true,
  handler: ({ actor }) => { platformOnly(actor); return wa.syncTemplateStatuses(); } });
route({ method: 'POST', path: '/wa/templates/library-sync', tag: 'whatsapp-templates', summary: 'Add library templates for any new message types (platform admin)',
  handler: ({ ctx, actor }) => { platformOnly(actor); return wa.syncLibrary(ctx); } });

// ───────── Approval policy (spec §20.3) ─────────
route({ method: 'GET', path: `${A}/wa/approval-policy`, tag: 'whatsapp-engine', summary: 'What AI agents may do directly and what needs a human approval', mcp: 'wa_get_approval_policy',
  handler: ({ ctx, params }) => wa.getPolicy(ctx, params.aid) });
route({ method: 'PUT', path: `${A}/wa/approval-policy/:action`, tag: 'whatsapp-engine', summary: 'Change the approval policy for one action type (human admins only); mode null resets to the default',
  body: z.object({ mode: z.enum(['direct', 'approval']).nullable() }), handler: ({ ctx, params, body }) => wa.setPolicy(ctx, params.aid, params.action, body.mode) });

// ───────── Inbox (spec §5) ─────────
const C = `${B}/wa/conversations/:id`;
route({ method: 'GET', path: `${B}/wa/conversations`, tag: 'whatsapp-inbox', summary: 'Inbox: conversations with unread counts; filters unassigned, mine, bot, needs_reply, handover, leads, complaints, unread; search', mcp: 'wa_list_conversations',
  query: z.object({ filter: z.enum(['all', 'unassigned', 'mine', 'bot', 'needs_reply', 'leads', 'complaints', 'handover', 'unread']).optional(), search: z.string().optional(), limit: z.coerce.number().int().max(200).optional() }),
  handler: ({ ctx, bid, query }) => wa.listConversations(ctx, bid, query) });
route({ method: 'GET', path: C, tag: 'whatsapp-inbox', summary: 'Thread: messages, 24-hour window timer, bot state, who is replying, customer side panel', mcp: 'wa_get_thread',
  query: z.object({ limit: z.coerce.number().int().max(500).optional() }), handler: ({ ctx, bid, params, query }) => wa.getThread(ctx, bid, params.id, query) });
route({ method: 'POST', path: `${C}/reply`, tag: 'whatsapp-inbox', summary: 'Reply: free-form text inside the 24-hour window, otherwise a template (template_key + data). Pauses the bot. Agent keys need whatsapp.agent_replies on', mcp: 'wa_reply',
  body: z.object({ text: z.string().max(4096).optional(), template_key: z.string().optional(), data: z.record(z.string(), z.any()).optional(), force: z.boolean().optional() }),
  handler: ({ ctx, bid, params, body }) => wa.replyToConversation(ctx, bid, params.id, body) });
route({ method: 'POST', path: `${C}/lock`, tag: 'whatsapp-inbox', summary: '"Someone is replying" lock for 2 minutes (call while typing)', handler: ({ ctx, bid, params }) => wa.lockConversation(ctx, bid, params.id) });
route({ method: 'POST', path: `${C}/takeover`, tag: 'whatsapp-inbox', summary: 'Take over: pause the bot in this chat', mcp: 'wa_take_over', handler: ({ ctx, bid, params }) => wa.takeOver(ctx, bid, params.id) });
route({ method: 'POST', path: `${C}/handback`, tag: 'whatsapp-inbox', summary: 'Hand the chat back to the bot', mcp: 'wa_hand_back', handler: ({ ctx, bid, params }) => wa.handBack(ctx, bid, params.id) });
route({ method: 'PATCH', path: C, tag: 'whatsapp-inbox', summary: 'Assign, label, close, mark read, block, or mark a contact private (owner)', mcp: 'wa_update_conversation',
  body: z.object({ assigned_user_id: zId.nullable().optional(), labels_add: z.array(z.string().max(30)).optional(), labels_remove: z.array(z.string()).optional(), status: z.enum(['open', 'closed']).optional(), private: z.boolean().optional(), blocked: z.boolean().optional(), read: z.boolean().optional() }),
  handler: ({ ctx, bid, params, body }) => wa.updateConversation(ctx, bid, params.id, body) });
route({ method: 'POST', path: `${C}/notes`, tag: 'whatsapp-inbox', summary: 'Internal note on a chat (never sent)', mcp: 'wa_add_note',
  body: z.object({ text: z.string().min(1).max(4000) }), handler: ({ ctx, bid, params, body }) => wa.addNote(ctx, bid, params.id, body.text) });
route({ method: 'GET', path: `${B}/wa/saved-replies`, tag: 'whatsapp-inbox', summary: 'Saved replies', mcp: 'wa_list_saved_replies', handler: ({ ctx, bid }) => wa.listSavedReplies(ctx, bid) });
route({ method: 'POST', path: `${B}/wa/saved-replies`, tag: 'whatsapp-inbox', summary: 'Create or update a saved reply', mcp: 'wa_save_reply',
  body: z.object({ id: zId.optional(), title: z.string().min(1).max(60), body: z.string().min(1).max(4000) }), handler: ({ ctx, bid, body }) => wa.saveReply(ctx, bid, body) });
route({ method: 'DELETE', path: `${B}/wa/saved-replies/:id`, tag: 'whatsapp-inbox', summary: 'Delete a saved reply', handler: ({ ctx, bid, params }) => wa.deleteSavedReply(ctx, bid, params.id) });
route({ method: 'GET', path: `${B}/wa/chat-links`, tag: 'whatsapp-leads', summary: 'Tagged "chat with us" links per placement (website, Google, Instagram, counter/mirror/door QR, bill, flyer): chats from each are counted under that source in lead reports', mcp: 'wa_chat_links',
  handler: ({ ctx, bid }) => wa.chatLinks(ctx, bid) });
// "To call" list for reception
route({ method: 'GET', path: `${B}/wa/calls`, tag: 'whatsapp-inbox', summary: 'To-call list: people who need a phone call (asked for one, ad enquiries, high-value, unhappy, no-shows, not on WhatsApp…), most urgent first, with reasons and the last message', mcp: 'wa_list_calls',
  query: z.object({ status: z.enum(['open', 'done']).optional(), limit: z.coerce.number().int().min(1).max(300).optional() }), handler: ({ ctx, bid, query }) => wa.listCalls(ctx, bid, query) });
route({ method: 'GET', path: `${B}/wa/calls/stats`, tag: 'whatsapp-inbox', summary: 'To-call list counts: open, due now, done and booked in the last N days', mcp: 'wa_call_stats',
  query: z.object({ days: z.coerce.number().int().min(1).max(365).optional() }), handler: ({ ctx, bid, query }) => { core.requirePerm(ctx, bid, 'inbox.read'); return wa.callStats(ctx, bid, query.days ?? 30); } });
route({ method: 'POST', path: `${B}/wa/calls`, tag: 'whatsapp-inbox', summary: 'Add someone to the to-call list (e.g. a walk-in who asked a price and left). Never invent phone numbers', mcp: 'wa_add_call',
  body: z.object({ phone: z.string().min(6), name: z.string().max(80).nullable().optional(), note: z.string().max(500).nullable().optional(), due_at: z.string().datetime().nullable().optional(), priority: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional() }),
  handler: ({ ctx, bid, body }) => wa.addCall(ctx, bid, body) });
route({ method: 'POST', path: `${B}/wa/calls/:id/outcome`, tag: 'whatsapp-inbox', summary: 'Close or reschedule a call: booked, callback (callback_at), not_interested (reason), no_answer (sends "we just tried calling" with tap replies; back tomorrow, 3 tries), wrong_number', mcp: 'wa_call_outcome',
  body: z.object({ outcome: z.enum(['booked', 'callback', 'not_interested', 'no_answer', 'wrong_number']), callback_at: z.string().datetime().nullable().optional(), reason: z.string().max(200).nullable().optional(), note: z.string().max(500).nullable().optional() }),
  handler: ({ ctx, bid, params, body }) => wa.callOutcome(ctx, bid, params.id, body) });
route({ method: 'GET', path: `${B}/wa/inbox-stats`, tag: 'whatsapp-inbox', summary: 'Response times: median first response, average response, chats awaiting a reply', mcp: 'wa_inbox_stats',
  query: z.object({ days: z.coerce.number().int().max(365).optional() }), handler: ({ ctx, bid, query }) => wa.inboxStats(ctx, bid, query.days) });

// ───────── Chatbot flows, FAQ, salon type packs (spec §6, §26) ─────────
route({ method: 'GET', path: `${B}/wa/flow`, tag: 'whatsapp-bot', summary: 'Chatbot flow: published version, draft, history, built-in actions and the salon type pack', mcp: 'wa_get_flow', handler: ({ ctx, bid }) => wa.flowOverview(ctx, bid) });
route({ method: 'PUT', path: `${B}/wa/flow/draft`, tag: 'whatsapp-bot', summary: 'Save the flow draft (validated: max 3 buttons, 20-char titles, links between nodes)', mcp: 'wa_update_flow_draft',
  body: z.object({ definition: z.record(z.string(), z.any()), note: z.string().max(200).optional() }), handler: ({ ctx, bid, body }) => wa.saveFlowDraft(ctx, bid, body.definition as any, body.note) });
route({ method: 'POST', path: `${B}/wa/flow/validate`, tag: 'whatsapp-bot', summary: 'Check a flow definition without saving', mcp: 'wa_validate_flow',
  body: z.object({ definition: z.record(z.string(), z.any()) }), handler: async ({ body }) => ({ problems: wa.validateFlow({ ...wa.DEFAULT_FLOW, ...(body.definition as any) }) }) });
route({ method: 'POST', path: `${B}/wa/flow/publish`, tag: 'whatsapp-bot', summary: 'Publish the draft to live customers (AI agents: needs human approval)', mcp: 'wa_publish_flow', handler: ({ ctx, bid }) => wa.publishFlow(ctx, bid) });
route({ method: 'POST', path: `${B}/wa/flow/rollback`, tag: 'whatsapp-bot', summary: 'Publish an earlier flow version again', mcp: 'wa_rollback_flow',
  body: z.object({ version: z.number().int().positive() }), handler: ({ ctx, bid, body }) => wa.rollbackFlow(ctx, bid, body.version) });
route({ method: 'POST', path: `${B}/wa/simulate/use-draft`, tag: 'whatsapp-bot', summary: 'Simulator: run this phone against the draft flow (preview before publishing)',
  body: z.object({ phone: z.string(), on: z.boolean() }), handler: ({ ctx, bid, body }) => wa.useDraftForPhone(ctx, bid, core.normalizePhone(body.phone) ?? body.phone, body.on) });
route({ method: 'GET', path: `${B}/wa/faq`, tag: 'whatsapp-bot', summary: 'FAQ answers the bot gives', mcp: 'wa_list_faq', handler: ({ ctx, bid }) => wa.listFaq(ctx, bid) });
route({ method: 'POST', path: `${B}/wa/faq`, tag: 'whatsapp-bot', summary: 'Create or update an FAQ entry (keywords trigger the answer)', mcp: 'wa_save_faq',
  body: z.object({ id: zId.optional(), question: z.string().min(2), keywords: z.array(z.string().min(2)).min(1), answer: z.string().min(2).max(1000), active: z.boolean().optional() }), handler: ({ ctx, bid, body }) => wa.saveFaq(ctx, bid, body) });
route({ method: 'DELETE', path: `${B}/wa/faq/:id`, tag: 'whatsapp-bot', summary: 'Delete an FAQ entry', handler: ({ ctx, bid, params }) => wa.deleteFaq(ctx, bid, params.id) });
route({ method: 'GET', path: '/wa/type-packs', tag: 'whatsapp-bot', summary: 'Salon type packs (menu, questions, FAQs, safety rules) used by the bot and the AI. Set profile.salon_types with update_business', mcp: 'wa_list_type_packs', handler: async () => wa.TYPE_PACKS });

// ───────── AI receptionist (spec §6.8) ─────────
route({ method: 'GET', path: `${B}/wa/ai/proposals`, tag: 'whatsapp-ai', summary: 'Bookings the AI proposed (propose mode), waiting for one-tap confirmation', mcp: 'wa_list_proposals', handler: ({ ctx, bid }) => wa.listProposals(ctx, bid) });
route({ method: 'POST', path: `${B}/wa/ai/proposals/:id`, tag: 'whatsapp-ai', summary: 'Confirm or decline an AI-proposed booking (the customer is told)', mcp: 'wa_decide_proposal',
  body: z.object({ decision: z.enum(['confirm', 'decline']), note: z.string().max(200).optional() }), handler: ({ ctx, bid, params, body }) => wa.decideProposal(ctx, bid, params.id, body.decision, body.note) });
route({ method: 'GET', path: `${B}/wa/ai/reviews`, tag: 'whatsapp-ai', summary: 'Quality loop: AI conversations handed over or rated badly, to review and fix (FAQ or flow change)', mcp: 'wa_list_ai_reviews', handler: ({ ctx, bid }) => wa.listAiReviews(ctx, bid) });
route({ method: 'POST', path: `${B}/wa/ai/reviews/:id`, tag: 'whatsapp-ai', summary: 'Close a review item (fixed / dismissed)', mcp: 'wa_close_ai_review',
  body: z.object({ status: z.enum(['fixed', 'dismissed']), note: z.string().max(500).optional() }), handler: ({ ctx, bid, params, body }) => wa.closeAiReview(ctx, bid, params.id, body.status, body.note) });
route({ method: 'GET', path: `${B}/wa/ai/usage`, tag: 'whatsapp-ai', summary: 'AI spend this month vs the cap', mcp: 'wa_ai_usage',
  handler: async ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'dashboard.read'); return { ...(await wa.aiBudgetLeft(ctx, bid)), months: await core.q(ctx, 'SELECT * FROM wa.ai_usage WHERE business_id = $1 ORDER BY month DESC LIMIT 12', [bid]) }; } });

// ───────── Leads (spec §8) ─────────
route({ method: 'GET', path: `${B}/wa/leads/pipeline`, tag: 'whatsapp-leads', summary: 'Lead pipeline: by stage, by source (ad / QR placement / referral), ageing, and the scored list', mcp: 'wa_lead_pipeline',
  query: z.object({ stage: z.string().optional(), source: z.string().optional(), assignee: zId.optional() }), handler: ({ ctx, bid, query }) => wa.pipeline(ctx, bid, query) });
route({ method: 'POST', path: `${B}/wa/leads/bulk`, tag: 'whatsapp-leads', summary: 'Bulk update leads (stage, assignee, next follow-up)', mcp: 'wa_bulk_update_leads',
  body: z.object({ ids: z.array(zId).min(1).max(200), patch: z.object({ status: z.enum(['new', 'contacted', 'qualified', 'booked', 'visited', 'lost']).optional(), lost_reason: z.string().optional(), assignee_user_id: zId.nullable().optional(), next_followup_at: z.string().nullable().optional() }) }),
  handler: ({ ctx, bid, body }) => wa.bulkUpdateLeads(ctx, bid, body.ids, body.patch as any) });
route({ method: 'POST', path: `${B}/wa/leads/:id/sequence`, tag: 'whatsapp-leads', summary: 'Start (or restart) or stop the follow-up sequence for a lead', mcp: 'wa_lead_sequence',
  body: z.object({ action: z.enum(['start', 'stop']) }), handler: ({ ctx, bid, params, body }) => (body.action === 'start' ? wa.startSequence(ctx, bid, params.id) : wa.stopSequence(ctx, bid, params.id)) });
route({ method: 'POST', path: `${B}/wa/leads/:id/score`, tag: 'whatsapp-leads', summary: 'Re-score a lead', handler: ({ ctx, bid, params }) => { core.requirePerm(ctx, bid, 'leads.write'); return wa.scoreLead(ctx, params.id); } });
route({ method: 'GET', path: `${B}/wa/lead-sequence`, tag: 'whatsapp-leads', summary: 'The salon\'s lead follow-up steps (default: +1h free, +22h free with slots, +2d template, +7d template with offer, +30d lost)', mcp: 'wa_get_lead_sequence',
  handler: ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'leads.read'); return wa.getSequence(ctx, bid); } });
route({ method: 'PUT', path: `${B}/wa/lead-sequence`, tag: 'whatsapp-leads', summary: 'Edit the follow-up steps (null resets to the default)', mcp: 'wa_set_lead_sequence',
  body: z.object({ steps: z.array(z.object({ after_min: z.number().int().positive(), kind: z.enum(['free', 'free_slots', 'template', 'lose']), text: z.string().optional(), template_key: z.string().optional(), marketing: z.boolean().optional(), offer: z.boolean().optional() })).nullable() }),
  handler: ({ ctx, bid, body }) => wa.setSequence(ctx, bid, body.steps as any) });
route({ method: 'GET', path: `${B}/wa/leads/roi`, tag: 'whatsapp-leads', summary: 'Source ROI for a month: leads, bookings, visits, revenue, ad spend, cost per lead/booking, return on ad spend', mcp: 'wa_source_roi',
  query: z.object({ month: z.string() }), handler: ({ ctx, bid, query }) => wa.sourceRoi(ctx, bid, query.month) });
route({ method: 'PUT', path: `${B}/wa/ad-spend`, tag: 'whatsapp-leads', summary: 'Record ad spend for a source and month (e.g. source "ad:1203…" or "ref:glam-counter")', mcp: 'wa_set_ad_spend',
  body: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), source: z.string().min(1).max(80), spend_paise: z.number().int().min(0) }), handler: ({ ctx, bid, body }) => wa.setAdSpend(ctx, bid, body) });
route({ method: 'GET', path: `${B}/wa/leads/reactivation`, tag: 'whatsapp-leads', summary: 'Lost leads with marketing consent, for a reactivation campaign', mcp: 'wa_lead_reactivation',
  query: z.object({ days: z.coerce.number().int().min(1).max(365).optional() }), handler: ({ ctx, bid, query }) => wa.reactivationCandidates(ctx, bid, query.days) });

// ───────── Retention, referral, waitlist, salon-side messages (spec §9, §17, §23, §24) ─────────
route({ method: 'POST', path: `${B}/wa/personal-codes`, tag: 'whatsapp-retention', summary: 'Create a one-use personal code for one customer (minimum bill always applied and stated)', mcp: 'wa_create_personal_code',
  body: z.object({ customer_id: zId, purpose: z.enum(['birthday', 'anniversary', 'win_back', 'welcome', 'referral', 'recovery', 'off_peak', 'other']), kind: z.enum(['flat', 'percent']), value: z.number().int().positive(), min_bill_paise: z.number().int().min(0).optional(), valid_days: z.number().int().min(1).max(365) }),
  handler: ({ ctx, bid, body }) => { core.requirePerm(ctx, bid, 'campaigns.write'); if (body.kind === 'percent' && body.value > 50) throw core.badRequest('At most 50% off'); return wa.createPersonalCode(ctx, bid, body); } });
route({ method: 'GET', path: `${B}/wa/referrals`, tag: 'whatsapp-retention', summary: 'Referrals: pending, rewarded and void (with reason)', mcp: 'wa_list_referrals',
  handler: ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'customers.read'); return core.q(ctx, `SELECT r.*, a.name AS referrer, b.name AS friend FROM referrals r JOIN customers a ON a.id = r.referrer_id JOIN customers b ON b.id = r.friend_id WHERE r.business_id = $1 ORDER BY r.created_at DESC LIMIT 300`, [bid]); } });
route({ method: 'GET', path: `${B}/customers/:cid/referral-code`, tag: 'whatsapp-retention', summary: 'The customer\'s referral code (created on first use)', mcp: 'wa_referral_code',
  handler: async ({ ctx, bid, params }) => { core.requirePerm(ctx, bid, 'customers.read'); return { code: await wa.referralCode(ctx, bid, params.cid) }; } });
route({ method: 'GET', path: `${B}/wa/waitlist`, tag: 'whatsapp-retention', summary: 'Waitlist: customers waiting for an earlier slot', mcp: 'wa_list_waitlist',
  handler: ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'bookings.read'); return core.q(ctx, `SELECT w.*, c.name, i.name AS service FROM waitlist w JOIN customers c ON c.id = w.customer_id JOIN catalogue_items i ON i.id = w.item_id WHERE w.business_id = $1 AND w.status IN ('waiting','offered') ORDER BY w.created_at`, [bid]); } });
route({ method: 'POST', path: `${B}/wa/running-late`, tag: 'whatsapp-retention', summary: 'Tell the next customers the salon (or one stylist) is running late', mcp: 'wa_running_late',
  body: z.object({ minutes: z.number().int().min(5).max(180), staff_id: zId.nullable().optional(), hours_ahead: z.number().min(0.5).max(6).optional() }), handler: ({ ctx, bid, body }) => wa.salonRunningLate(ctx, bid, body) });
route({ method: 'POST', path: `${B}/wa/disruption`, tag: 'whatsapp-retention', summary: 'Stylist on leave or salon closed on a day: affected customers get keep-the-time / reschedule options', mcp: 'wa_disruption',
  body: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), staff_id: zId.nullable().optional(), closure: z.boolean().optional(), reason: z.string().max(120).nullable().optional() }), handler: ({ ctx, bid, body }) => wa.salonDisruption(ctx, bid, body) });
route({ method: 'POST', path: `${B}/wa/journeys/run`, tag: 'whatsapp-retention', summary: 'Run the lifecycle journeys for this salon now (normally hourly)', mcp: 'wa_run_journeys',
  handler: ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'campaigns.write'); return wa.runJourneys(ctx, bid); } });

// ───────── Campaigns, hold-outs, growth (spec §9.3–9.5, §19, §25) ─────────
route({ method: 'POST', path: `${B}/wa/campaigns/estimate`, tag: 'whatsapp-growth', summary: 'Reach and cost before sending a campaign: audience, hold-out, price, expected bookings and revenue', mcp: 'wa_campaign_estimate',
  body: z.object({ segment: z.object({ key: z.string(), params: z.record(z.string(), z.any()).optional() }) }), handler: ({ ctx, bid, body }) => wa.campaignEstimate(ctx, bid, body.segment) });
route({ method: 'GET', path: `${B}/wa/campaigns/:id/results`, tag: 'whatsapp-growth', summary: 'Campaign results per A/B variant (winner by bookings, not reads) and uplift against the hold-out', mcp: 'wa_campaign_results',
  handler: ({ ctx, bid, params }) => wa.campaignResults(ctx, bid, params.id) });
route({ method: 'GET', path: `${B}/wa/uplift`, tag: 'whatsapp-growth', summary: 'Incremental revenue of a journey or campaign type vs its hold-out (network estimate for small salons)', mcp: 'wa_uplift',
  query: z.object({ type: z.string(), from: z.string(), to: z.string() }), handler: ({ ctx, bid, query }) => { core.requirePerm(ctx, bid, 'dashboard.read'); return wa.uplift(ctx, bid, query); } });
route({ method: 'GET', path: `${B}/wa/stylists/links`, tag: 'whatsapp-growth', summary: 'Personal booking links and WhatsApp links per stylist (promote mode)', mcp: 'wa_stylist_links', handler: ({ ctx, bid }) => wa.stylistLinks(ctx, bid) });
route({ method: 'GET', path: `${B}/wa/stylists/board`, tag: 'whatsapp-growth', summary: 'Stylist leaderboard (promote) or load view (balanced): share of bookings, new clients, rebook rate, ratings', mcp: 'wa_stylist_board',
  query: z.object({ days: z.coerce.number().int().max(365).optional() }), handler: ({ ctx, bid, query }) => wa.stylistBoard(ctx, bid, query.days) });
route({ method: 'GET', path: `${B}/wa/empty-slots`, tag: 'whatsapp-growth', summary: 'Tomorrow\'s free capacity and the customers due for a visit who could fill it', mcp: 'wa_empty_slots',
  handler: ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'campaigns.read'); return wa.emptySlotCandidates(ctx, bid); } });
route({ method: 'GET', path: `${B}/wa/suggestions`, tag: 'whatsapp-growth', summary: 'Growth suggestions (next best actions) with expected impact and cost', mcp: 'wa_list_suggestions',
  handler: ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'campaigns.read'); return core.q(ctx, `SELECT * FROM wa.suggestions WHERE business_id = $1 ORDER BY created_at DESC LIMIT 50`, [bid]); } });
route({ method: 'POST', path: `${B}/wa/suggestions/generate`, tag: 'whatsapp-growth', summary: 'Generate this week\'s suggestions now (each becomes an owner approval, also sent as WhatsApp buttons)', mcp: 'wa_generate_suggestions',
  handler: ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'campaigns.write'); return wa.generateSuggestions(ctx, bid); } });
route({ method: 'POST', path: `${B}/wa/gift-vouchers`, tag: 'whatsapp-growth', summary: 'Create a gift voucher: paid ones (no minimum) are sent at once; unpaid get a UPI link to the buyer', mcp: 'wa_create_gift_voucher',
  body: z.object({ buyer_phone: z.string(), buyer_name: z.string().nullable().optional(), recipient_phone: z.string(), recipient_name: z.string().nullable().optional(), amount_paise: z.number().int().min(10000).max(10000000), message: z.string().max(300).nullable().optional(), paid: z.boolean().optional(), promotional: z.boolean().optional() }),
  handler: ({ ctx, bid, body }) => wa.createGiftVoucher(ctx, bid, body) });
route({ method: 'POST', path: `${B}/wa/gift-vouchers/:id/mark-paid`, tag: 'whatsapp-growth', summary: 'Buyer paid by UPI: send the gift to the recipient', mcp: 'wa_gift_mark_paid',
  handler: async ({ ctx, bid, params }) => { core.requirePerm(ctx, bid, 'billing.write'); await core.q(ctx, 'UPDATE wa.gift_vouchers SET paid = true WHERE id = $1 AND business_id = $2', [params.id, bid]); return wa.sendGiftVoucher(ctx, bid, params.id); } });
route({ method: 'POST', path: `${B}/wa/your-look`, tag: 'whatsapp-growth', summary: 'Send the customer their "your look" photo (only with their consent)', mcp: 'wa_send_your_look',
  body: z.object({ customer_id: zId, media_url: z.string().url(), consent: z.boolean() }), handler: ({ ctx, bid, body }) => wa.sendYourLook(ctx, bid, body) });

// ───────── WhatsApp catalogue (spec §7, §22 G7) ─────────
route({ method: 'GET', path: '/wa/feed/:bid/products.csv', tag: 'whatsapp-catalogue', summary: 'Public product feed for Meta Commerce Manager (services, retail, memberships) built live from the menu', public: true, raw: true, noTx: true,
  handler: async ({ params }) => {
    const bid = params.bid;
    wa.assertFeedBusiness(bid);
    const feed = await core.withTx(core.SYSTEM, async (ctx) => {
      const f = await core.flags(ctx, bid);
      if (!f['whatsapp.catalogue']) throw core.notFound('Feed');
      return wa.productFeed(ctx, bid);
    });
    return new Response(feed.csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'public, max-age=900' } });
  } });
route({ method: 'GET', path: `${B}/wa/catalogue`, tag: 'whatsapp-catalogue', summary: 'Catalogue status: feed URL, item count, in sync or not, last sync result', mcp: 'wa_catalogue_status', handler: ({ ctx, bid }) => wa.catalogStatus(ctx, bid) });
route({ method: 'PUT', path: `${B}/wa/catalogue`, tag: 'whatsapp-catalogue', summary: 'Set the provider catalogue id (ChatSync whatsapp_catalog_id) for this salon', mcp: 'wa_set_catalogue',
  body: z.object({ catalog_id: z.string().min(1).max(64).nullable() }), handler: ({ ctx, bid, body }) => wa.setCatalog(ctx, bid, body.catalog_id) });
route({ method: 'POST', path: `${B}/wa/catalogue/sync`, tag: 'whatsapp-catalogue', summary: 'Sync the catalogue now and pull new catalogue orders', mcp: 'wa_sync_catalogue',
  handler: async ({ ctx, bid }) => { core.requirePerm(ctx, bid, 'catalogue.write'); return { sync: await wa.syncCatalog(ctx, bid, { force: true }), orders: await wa.pollCatalogOrders(ctx, bid) }; } });

// ───────── Metrics, reports, Control Centre (spec §10) ─────────
route({ method: 'GET', path: `${B}/wa/metrics`, tag: 'whatsapp-metrics', summary: 'WhatsApp results: messages and cost by category, delivered/read/replied, chat bookings and revenue, first-reply time, bot containment and drop-off, recovered bookings, no-shows, referrals, reviews, opt-outs, uplift vs hold-out, ROI, AI spend, number health', mcp: 'wa_metrics',
  query: z.object({ from: z.string().optional(), to: z.string().optional(), days: z.coerce.number().int().min(1).max(365).optional() }),
  handler: ({ ctx, bid, query }) => { core.requirePerm(ctx, bid, 'dashboard.read'); return query.from && query.to ? wa.waMetrics(ctx, bid, query.from, query.to) : wa.waDashboard(ctx, bid, query.days ?? 30); } });
route({ method: 'GET', path: `${A}/wa/overview`, tag: 'whatsapp-metrics', summary: 'Control Centre: every client\'s WhatsApp health and results with alerts, network totals, best journeys to roll out, Mode A cost per salon', mcp: 'wa_agency_overview',
  query: z.object({ days: z.coerce.number().int().min(1).max(365).optional() }), handler: ({ ctx, params, query }) => wa.agencyWhatsApp(ctx, params.aid, query.days) });
route({ method: 'POST', path: `${B}/wa/owner-assistant`, tag: 'whatsapp-metrics', summary: 'Ask the owner assistant a question (same answers the owner gets on WhatsApp; actions become approvals)', mcp: 'wa_owner_assistant',
  body: z.object({ text: z.string().min(2).max(300) }), handler: async ({ ctx, bid, body }) => { core.requirePerm(ctx, bid, 'dashboard.read'); return { answer: await wa.ownerAnswer(ctx, bid, body.text) }; } });

// ───────── Operations: intake form, onboarding gaps, operations queue (spec §20, §28) ─────────
route({ method: 'GET', path: `${B}/intake`, tag: 'operations-queue', summary: 'Salon intake form (docs/SALON_ONBOARDING.md A–I): fields, answers so far, ★ items still missing', mcp: 'wa_get_intake', handler: ({ ctx, bid }) => wa.getIntake(ctx, bid) });
route({ method: 'PUT', path: `${B}/intake`, tag: 'operations-queue', summary: 'Save intake answers (merged); apply=true also writes them into the salon\'s profile, switches and FAQ (a mode switch by an agent needs approval)', mcp: 'wa_save_intake',
  body: z.object({ answers: z.record(z.string(), z.any()), apply: z.boolean().optional() }), handler: ({ ctx, bid, body }) => wa.saveIntake(ctx, bid, body.answers, { apply: body.apply }) });
route({ method: 'GET', path: `${A}/onboarding-gaps`, tag: 'operations-queue', summary: 'What each client still needs before go-live: checklist steps and ★ intake items', mcp: 'onboarding_gaps', handler: ({ ctx, params }) => wa.onboardingGaps(ctx, params.aid) });
route({ method: 'GET', path: `${A}/ops-queue`, tag: 'operations-queue', summary: 'Operations queue: one prioritised to-do list across all clients, each item with the tools that fix it', mcp: 'ops_queue', handler: ({ ctx, params }) => wa.opsQueue(ctx, params.aid) });
