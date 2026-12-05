import { one, q, requirePerm, type Ctx } from '../context.ts';
import { AppError, badRequest, notFound } from '../errors.ts';
import { addDays, localDate, renderTemplate } from '../util.ts';
import { audit } from '../services/audit.ts';
import { quoteBooking } from '../services/availability.ts';
import { flags } from '../services/flags.ts';
import { appLink, bookFromChat, cancelFromChat, cardSummary, categoriesWithItems, findSlots, hoursInfo, leadFromChat, offersList, priceText, pricesText, rescheduleFromChat, upcomingFor } from './actions.ts';
import { aiReply } from './ai.ts';
import { windowOpen, type Conversation } from './conversations.ts';
import { ensureCustomer, setInboundHandler, type InboundContext } from './inbound.ts';
import { alertOwner, requestHandover } from './inbox.ts';
import { BTN } from './library.ts';
import { parseRef, stripRef } from './chatlinks.ts';
import { handleLoginMessage, LOGIN_RE } from './login.ts';
import { dateLabel, detectIntent, isInappropriate, norm, rupee, type Intent } from './nlu.ts';
import { salonPack, TYPE_PACKS } from './packs.ts';
import { agentNeedsApproval } from './policy.ts';
import { queueOutgoing, type Render } from './send.ts';
import { registerApprovalExecutor, requestApproval } from '../services/approvals.ts';

/* ───────────────────────── Flows as data (spec §6.1) ───────────────────────── */

export interface FlowNode { type: 'message' | 'buttons' | 'ask' | 'handover' | 'end'; text: string; buttons?: { title: string; next: string }[]; var?: string; next?: string; reason?: string }
export interface FlowDefinition {
  greeting: string;
  /** main menu buttons (max 3); default from the salon type pack */
  menu?: { id: string; title: string }[];
  /** the "More" list (numbered): built-in ids prices, card, appointments, location, bridal, human, offers, book */
  more: string[];
  /** keyword triggers that open a custom node */
  triggers: { keywords: string[]; node: string }[];
  nodes: Record<string, FlowNode>;
  booking: { days: number; max_slots: number };
}

export const BUILTINS = ['book', 'prices', 'offers', 'card', 'appointments', 'location', 'bridal', 'human', 'menu', 'more', 'wait_time', 'portfolio'];
const MORE_TITLES: Record<string, string> = { book: 'Book appointment', prices: 'Services & prices', offers: 'Offers', card: 'My card & points', appointments: 'My appointments', location: 'Location & hours', bridal: 'Bridal / party enquiry', human: 'Talk to us', wait_time: 'Wait time', portfolio: 'See our work' };

export const DEFAULT_FLOW: FlowDefinition = {
  greeting: 'Hi{{name_part}}! Welcome to {{salon}}. How can we help you today?',
  more: ['prices', 'card', 'appointments', 'location', 'bridal', 'human'],
  triggers: [], nodes: {}, booking: { days: 7, max_slots: 9 },
};

export function validateFlow(def: FlowDefinition): string[] {
  const errs: string[] = [];
  if (!def || typeof def !== 'object') return ['Flow must be an object'];
  if (!def.greeting) errs.push('greeting is required');
  if ((def.menu ?? []).length > 3) errs.push('menu: at most 3 buttons (ChatSync limit)');
  for (const b of def.menu ?? []) if (b.title.length > 20) errs.push(`menu button "${b.title}" is longer than 20 characters`);
  for (const m of def.more ?? []) if (!BUILTINS.includes(m) && !def.nodes?.[m]) errs.push(`more: unknown item ${m}`);
  const target = (t: string) => BUILTINS.includes(t.replace(/^builtin:/, '')) || !!def.nodes?.[t];
  for (const [id, n] of Object.entries(def.nodes ?? {})) {
    if (!['message', 'buttons', 'ask', 'handover', 'end'].includes(n.type)) errs.push(`node ${id}: unknown type ${n.type}`);
    if (!n.text) errs.push(`node ${id}: text is required`);
    if (n.type === 'buttons') {
      if (!n.buttons?.length || n.buttons.length > 3) errs.push(`node ${id}: 1 to 3 buttons`);
      for (const b of n.buttons ?? []) { if (b.title.length > 20) errs.push(`node ${id}: button "${b.title}" too long`); if (!target(b.next)) errs.push(`node ${id}: button goes to unknown ${b.next}`); }
    }
    if (n.type === 'ask' && !n.var) errs.push(`node ${id}: ask needs var`);
    if (n.next && !target(n.next)) errs.push(`node ${id}: next ${n.next} does not exist`);
  }
  for (const t of def.triggers ?? []) if (!def.nodes?.[t.node]) errs.push(`trigger goes to unknown node ${t.node}`);
  return errs;
}

export async function getFlow(ctx: Ctx, bid: string, opts: { draft?: boolean } = {}): Promise<{ version: number | null; definition: FlowDefinition; status: string }> {
  const row = await one(ctx, `SELECT version, definition, status FROM wa.flows WHERE business_id = $1 AND status = $2 ORDER BY version DESC LIMIT 1`, [bid, opts.draft ? 'draft' : 'published']);
  if (row) return { version: row.version, definition: { ...DEFAULT_FLOW, ...row.definition }, status: row.status };
  if (opts.draft) return getFlow(ctx, bid);
  return { version: null, definition: DEFAULT_FLOW, status: 'default' };
}

export async function flowOverview(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'inbox.read');
  const versions = await q(ctx, 'SELECT version, status, note, created_by, created_at, published_at FROM wa.flows WHERE business_id = $1 ORDER BY version DESC LIMIT 50', [bid]);
  return { published: await getFlow(ctx, bid), draft: (await one(ctx, `SELECT version, definition FROM wa.flows WHERE business_id = $1 AND status = 'draft'`, [bid])) ?? null, versions, builtins: BUILTINS, pack: await salonPack(ctx, bid) };
}

export async function saveFlowDraft(ctx: Ctx, bid: string, definition: FlowDefinition, note?: string) {
  requirePerm(ctx, bid, 'flags.write_owner');
  const def = { ...DEFAULT_FLOW, ...definition };
  const errs = validateFlow(def);
  if (errs.length) throw badRequest(`Flow problems: ${errs.join('; ')}`, { problems: errs });
  const draft = await one(ctx, `SELECT id, version FROM wa.flows WHERE business_id = $1 AND status = 'draft'`, [bid]);
  let row;
  if (draft) row = await one(ctx, `UPDATE wa.flows SET definition = $2, note = $3, created_by = $4, created_at = $5 WHERE id = $1 RETURNING version, status`, [draft.id, JSON.stringify(def), note ?? null, ctx.actor.name, ctx.now]);
  else {
    const v = (await one<{ v: number }>(ctx, 'SELECT coalesce(max(version), 0)::int + 1 AS v FROM wa.flows WHERE business_id = $1', [bid]))!.v;
    row = await one(ctx, `INSERT INTO wa.flows (business_id, version, status, definition, note, created_by, created_at) VALUES ($1,$2,'draft',$3,$4,$5,$6) RETURNING version, status`, [bid, v, JSON.stringify(def), note ?? null, ctx.actor.name, ctx.now]);
  }
  await audit(ctx, { business_id: bid, action: 'wa.flow.draft', entity: 'wa_flow', entity_id: String(row.version), after: { note } });
  return { ...row, problems: [] };
}

/** Publishing to live customers needs a human approval when an AI agent asks (policy `flow.publish`). */
export async function publishFlow(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'flags.write_owner');
  const draft = await one(ctx, `SELECT * FROM wa.flows WHERE business_id = $1 AND status = 'draft'`, [bid]);
  if (!draft) throw badRequest('No draft to publish');
  const agencyId = (await one(ctx, 'SELECT agency_id FROM businesses WHERE id = $1', [bid]))!.agency_id;
  if (await agentNeedsApproval(ctx, agencyId, 'flow.publish')) {
    const ap = await requestApproval(ctx, { business_id: bid, type: 'wa.flow.publish', summary: `Publish chatbot flow v${draft.version}${draft.note ? `: ${draft.note}` : ''}`, payload: { business_id: bid, version: draft.version } });
    return { approval_required: true, approval_id: ap.id, version: draft.version };
  }
  return doPublish(ctx, bid, draft.version);
}
async function doPublish(ctx: Ctx, bid: string, version: number) {
  await q(ctx, `UPDATE wa.flows SET status = 'archived' WHERE business_id = $1 AND status = 'published'`, [bid]);
  const r = await one(ctx, `UPDATE wa.flows SET status = 'published', published_at = $3 WHERE business_id = $1 AND version = $2 RETURNING version, status`, [bid, version, ctx.now]);
  await audit(ctx, { business_id: bid, action: 'wa.flow.publish', entity: 'wa_flow', entity_id: String(version) });
  return r;
}
registerApprovalExecutor('wa.flow.publish', (ctx, p: any) => doPublish(ctx, p.business_id, p.version));

/** Roll back = publish an earlier version again (as a new version, so history stays linear). */
export async function rollbackFlow(ctx: Ctx, bid: string, version: number) {
  requirePerm(ctx, bid, 'flags.write_owner');
  const old = await one(ctx, 'SELECT definition FROM wa.flows WHERE business_id = $1 AND version = $2', [bid, version]);
  if (!old) throw notFound('Flow version');
  await q(ctx, `DELETE FROM wa.flows WHERE business_id = $1 AND status = 'draft'`, [bid]);
  await saveFlowDraft(ctx, bid, old.definition, `rollback to v${version}`);
  return publishFlow(ctx, bid);
}

/* ───────────────────────── Sessions ───────────────────────── */

export interface Session { conversation_id: string; node: string | null; vars: any; updated_at: Date; nudges: number; ended_at: Date | null }
export async function getSession(ctx: Ctx, conv: Conversation): Promise<Session | null> {
  return one<Session>(ctx, 'SELECT * FROM wa.bot_sessions WHERE conversation_id = $1 AND ended_at IS NULL', [conv.id]);
}
export async function setSession(ctx: Ctx, conv: Conversation, node: string | null, vars: Record<string, unknown> = {}, opts: { replaceVars?: boolean } = {}) {
  await q(ctx, `INSERT INTO wa.bot_sessions (conversation_id, business_id, node, vars, path, updated_at, started_at, nudges) VALUES ($1,$2,$3,$4,ARRAY[$3]::text[],$5,$5,0)
    ON CONFLICT (conversation_id) DO UPDATE SET node = $3, vars = CASE WHEN $6 THEN $4 ELSE wa.bot_sessions.vars || $4 END, path = (wa.bot_sessions.path || ARRAY[$3]::text[])[greatest(1, array_length(wa.bot_sessions.path, 1) - 30):],
      updated_at = $5, ended_at = NULL, nudges = CASE WHEN $3 LIKE 'book.%' THEN wa.bot_sessions.nudges ELSE 0 END`,
    [conv.id, conv.business_id, node ?? 'idle', JSON.stringify(vars), ctx.now, !!opts.replaceVars]);
}
const SESSION_IDLE_MS = 30 * 60_000;

/* ───────────────────────── Sending helpers ───────────────────────── */

type Opt = { id: string; title: string };
async function say(ctx: Ctx, conv: Conversation, render: Render, extra: { ref?: string | null; type?: string } = {}) {
  return queueOutgoing(ctx, { business_id: conv.business_id, conversation: conv, source: 'bot', type: extra.type ?? 'service_reply', render, ref: extra.ref ?? null });
}
const text = (ctx: Ctx, conv: Conversation, body: string) => say(ctx, conv, { kind: 'text', body });
/**
 * Choices as buttons only: customers tap, never type. ChatSync allows 3 reply buttons and no list messages (gap G3),
 * so longer lists come in pages of 2 + "More ▸" (the last page shows up to 3). Numbers and titles typed by hand
 * still work. `footer` (e.g. a link to the full menu) is shown on the first page only.
 */
export const MORE_TITLE = 'More ▸';
export function pageButtons(opts: Opt[], page: number) {
  const start = page * 2;
  const btn = (i: number) => ({ id: `opt:${i}`, title: opts[i].title.slice(0, 20) });
  if (opts.length - start <= 3) return opts.slice(start, start + 3).map((_, k) => btn(start + k));
  return [btn(start), btn(start + 1), { id: 'opt:more', title: MORE_TITLE }];
}
async function choose(ctx: Ctx, conv: Conversation, body: string, opts: Opt[], node: string, vars: Record<string, unknown> = {}, o: { footer?: string | null; page?: number } = {}) {
  const page = o.page ?? 0;
  await setSession(ctx, conv, node, { ...vars, options: opts, page, choose_body: body });
  return say(ctx, conv, { kind: 'buttons', body: page === 0 && o.footer ? `${body}\n\n${o.footer}` : body, buttons: pageButtons(opts, page) });
}
function pickOption(session: Session | null, a: InboundContext): Opt | null {
  const opts: Opt[] = session?.vars?.options ?? [];
  if (!opts.length) return null;
  if (a.buttonId?.startsWith('opt:')) return opts[Number(a.buttonId.slice(4))] ?? null;
  const n = a.text.trim().match(/^(\d{1,2})[.)]?$/);
  if (n) return opts[Number(n[1]) - 1] ?? null;
  const t = norm(a.text);
  return opts.find((o) => norm(o.title) === t) ?? null;
}

/* ───────────────────────── Actions (buttons from journeys and menus) ───────────────────────── */

export interface ActionContext { ctx: Ctx; conv: Conversation; a: InboundContext; ref: string | null; mode: 'A' | 'B' }
type ActionFn = (x: ActionContext) => Promise<unknown>;
const actions = new Map<string, ActionFn>();
/** Later build steps (reviews, waitlist, referral, approvals…) add their button actions here. */
export function registerAction(name: string, fn: ActionFn) { actions.set(name, fn); }
type NodeFn = (ctx: Ctx, conv: Conversation, session: Session, a: InboundContext) => Promise<boolean>;
const nodeHandlers: [string, NodeFn][] = [];
/** Session nodes owned by other modules (e.g. 'review.' waiting for "what went wrong"); they work in Mode A too. */
export function registerNodeHandler(prefix: string, fn: NodeFn) { nodeHandlers.push([prefix, fn]); }
/** Hooks that may take a message before the bot (e.g. the owner answering an approval). Return true when handled. */
type PreFn = (a: InboundContext) => Promise<boolean>;
const preHandlers: PreFn[] = [];
export function registerPreHandler(fn: PreFn) { preHandlers.push(fn); }

const TITLE_TO_ACTION = new Map(Object.values(BTN).map((b) => [b.title.toLowerCase(), b.id.slice(4)]));

/** Button id → action + ref. Template quick replies may come back as just the title: the ref then comes from the message replied to. */
async function resolveAction(ctx: Ctx, a: InboundContext): Promise<{ action: string; ref: string | null } | null> {
  const id = a.buttonId;
  if (id?.startsWith('act:')) { const [, action, ...rest] = id.split(':'); return { action, ref: rest.join(':') || null }; }
  if (a.event.message.kind !== 'button') return null;
  const action = TITLE_TO_ACTION.get(a.event.message.title.toLowerCase()) ?? (id ? TITLE_TO_ACTION.get(id.toLowerCase()) : undefined);
  if (!action) return null;
  let ref: string | null = null;
  if (a.event.reply_to) ref = (await one(ctx, `SELECT payload->>'ref' AS ref FROM wa.messages WHERE number_id = $1 AND provider_message_id = $2`, [a.number.id, a.event.reply_to]))?.ref ?? null;
  return { action, ref };
}

/* ───────────────────────── Dispatcher ───────────────────────── */

export async function onCustomerMessage(a: InboundContext) {
  const { ctx, conv } = a;
  const bid = conv.business_id;
  const f = await flags(ctx, bid);
  const mode = a.number.mode;
  const login = a.text.match(LOGIN_RE);
  if (login) { await handleLoginMessage(ctx, conv, login[1]); return; }
  for (const pre of preHandlers) if (await pre(a)) return;
  // private contacts (the owner's personal chats, the approver's own chat) are never answered by the bot or the AI
  if (conv.private) return;
  const act = await resolveAction(ctx, a);
  if (act && actions.has(act.action)) { await actions.get(act.action)!({ ctx, conv, a, ref: act.ref, mode }); return; }
  {
    const s0 = await getSession(ctx, conv);
    const h = s0?.node ? nodeHandlers.find(([p]) => s0.node!.startsWith(p)) : null;
    if (s0 && h && ctx.now.getTime() - new Date(s0.updated_at).getTime() < 24 * 3600_000 && await h[1](ctx, conv, s0, a)) return;
  }
  if (mode === 'A') return serviceReplies(a);
  // a person is handling this chat
  if (conv.bot_paused_until && new Date(conv.bot_paused_until) > ctx.now) return;
  if (!f['whatsapp.chatbot']) {
    await requestHandover(ctx, conv, 'chatbot is off for this salon');
    await afterHoursNote(ctx, conv, true);
    return;
  }
  if (isInappropriate(a.text)) { await aiReply(ctx, conv, a.text); return; }
  if (a.event.message.kind === 'media' && ['audio', 'voice'].includes(a.event.message.media_type)) {
    // voice notes: transcription adapter not connected yet (switch whatsapp.voice_transcription)
    await say(ctx, conv, { kind: 'buttons', body: 'Sorry, we can\'t listen to voice notes here yet. Tap below: we\'ll call you back, or book in a few taps.', buttons: [BTN.callme, BTN.book, BTN.menu] });
    return;
  }
  if (a.event.message.kind === 'media') {
    await text(ctx, conv, 'Thanks for the photo! We\'ve saved it to your chat; if it is a design or reference, the team will attach it to your booking.');
    await q(ctx, `UPDATE wa.conversations SET labels = array_append(array_remove(labels, 'photo'), 'photo') WHERE id = $1`, [conv.id]);
    return;
  }
  if (a.event.message.kind === 'order') return catalogueOrder(a);
  // first contact from an unknown number: it becomes a lead (spec §6.6)
  if (!conv.customer_id && !conv.lead_id) {
    const ref = parseRef(a.text).ref;
    if (ref) await q(ctx, `UPDATE wa.conversations SET source = coalesce(source, $2) WHERE id = $1`, [conv.id, `ref:${ref.toLowerCase()}`]);
    conv.source = conv.source ?? (ref ? `ref:${ref.toLowerCase()}` : null);
    await leadFromChat(ctx, conv, { interest: null, notes: a.text.slice(0, 300) });
    if (ref?.toLowerCase().startsWith('ref-')) {
      const { attachReferral } = await import('./retention.ts');
      await attachReferral(ctx, conv, ref.slice(4));
      return;
    }
  }
  const session = await getSession(ctx, conv);
  const fresh = session && ctx.now.getTime() - new Date(session.updated_at).getTime() < SESSION_IDLE_MS;
  if (session && fresh && session.node && session.node !== 'idle' && session.node !== 'ai') {
    if (await continueSession(ctx, conv, session, a)) return;
  }
  const intent = detectIntent(stripRef(a.text));
  const flow = (await getFlow(ctx, bid, { draft: !!session?.vars?.use_draft })).definition;
  const trig = flow.triggers.find((t) => t.keywords.some((k) => norm(a.text).includes(norm(k))));
  if (trig) return runNode(ctx, conv, flow, trig.node);
  // the button bot handles exact intents; free text with details goes to the AI when it is on
  const detailed = a.text.trim().split(/\s+/).length > 3;
  if (f['whatsapp.ai'] && (detailed || intent === 'unknown') && !['greeting', 'menu', 'thanks'].includes(intent) && a.event.message.kind === 'text') {
    if (await aiReply(ctx, conv, a.text)) return;
  }
  const own = await matchFaq(ctx, bid, a.text, { ownOnly: true });
  if (own) { await text(ctx, conv, own); return; }
  if (intent !== 'unknown') return startIntent(ctx, conv, intent, a);
  const faq = await matchFaq(ctx, bid, a.text);
  if (faq) { await text(ctx, conv, faq); return; }
  return sendMenu(ctx, conv, { sorry: true });
}

async function startIntent(ctx: Ctx, conv: Conversation, intent: Intent | string, a?: InboundContext) {
  const bid = conv.business_id;
  switch (intent) {
    case 'greeting': case 'menu': return sendMenu(ctx, conv);
    case 'thanks': return say(ctx, conv, { kind: 'buttons', body: 'You\'re welcome! 😊', buttons: [BTN.book, BTN.menu] });
    case 'book': return startBooking(ctx, conv);
    case 'prices': {
      const cats = await categoriesWithItems(ctx, bid);
      if (cats.length > 1) return choose(ctx, conv, 'Which services would you like to see?', cats.map((c) => ({ id: c.name, title: c.name })), 'prices.category');
      return say(ctx, conv, { kind: 'buttons', body: (await pricesText(ctx, bid)) || 'Our menu is being updated.', buttons: [BTN.book, BTN.offers, BTN.menu] });
    }
    case 'offers': {
      const o = await offersList(ctx, bid);
      return say(ctx, conv, { kind: 'buttons', body: o.length ? `Current offers:\n${o.map((x) => `• ${x.text}`).join('\n')}` : 'No offers running right now, but our regular prices are great value!', buttons: [BTN.book, BTN.menu] });
    }
    case 'card': {
      if (!conv.customer_id) return say(ctx, conv, { kind: 'buttons', body: 'You don\'t have a card with us yet: it starts with your first visit.', buttons: [BTN.book, BTN.menu] });
      const c = await cardSummary(ctx, conv.customer_id);
      const links = await import('../services/urls.ts').then((m) => m.customerLinks(ctx, bid, conv.customer_id));
      return say(ctx, conv, { kind: 'buttons', body: `Your card: ${c.text}.${links.card_url ? `\nFull card: ${links.card_url}` : ''}`, buttons: [BTN.book, BTN.topup, BTN.menu] });
    }
    case 'appointments': case 'cancel': case 'reschedule': {
      const list = conv.customer_id ? await upcomingFor(ctx, bid, conv.customer_id) : [];
      if (!list.length) return say(ctx, conv, { kind: 'buttons', body: 'You have no upcoming appointments.', buttons: [BTN.book, BTN.menu] });
      const b = list[0];
      const others = list.length > 1 ? `\n(and ${list.length - 1} more: ${list.slice(1).map((x) => `${x.services}, ${x.when}`).join('; ')})` : '';
      return say(ctx, conv, { kind: 'buttons', body: `Your next appointment: ${b.services}, ${b.when}${b.staff ? ` with ${b.staff}` : ''}.${others}`, buttons: b.can_change ? [BTN.reschedule, BTN.cancel, BTN.menu] : [BTN.menu, BTN.human] }, { ref: b.id });
    }
    case 'hours': case 'location': {
      const h = await hoursInfo(ctx, bid);
      return say(ctx, conv, { kind: 'buttons', body: `${h.text}${h.address ? `\n📍 ${h.address}` : ''}${h.maps_url ? `\n${h.maps_url}` : ''}${h.phone ? `\n📞 ${h.phone}` : ''}`, buttons: [BTN.book, BTN.menu] });
    }
    case 'human': {
      await requestHandover(ctx, conv, 'customer asked for a person');
      if (!(await afterHoursNote(ctx, conv, true))) await text(ctx, conv, 'Sure! A team member will reply here shortly.');
      return;
    }
    case 'late': {
      await q(ctx, `UPDATE wa.conversations SET labels = array_append(array_remove(labels, 'running_late'), 'running_late') WHERE id = $1`, [conv.id]);
      return text(ctx, conv, 'No problem, we\'ve told the team you are running late. See you soon!');
    }
    case 'bridal': return startQuestions(ctx, conv, 'bridal');
    case 'more': {
      const flow = (await getFlow(ctx, bid)).definition;
      return choose(ctx, conv, 'What would you like?', flow.more.map((m) => ({ id: m, title: MORE_TITLES[m] ?? flow.nodes[m]?.text.slice(0, 20) ?? m })), 'more');
    }
    case 'wait_time': {
      const r = await one<{ n: number }>(ctx, `SELECT count(*)::int AS n FROM bookings WHERE business_id = $1 AND status IN ('confirmed','arrived') AND start_at BETWEEN $2 AND $3`, [bid, new Date(ctx.now.getTime() - 30 * 60_000), new Date(ctx.now.getTime() + 60 * 60_000)]);
      return say(ctx, conv, { kind: 'buttons', body: `Right now about ${r?.n ?? 0} ${r?.n === 1 ? 'customer is' : 'customers are'} booked in the next hour (about ${(r?.n ?? 0) * 20} min wait for a walk-in). Book a slot to skip the queue.`, buttons: [BTN.book, BTN.prices] });
    }
    case 'portfolio': return say(ctx, conv, { kind: 'buttons', body: `See our work: ${await appLink(ctx, bid, '/gallery')}`, buttons: [{ id: 'act:bridal', title: 'Bridal enquiry' }, BTN.human] });
    case 'faq': return sendMenu(ctx, conv);
    default: return sendMenu(ctx, conv, { sorry: true });
  }
}

async function sendMenu(ctx: Ctx, conv: Conversation, opts: { sorry?: boolean } = {}) {
  const bid = conv.business_id;
  const flow = (await getFlow(ctx, bid)).definition;
  const pack = await salonPack(ctx, bid);
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [bid]);
  const first = conv.name && conv.name !== 'WhatsApp contact' ? conv.name.split(' ')[0] : '';
  let body = renderTemplate(flow.greeting, { salon: b?.name, name_part: first ? ` ${first}` : '' });
  if (opts.sorry) body = `Sorry, I didn't get that. ${body}`;
  if (pack.asks_type_first) body += '\nWhat are you looking for today?';
  const h = await hoursInfo(ctx, bid);
  if (!h.open_now && h.next_open) body += `\n(We're closed right now: open ${h.next_open.label} at ${h.next_open.time}. You can still book here.)`;
  await setSession(ctx, conv, 'menu', {});
  return say(ctx, conv, { kind: 'buttons', body, buttons: (flow.menu ?? pack.menu).slice(0, 3) });
}

/** After hours: instant reply, human requests queued for opening time. Returns true when a note was sent. */
async function afterHoursNote(ctx: Ctx, conv: Conversation, human: boolean) {
  if (!(await flags(ctx, conv.business_id))['whatsapp.after_hours_reply']) return false;
  const h = await hoursInfo(ctx, conv.business_id);
  if (h.open_now) return false;
  const when = h.next_open ? `${h.next_open.label} at ${h.next_open.time}` : 'when we open';
  await say(ctx, conv, { kind: 'buttons', body: `We're closed right now${human ? `; a team member will reply ${when}` : ''}. Meanwhile you can book or see prices here.`, buttons: [BTN.book, BTN.prices] }, { type: 'after_hours' });
  return true;
}

async function matchFaq(ctx: Ctx, bid: string, t: string, opts: { ownOnly?: boolean } = {}): Promise<string | null> {
  const n = norm(t);
  const rows = await q(ctx, 'SELECT id, keywords, answer FROM wa.faq WHERE business_id = $1 AND active', [bid]);
  const pack = await salonPack(ctx, bid);
  const all = [...rows.map((r) => ({ id: r.id as string | null, keywords: r.keywords as string[], answer: r.answer as string })), ...(opts.ownOnly ? [] : pack.faqs.map((x) => ({ id: null, keywords: x.keywords, answer: x.a })))];
  const hit = all.find((x) => x.keywords.some((k) => n.includes(norm(k))));
  if (hit?.id) await q(ctx, 'UPDATE wa.faq SET hits = hits + 1 WHERE id = $1', [hit.id]);
  return hit?.answer ?? null;
}

/* ───────────────────────── Booking by buttons (spec §6.3) ───────────────────────── */

async function startBooking(ctx: Ctx, conv: Conversation, preset: { item_id?: string; reschedule_id?: string } = {}): Promise<unknown> {
  const bid = conv.business_id;
  const pack = await salonPack(ctx, bid);
  if (pack.enquiry_first) return startQuestions(ctx, conv, 'bridal');
  if (preset.item_id) return askStaffOrDate(ctx, conv, { item_id: preset.item_id, reschedule_id: preset.reschedule_id ?? null });
  // family on one phone (spec §17): several profiles share the number; ask who the booking is for
  if (!preset.reschedule_id && !(preset as any).for_chosen) {
    const fam = await q(ctx, `SELECT id, name FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY created_at`, [bid, conv.phone]);
    if (fam.length > 1) return choose(ctx, conv, 'Who is this booking for?', [...fam.map((c) => ({ id: c.id, title: c.name })), { id: 'new', title: 'Someone else' }], 'book.for');
  }
  const cats = await categoriesWithItems(ctx, bid);
  if (!cats.length) return say(ctx, conv, { kind: 'buttons', body: 'Our online menu is being set up. Tap below and a team member will book you in.', buttons: [BTN.callme, BTN.human] });
  const all = cats.flatMap((c) => c.items);
  if (all.length <= 3) return choose(ctx, conv, 'What would you like to book?', all.map((i) => ({ id: i.id, title: serviceTitle(i) })), 'book.service');
  // first screen: "Same as last time" for a returning customer, the most booked services, then the full menu
  const forCustomer = (preset as any).for_customer_id ?? conv.customer_id;
  const last = forCustomer ? await one(ctx, `SELECT l.item_id, i.name, s.name AS staff FROM booking_lines l JOIN bookings b ON b.id = l.booking_id JOIN catalogue_items i ON i.id = l.item_id LEFT JOIN staff s ON s.id = l.staff_id
    WHERE b.business_id = $1 AND b.customer_id = $2 AND b.status IN ('completed','arrived','confirmed') ORDER BY b.start_at DESC LIMIT 1`, [bid, forCustomer]) : null;
  const ids = new Set(all.map((i) => i.id));
  const popular = (await q(ctx, `SELECT l.item_id FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE b.business_id = $1 AND b.start_at > $2 GROUP BY 1 ORDER BY count(*) DESC LIMIT 5`,
    [bid, new Date(ctx.now.getTime() - 90 * 86400000)])).map((r) => r.item_id as string).filter((id) => ids.has(id));
  const quick: Opt[] = [];
  if (last && ids.has(last.item_id)) quick.push({ id: last.item_id, title: 'Same as last time' });
  for (const id of [...popular, ...all.map((i) => i.id)]) {
    if (quick.length >= 2) break;
    if (!quick.some((x) => x.id === id)) quick.push({ id, title: serviceTitle(all.find((i) => i.id === id)!) });
  }
  quick.push({ id: '__all', title: 'Other services ▸' });
  const body = last && ids.has(last.item_id) ? `What would you like to book? Last time: ${last.name}${last.staff ? ` with ${last.staff}` : ''}.` : 'What would you like to book?';
  return choose(ctx, conv, body, quick, 'book.quick', {}, { footer: `Full menu with prices: ${await appLink(ctx, bid, '/book')}` });
}

function serviceTitle(i: { name: string } & Parameters<typeof priceText>[0]) {
  const price = priceText(i).replace(' (final price after a quick look)', '+');
  const t = `${i.name} ${price}`;
  return t.length <= 20 ? t : i.name.slice(0, 20);
}

/** A service was chosen: its variant (if several), then stylist or day. */
async function pickService(ctx: Ctx, conv: Conversation, itemId: string, rescheduleId: string | null = null) {
  const variants = await q(ctx, 'SELECT id, name, price_paise FROM item_variants WHERE item_id = $1 AND active ORDER BY sort, name', [itemId]);
  if (variants.length > 1) return choose(ctx, conv, 'Which one?', variants.map((v) => ({ id: v.id, title: `${v.name} (${rupee(v.price_paise)})` })), 'book.variant', { item_id: itemId, reschedule_id: rescheduleId });
  return askStaffOrDate(ctx, conv, { item_id: itemId, variant_id: variants[0]?.id ?? null, reschedule_id: rescheduleId });
}

/** Buttons in follow-ups: "Sat 10 am" books that time (straight to Please confirm); "Other times" opens the service's days. */
registerAction('book_item', async ({ ctx, conv, ref }) => { if (ref) await pickService(ctx, conv, ref); else await startBooking(ctx, conv); });
registerAction('book_slot', async ({ ctx, conv, ref }) => {
  const [itemId, startAt] = (ref ?? '').split('|');
  if (!itemId || !startAt) return startBooking(ctx, conv);
  const variants = await q(ctx, 'SELECT id FROM item_variants WHERE item_id = $1 AND active', [itemId]);
  if (variants.length > 1 || new Date(startAt) <= ctx.now) return pickService(ctx, conv, itemId);
  return confirmStep(ctx, conv, { item_id: itemId, variant_id: variants[0]?.id ?? null, start_at: startAt, date: localDate(new Date(startAt)) });
});

/** Every service category as a tap choice (one category: its services straight away). */
async function chooseCategory(ctx: Ctx, conv: Conversation) {
  const cats = await categoriesWithItems(ctx, conv.business_id);
  if (cats.length === 1) return chooseService(ctx, conv, cats[0].name);
  return choose(ctx, conv, 'Which kind of service?', cats.map((c) => ({ id: c.name, title: c.name })), 'book.category');
}

async function chooseService(ctx: Ctx, conv: Conversation, category: string): Promise<unknown> {
  const cat = (await categoriesWithItems(ctx, conv.business_id)).find((c) => c.name === category);
  if (!cat) return startBooking(ctx, conv);
  return choose(ctx, conv, `${category}: which service?`, cat.items.map((i) => ({ id: i.id, title: serviceTitle(i) })), 'book.service');
}

/** Stylist step obeys `stylists.mode` (spec §25): off and balanced never ask (balanced keeps a returning customer's stylist when free). */
async function askStaffOrDate(ctx: Ctx, conv: Conversation, vars: { item_id: string; variant_id?: string | null; reschedule_id?: string | null; staff_id?: string | null }) {
  const f = await flags(ctx, conv.business_id);
  const stylistMode = f['stylists.mode'];
  if (stylistMode === 'promote' && vars.staff_id === undefined) {
    const staff = await q(ctx, `SELECT id, name FROM staff WHERE business_id = $1 AND active AND (service_ids IS NULL OR $2 = ANY(service_ids)) ORDER BY sort, name LIMIT 8`, [conv.business_id, vars.item_id]);
    if (staff.length > 1) return choose(ctx, conv, 'Any stylist, or someone specific?', [{ id: 'any', title: 'Any stylist' }, ...staff.map((s) => ({ id: s.id, title: s.name }))], 'book.staff', vars);
  }
  let staffId = vars.staff_id ?? null;
  if (stylistMode === 'balanced' && f['stylists.respect_customer_preference'] && conv.customer_id && staffId === null) {
    staffId = (await one(ctx, `SELECT preferred_staff_id FROM customers WHERE id = $1`, [conv.customer_id]))?.preferred_staff_id ?? null;
  }
  const tz = (await one<{ timezone: string }>(ctx, 'SELECT timezone FROM businesses WHERE id = $1', [conv.business_id]))!.timezone;
  const today = localDate(ctx.now, tz);
  const flow = (await getFlow(ctx, conv.business_id)).definition;
  const days = Array.from({ length: flow.booking.days }, (_, i) => addDays(today, i)).map((d) => ({ id: d, title: cap(dateLabel(d, ctx.now, tz)) }));
  return choose(ctx, conv, 'Which day?', days, 'book.date', { ...vars, staff_id: staffId, preferred_staff: staffId });
}

const BANDS = [{ id: 'morning', title: 'Morning', to: 12 }, { id: 'afternoon', title: 'Afternoon', to: 16 }, { id: 'evening', title: 'Evening', to: 24 }];
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const bandOf = (time: string) => BANDS.find((b) => Number(time.slice(0, 2)) < b.to)!.id;

/**
 * Free times as taps: up to 3 shown straight away; more are split into Morning / Afternoon / Evening first, then
 * the times in that part of the day (paged). Nothing free: try next week, waitlist or a call back, all buttons.
 */
async function offerSlots(ctx: Ctx, conv: Conversation, vars: any, date: string, opts: { prefix?: string } = {}) {
  let r = await findSlots(ctx, conv.business_id, { item_id: vars.item_id, variant_id: vars.variant_id ?? null, date, staff_id: vars.staff_id ?? null });
  if (!r.slots.length && vars.preferred_staff && vars.staff_id) { vars.staff_id = null; r = await findSlots(ctx, conv.business_id, { item_id: vars.item_id, variant_id: vars.variant_id ?? null, date, staff_id: null }); }
  const base = { ...vars, options: undefined, page: undefined, slots_by_band: undefined };
  if (!r.slots.length) {
    const wl = (await flags(ctx, conv.business_id))['whatsapp.waitlist'];
    const later = addDays(date, 7);
    await setSession(ctx, conv, 'book.date', { ...base, waitlist_date: date, options: [{ id: later, title: 'Try next week' }], page: 0 });
    return say(ctx, conv, { kind: 'buttons', body: `${opts.prefix ?? ''}Sorry, no free times in the next week for that.${wl ? ' We can tell you the moment a slot opens up, or call you to find a time.' : ' We can call you to find a time.'}`,
      buttons: [{ id: 'opt:0', title: 'Try next week' }, ...(wl ? [BTN.waitlist] : []), BTN.callme] });
  }
  const moved = r.moved ? `${dateLabel(date, ctx.now)} is full. ` : '';
  const all = r.slots.map((x) => ({ id: x.start_at, title: x.label, band: bandOf(x.time) }));
  const bands = BANDS.filter((b) => all.some((x) => x.band === b.id));
  if (all.length > 3 && bands.length > 1) {
    const by = Object.fromEntries(bands.map((b) => [b.id, all.filter((x) => x.band === b.id).map(({ id, title }) => ({ id, title }))]));
    return choose(ctx, conv, `${opts.prefix ?? ''}${moved}${cap(r.label)}: when suits you?`, bands.map((b) => ({ id: b.id, title: `${b.title} (${by[b.id].length})` })), 'book.band', { ...base, date: r.date, label: r.label, slots_by_band: by });
  }
  return choose(ctx, conv, `${opts.prefix ?? ''}${moved}Free times on ${r.label}:`, all.map(({ id, title }) => ({ id, title })), 'book.slot', { ...base, date: r.date });
}

async function confirmStep(ctx: Ctx, conv: Conversation, vars: any) {
  const quote = await quoteBooking(ctx, conv.business_id, conv.customer_id, { item_id: vars.item_id, variant_id: vars.variant_id ?? null }).catch(() => null);
  const item = await one(ctx, `SELECT i.name || coalesce(' (' || v.name || ')', '') AS name FROM catalogue_items i LEFT JOIN item_variants v ON v.id = $2 WHERE i.id = $1`, [vars.item_id, vars.variant_id ?? null]);
  const staff = vars.staff_id ? await one(ctx, 'SELECT name FROM staff WHERE id = $1', [vars.staff_id]) : null;
  const when = (await import('./nlu.ts')).whenLabel(vars.start_at, ctx.now);
  const price = quote ? `${rupee(quote.total_paise)}${quote.member_discount_paise ? ' (member price)' : ''}` : '';
  await setSession(ctx, conv, 'book.confirm', { ...vars, pending_slot: { item_id: vars.item_id, variant_id: vars.variant_id ?? null, start_at: vars.start_at, staff_id: vars.staff_id ?? null, label: `${item?.name}, ${when}` } });
  return say(ctx, conv, { kind: 'buttons', body: `${vars.reschedule_id ? 'Move your appointment to' : 'Please confirm'}: ${item?.name}, ${when}${staff ? ` with ${staff.name}` : ''}${price ? `. ${price}, pay at the salon` : ''}.`, buttons: [{ id: 'opt:confirm', title: 'Confirm' }, { id: 'opt:change', title: 'Change time' }, BTN.menu] });
}

async function finishBooking(ctx: Ctx, conv: Conversation, vars: any) {
  try {
    if (vars.reschedule_id) {
      await rescheduleFromChat(ctx, conv, vars.reschedule_id, vars.start_at);
      await setSession(ctx, conv, 'idle', {}, { replaceVars: true });
      return; // core sends the updated confirmation
    }
    const f = await flags(ctx, conv.business_id);
    // the customer chose an exact slot themselves: like the app, confirmed unless the salon requires staff confirmation
    const r = await bookFromChat(ctx, conv, { customer_id: vars.for_customer_id ?? null, item_id: vars.item_id, variant_id: vars.variant_id ?? null, start_at: vars.start_at, staff_id: vars.staff_id ?? null, mode: f['booking.online_auto_confirm'] === false ? 'propose' : 'auto', source: 'whatsapp' });
    await setSession(ctx, conv, 'idle', {}, { replaceVars: true });
    if (r.mode === 'propose') await text(ctx, conv, 'Thank you! We\'re confirming your slot and will message you in a few minutes.');
  } catch (e) {
    if (e instanceof AppError && (e.code === 'conflict' || e.code === 'slot_taken')) return offerSlots(ctx, conv, vars, vars.date ?? localDate(new Date(vars.start_at)), { prefix: 'Sorry, that time was just taken. ' });
    if (e instanceof AppError) return text(ctx, conv, e.message);
    throw e;
  }
}

/* ───────────────────────── Guided questions (bridal and type packs) ───────────────────────── */

async function startQuestions(ctx: Ctx, conv: Conversation, packKey: string): Promise<unknown> {
  const qs = TYPE_PACKS[packKey]?.questions ?? [];
  if (!qs.length) return startBooking(ctx, conv);
  await setSession(ctx, conv, `q:${packKey}`, { qi: 0, answers: {} }, { replaceVars: true });
  const first = qs[0];
  const intro = packKey === 'bridal' ? 'Congratulations! 💐 A few quick questions so we can send you the right quote.\n\n' : '';
  if (first.options?.length) return choose(ctx, conv, intro + first.ask, first.options.map((o) => ({ id: o, title: o })), `q:${packKey}`, { qi: 0, answers: {} });
  return text(ctx, conv, intro + first.ask);
}

async function continueQuestions(ctx: Ctx, conv: Conversation, session: Session, a: InboundContext) {
  const packKey = session.node!.slice(2);
  const qs = TYPE_PACKS[packKey]?.questions ?? [];
  const qi = Number(session.vars.qi ?? 0);
  const answer = pickOption(session, a)?.title ?? a.text.trim();
  const answers = { ...(session.vars.answers ?? {}), [qs[qi].var]: answer.slice(0, 300) };
  const next = qi + 1;
  if (next < qs.length) {
    const nq = qs[next];
    if (nq.options?.length) return choose(ctx, conv, nq.ask, nq.options.map((o) => ({ id: o, title: o })), session.node!, { qi: next, answers });
    await setSession(ctx, conv, session.node!, { qi: next, answers, options: [] });
    return text(ctx, conv, nq.ask);
  }
  await setSession(ctx, conv, 'idle', {}, { replaceVars: true });
  if (packKey === 'bridal') {
    const summary = Object.entries(answers).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join('; ');
    const value = /above|60k/i.test(String(answers.budget)) ? 7500000 : /25k/i.test(String(answers.budget)) ? 4000000 : 2000000;
    // the lead scores as high value, which alerts the owner at once with the answers
    await leadFromChat(ctx, conv, { interest: 'Bridal / party', value_paise: Math.max(value, 1_000_000), notes: `Bridal enquiry: ${summary}` });
    await q(ctx, 'UPDATE leads SET estimated_value_paise = $2 WHERE id = $1', [conv.lead_id, value]);
    await requestHandover(ctx, conv, 'bridal enquiry: send a quote');
    // bridal party: the bride forwards one link; each person who writes in becomes a lead (no unsolicited messages)
    const n = await (await import('./numbers.ts')).numberForBusiness(ctx, conv.business_id);
    const share = n ? `https://wa.me/${n.display_phone.replace(/\D/g, '')}?text=${encodeURIComponent('Hi! I am in the bridal party (ref:bridal-party)')}` : null;
    return text(ctx, conv, `Thank you! Our bridal team will call you with a quote today.${share ? `\n\nBooking for bridesmaids or family too? Forward them this link and we'll look after them with a group offer: ${share}` : ''}`);
  }
  await setSession(ctx, conv, 'idle', { answers });
  return startBooking(ctx, conv);
}

/* ───────────────────────── Custom flow nodes ───────────────────────── */

async function runNode(ctx: Ctx, conv: Conversation, flow: FlowDefinition, id: string): Promise<void> {
  const builtin = id.replace(/^builtin:/, '');
  if (BUILTINS.includes(builtin) && !flow.nodes[id]) return startIntent(ctx, conv, builtin);
  const n = flow.nodes[id];
  if (!n) return sendMenu(ctx, conv);
  const b = await one<{ name: string }>(ctx, 'SELECT name FROM businesses WHERE id = $1', [conv.business_id]);
  const session = await getSession(ctx, conv);
  const body = renderTemplate(n.text, { salon: b?.name, ...(session?.vars?.answers ?? {}) });
  switch (n.type) {
    case 'message': await text(ctx, conv, body); if (n.next) return runNode(ctx, conv, flow, n.next); await setSession(ctx, conv, 'idle'); return;
    case 'buttons': await choose(ctx, conv, body, n.buttons!.map((x) => ({ id: x.next, title: x.title })), `flow:${id}`); return;
    case 'ask': await setSession(ctx, conv, `flow:${id}`, { options: [] }); await text(ctx, conv, body); return;
    case 'handover': await text(ctx, conv, body); await requestHandover(ctx, conv, n.reason ?? `flow node ${id}`); return;
    case 'end': await text(ctx, conv, body); await setSession(ctx, conv, 'idle'); return;
  }
}

async function continueSession(ctx: Ctx, conv: Conversation, session: Session, a: InboundContext): Promise<boolean> {
  // "More ▸" on a paged choice: the next page of the same question
  if (a.buttonId === 'opt:more' && session.vars?.options?.length) {
    const opts: Opt[] = session.vars.options;
    const next = Number(session.vars.page ?? 0) + 1;
    if (next * 2 < opts.length) { await choose(ctx, conv, session.vars.choose_body ?? 'More options:', opts, session.node!, {}, { page: next }); return true; }
  }
  const node = session.node!;
  const vars = session.vars ?? {};
  const intent = detectIntent(a.text);
  // global intents work at any step (menu, talk to a human)
  if (['menu', 'human'].includes(intent) && !a.buttonId) return false;
  const opt = pickOption(session, a);
  if (node.startsWith('q:')) { await continueQuestions(ctx, conv, session, a); return true; }
  if (node.startsWith('flow:')) {
    const flow = (await getFlow(ctx, conv.business_id, { draft: !!vars.use_draft })).definition;
    const n = flow.nodes[node.slice(5)];
    if (n?.type === 'ask') { await setSession(ctx, conv, 'idle', { answers: { ...(vars.answers ?? {}), [n.var!]: a.text.slice(0, 300) } }); if (n.next) await runNode(ctx, conv, flow, n.next); return true; }
    if (opt) { await runNode(ctx, conv, flow, opt.id); return true; }
    return false;
  }
  switch (node) {
    case 'more': if (!opt) return false; await startIntent(ctx, conv, opt.id); return true;
    case 'prices.category': {
      if (!opt) return false;
      await setSession(ctx, conv, 'prices.shown', { category: opt.id });
      await say(ctx, conv, { kind: 'buttons', body: await pricesText(ctx, conv.business_id, opt.id), buttons: [{ id: `act:book_category:${opt.id}`, title: 'Book one' }, BTN.offers, BTN.menu] });
      return true;
    }
    case 'book.for': {
      if (!opt) return false;
      if (opt.id === 'new') { await setSession(ctx, conv, 'book.for_name', { options: [] }); await text(ctx, conv, 'What is their name?'); return true; }
      await setSession(ctx, conv, 'idle', { for_customer_id: opt.id }, { replaceVars: true });
      await startBooking(ctx, conv, { for_chosen: true } as any); return true;
    }
    case 'book.for_name': {
      const name = a.text.trim().slice(0, 60);
      if (name.length < 2) return false;
      const main = await one(ctx, `SELECT id FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY created_at LIMIT 1`, [conv.business_id, conv.phone]);
      const { createCustomer } = await import('../services/customers.ts');
      const c = await createCustomer(ctx, conv.business_id, { name, phone: conv.phone, family_of: main?.id ?? null, source: 'whatsapp', force: true } as any);
      await setSession(ctx, conv, 'idle', { for_customer_id: c.id }, { replaceVars: true });
      await startBooking(ctx, conv, { for_chosen: true } as any); return true;
    }
    case 'book.category': if (!opt) return false; await chooseService(ctx, conv, opt.id); return true;
    case 'book.quick': case 'book.service': {
      if (!opt) return false;
      if (opt.id === '__all') { await chooseCategory(ctx, conv); return true; }
      await pickService(ctx, conv, opt.id, vars.reschedule_id ?? null); return true;
    }
    case 'book.variant': if (!opt) return false; await askStaffOrDate(ctx, conv, { item_id: vars.item_id, variant_id: opt.id, reschedule_id: vars.reschedule_id ?? null }); return true;
    case 'book.staff': if (!opt) return false; await askStaffOrDate(ctx, conv, { ...vars, options: undefined, staff_id: opt.id === 'any' ? null : opt.id }); return true;
    case 'book.date': {
      const { parseWhen } = await import('./nlu.ts');
      const date = opt?.id ?? parseWhen(a.text, ctx.now).date;
      if (!date) return false;
      await offerSlots(ctx, conv, vars, date);
      return true;
    }
    case 'book.band': {
      if (!opt) return false;
      const slots: Opt[] = vars.slots_by_band?.[opt.id] ?? [];
      if (!slots.length) { await offerSlots(ctx, conv, vars, vars.date); return true; }
      await choose(ctx, conv, `${cap(vars.label ?? 'Free times')}, ${opt.title.replace(/ \(\d+\)$/, '').toLowerCase()}:`, slots, 'book.slot', { ...vars, slots_by_band: undefined });
      return true;
    }
    case 'book.slot': {
      if (!opt) {
        const { parseWhen } = await import('./nlu.ts');
        const w = parseWhen(a.text, ctx.now);
        if (w.date) { await offerSlots(ctx, conv, vars, w.date); return true; }
        return false;
      }
      await confirmStep(ctx, conv, { ...vars, start_at: opt.id, options: undefined });
      return true;
    }
    case 'book.confirm': {
      if (a.buttonId === 'opt:confirm' || /^(yes|haan|ha|ok|confirm|done|y)\b/.test(norm(a.text))) { await finishBooking(ctx, conv, vars); return true; }
      if (a.buttonId === 'opt:change') { await askStaffOrDate(ctx, conv, { item_id: vars.item_id, variant_id: vars.variant_id ?? null, reschedule_id: vars.reschedule_id ?? null, staff_id: vars.staff_id ?? null }); return true; }
      return false;
    }
  }
  return false;
}

/* ───────────────────────── Mode A service replies (spec §6.9) ───────────────────────── */

async function serviceReplies(a: InboundContext) {
  const { ctx, conv } = a;
  const intent = detectIntent(stripRef(a.text));
  // a new person on the shared number is a lead the salon must answer from its own phone: lead + call card
  const ref = parseRef(a.text).ref;
  if (!conv.customer_id && !conv.lead_id && (ref || !['greeting', 'thanks'].includes(intent))) {
    if (ref) { await q(ctx, `UPDATE wa.conversations SET source = coalesce(source, $2) WHERE id = $1`, [conv.id, `ref:${ref}`]); conv.source = conv.source ?? `ref:${ref}`; }
    const lead = await leadFromChat(ctx, conv, { interest: null, notes: stripRef(a.text).slice(0, 300) });
    conv.lead_id = lead.id;
    await (await import('./calls.ts')).requestCallFor(ctx, conv, 'shared_number', stripRef(a.text).slice(0, 140));
  }
  const b = await one<{ name: string; profile: any }>(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [conv.business_id]);
  const phone = b?.profile?.phone ?? null;
  const chat = phone ? `https://wa.me/${String(phone).replace(/\D/g, '')}` : null;
  if (intent === 'card' && conv.customer_id) {
    const links = await import('../services/urls.ts').then((m) => m.customerLinks(ctx, conv.business_id, conv.customer_id));
    await say(ctx, conv, { kind: 'text', body: `Your card with points and balance: ${links.card_url}` });
    return;
  }
  if (['book', 'reschedule'].includes(intent)) {
    await say(ctx, conv, { kind: 'text', body: `Book or change your appointment here: ${await appLink(ctx, conv.business_id, intent === 'book' ? '/book' : '/appointments')}` });
    return;
  }
  if (intent === 'human' || intent === 'cancel' || intent === 'unknown' || intent === 'bridal' || intent === 'prices' || intent === 'offers' || intent === 'hours' || intent === 'location') {
    await alertOwner(ctx, conv, `${conv.name ?? 'A customer'} wrote to ${b?.name} on the shared number: "${a.text.slice(0, 200)}"`, `modea:${conv.id}:${ctx.now.toISOString().slice(0, 13)}`);
    await say(ctx, conv, { kind: 'buttons', body: `Thanks for your message! This number sends updates for ${b?.name}. For anything else, please contact the salon directly${phone ? `: 📞 ${phone}${chat ? `\nChat: ${chat}` : ''}` : ''}. We've also passed your message to them.`, buttons: [{ id: 'act:book', title: 'Book online' }, BTN.card] });
    return;
  }
  if (intent === 'greeting' || intent === 'thanks') await say(ctx, conv, { kind: 'buttons', body: `Hi! This is ${b?.name}'s update line.`, buttons: [{ id: 'act:book', title: 'Book online' }, BTN.card, { id: 'act:human', title: 'Contact salon' }] });
}

/* ───────────────────────── Button actions ───────────────────────── */

registerAction('menu', async ({ ctx, conv, mode }) => (mode === 'A' ? undefined : sendMenu(ctx, conv)));
registerAction('more', async ({ ctx, conv }) => startIntent(ctx, conv, 'more'));
registerAction('prices', async ({ ctx, conv }) => startIntent(ctx, conv, 'prices'));
registerAction('offers', async ({ ctx, conv }) => startIntent(ctx, conv, 'offers'));
registerAction('wait_time', async ({ ctx, conv }) => startIntent(ctx, conv, 'wait_time'));
registerAction('portfolio', async ({ ctx, conv }) => startIntent(ctx, conv, 'portfolio'));
registerAction('bridal', async ({ ctx, conv }) => startIntent(ctx, conv, 'bridal'));
registerAction('human', async ({ ctx, conv, a, mode }) => (mode === 'A' ? serviceReplies({ ...a, text: 'talk to a person' }) : startIntent(ctx, conv, 'human')));
registerAction('card', async ({ ctx, conv, a, mode }) => (mode === 'A' ? serviceReplies({ ...a, text: 'my card' }) : startIntent(ctx, conv, 'card')));
const bookAction: ActionFn = async ({ ctx, conv, mode }) => (mode === 'A' ? say(ctx, conv, { kind: 'text', body: `Book here: ${await appLink(ctx, conv.business_id, '/book')}` }).then(() => undefined) : startBooking(ctx, conv));
registerAction('book', bookAction);
registerAction('book_next', bookAction);
registerAction('book_category', async ({ ctx, conv, ref }) => (ref ? chooseService(ctx, conv, ref) : startBooking(ctx, conv)));
registerAction('topup', async ({ ctx, conv }) => text(ctx, conv, 'You can top up your card at the salon on your next visit (cash, UPI or card). Want to book that visit?').then(() => undefined));
registerAction('renew', async ({ ctx, conv }) => { await requestHandover(ctx, conv, 'wants to renew membership'); await text(ctx, conv, 'Great! The team will help you renew. You can also renew at your next visit.'); });

/** Reminder buttons: Confirm / Reschedule / Cancel (both modes). */
registerAction('confirm', async ({ ctx, conv, ref }) => {
  if (ref) await q(ctx, `UPDATE bookings SET meta = meta || $2 WHERE id = $1 AND business_id = $3`, [ref, JSON.stringify({ customer_confirmed_at: ctx.now.toISOString() }), conv.business_id]);
  await text(ctx, conv, 'Thank you for confirming! See you soon. 😊');
});
registerAction('yes', async ({ ctx, conv, ref }) => {
  // reply to a proposed time from reception
  const b = ref ? await one(ctx, `SELECT id, start_at, status FROM bookings WHERE id = $1 AND business_id = $2`, [ref, conv.business_id]) : null;
  if (b?.status === 'requested' && b.start_at) {
    const { confirmBooking } = await import('../services/bookings.ts');
    await confirmBooking(ctx, conv.business_id, b.id, { start_at: new Date(b.start_at).toISOString() });
  } else await text(ctx, conv, 'Thank you!');
});
registerAction('no', async ({ ctx, conv, mode }) => { if (mode === 'B') { await text(ctx, conv, 'No problem. Let\'s find another time.'); await startBooking(ctx, conv); } });
registerAction('cancel', async ({ ctx, conv, ref, mode }) => {
  if (!ref) return startIntent(ctx, conv, 'appointments');
  try { await cancelFromChat(ctx, conv, ref); await text(ctx, conv, 'Your appointment is cancelled. Hope to see you soon!'); }
  catch (e) {
    if (!(e instanceof AppError)) throw e;
    await text(ctx, conv, `${e.message}${mode === 'A' ? '' : ' Tap "Talk to us" if you need help.'}`);
  }
});
registerAction('reschedule', async ({ ctx, conv, ref, mode }) => {
  if (mode === 'A' || !ref) { await text(ctx, conv, `Change your appointment here: ${await appLink(ctx, conv.business_id, '/appointments')}`); return; }
  const line = await one(ctx, `SELECT l.item_id FROM booking_lines l JOIN bookings b ON b.id = l.booking_id WHERE b.id = $1 AND b.business_id = $2 ORDER BY l.start_at LIMIT 1`, [ref, conv.business_id]);
  if (!line) return startBooking(ctx, conv);
  return startBooking(ctx, conv, { item_id: line.item_id, reschedule_id: ref });
});
registerAction('late', async ({ ctx, conv }) => startIntent(ctx, conv, 'late'));
/** Abandoned-booking nudge buttons. */
registerAction('resume_booking', async ({ ctx, conv }) => {
  const s = await getSession(ctx, conv);
  const p = s?.vars?.pending_slot;
  if (!p) return startBooking(ctx, conv);
  return finishBooking(ctx, conv, { ...p, reschedule_id: s?.vars?.reschedule_id ?? null });
});
registerAction('restart_booking', async ({ ctx, conv }) => startBooking(ctx, conv));
registerAction('waitlist', async ({ ctx, conv }) => {
  const s = await getSession(ctx, conv);
  const v = s?.vars ?? {};
  if (!v.item_id || !v.waitlist_date) return startBooking(ctx, conv);
  const { joinWaitlist } = await import('./retention.ts');
  await joinWaitlist(ctx, conv, { item_id: v.item_id, variant_id: v.variant_id ?? null, date: v.waitlist_date, customer_id: v.for_customer_id ?? null });
  await setSession(ctx, conv, 'idle', {}, { replaceVars: true });
  await text(ctx, conv, 'Done! We\'ll message you here as soon as a slot opens up.');
});

/** Catalogue order (Mode B): becomes a booking request / purchase intent, paid at the salon (spec §7). */
async function catalogueOrder(a: InboundContext) {
  const { ctx, conv } = a;
  if (a.event.message.kind !== 'order') return;
  const ids = a.event.message.items.map((i) => i.product_retailer_id);
  const items = await q(ctx, 'SELECT id, name, kind FROM catalogue_items WHERE business_id = $1 AND id::text = ANY($2)', [conv.business_id, ids]);
  await leadFromChat(ctx, conv, { interest: items.map((i: any) => i.name).join(', ') || 'catalogue order', notes: 'Order from the WhatsApp catalogue (pay at salon)' });
  const service = items.find((i: any) => i.kind === 'service');
  if (service) { await text(ctx, conv, `Thanks for your order! Let's pick a time for ${service.name}.`); await startBooking(ctx, conv, { item_id: service.id }); return; }
  await requestHandover(ctx, conv, 'catalogue order to prepare');
  await text(ctx, conv, 'Thanks for your order! We will keep it ready for you at the salon (pay when you collect).');
}

/** Abandoned booking (spec §6.4): free nudge 1 h after the customer stopped, a last one before the window closes, then stop. */
export async function nudgeAbandoned(ctx: Ctx) {
  const rows = await q(ctx, `SELECT s.*, c.window_expires_at FROM wa.bot_sessions s JOIN wa.conversations c ON c.id = s.conversation_id
    WHERE s.ended_at IS NULL AND s.node LIKE 'book.%' AND s.nudges < 2 AND s.updated_at < $1 AND c.window_expires_at > $2 AND NOT c.blocked AND (c.bot_paused_until IS NULL OR c.bot_paused_until < $2) LIMIT 500`,
    [new Date(ctx.now.getTime() - 3600_000), ctx.now]);
  let sent = 0;
  for (const s of rows) {
    if (!(await flags(ctx, s.business_id))['whatsapp.abandoned_booking']) continue;
    const closesIn = new Date(s.window_expires_at).getTime() - ctx.now.getTime();
    if (s.nudges === 1 && closesIn > 90 * 60_000) continue; // second nudge only near the end of the window
    const conv = (await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE id = $1', [s.conversation_id]))!;
    if (!windowOpen(conv, ctx.now)) continue;
    const p = s.vars?.pending_slot;
    await queueOutgoing(ctx, { business_id: s.business_id, conversation: conv, source: 'bot', type: 'abandoned_booking',
      render: p ? { kind: 'buttons', body: `Still want ${p.label}? Tap to confirm.`, buttons: [{ id: 'act:resume_booking', title: 'Yes, confirm' }, { id: 'act:restart_booking', title: 'Pick another' }] }
        : { kind: 'buttons', body: 'You were booking an appointment with us. Want to finish it?', buttons: [{ id: 'act:restart_booking', title: 'Continue booking' }, BTN.human] } });
    await q(ctx, 'UPDATE wa.bot_sessions SET nudges = nudges + 1 WHERE conversation_id = $1', [s.conversation_id]);
    sent++;
  }
  return { nudged: sent };
}

/** FAQ management (answers the bot gives; the AI review queue turns fixes into FAQ entries). */
export async function listFaq(ctx: Ctx, bid: string) { requirePerm(ctx, bid, 'inbox.read'); return q(ctx, 'SELECT * FROM wa.faq WHERE business_id = $1 ORDER BY question', [bid]); }
export async function saveFaq(ctx: Ctx, bid: string, input: { id?: string; question: string; keywords: string[]; answer: string; active?: boolean }) {
  requirePerm(ctx, bid, 'flags.write_owner');
  const row = input.id
    ? await one(ctx, 'UPDATE wa.faq SET question = $3, keywords = $4, answer = $5, active = coalesce($6, active) WHERE id = $1 AND business_id = $2 RETURNING *', [input.id, bid, input.question, input.keywords, input.answer, input.active ?? null])
    : await one(ctx, 'INSERT INTO wa.faq (business_id, question, keywords, answer, created_at) VALUES ($1,$2,$3,$4,$5) RETURNING *', [bid, input.question, input.keywords, input.answer, ctx.now]);
  await audit(ctx, { business_id: bid, action: 'wa.faq.save', entity: 'wa_faq', entity_id: row.id, after: input });
  return row;
}
export async function deleteFaq(ctx: Ctx, bid: string, id: string) { requirePerm(ctx, bid, 'flags.write_owner'); await q(ctx, 'DELETE FROM wa.faq WHERE id = $1 AND business_id = $2', [id, bid]); return { deleted: true }; }

/** Simulator: run this phone's next messages against the draft flow (preview before publishing). */
export async function useDraftForPhone(ctx: Ctx, bid: string, phone: string, on: boolean) {
  requirePerm(ctx, bid, 'outbox.read');
  const conv = await one<Conversation>(ctx, 'SELECT * FROM wa.conversations WHERE business_id = $1 AND phone = $2', [bid, phone]);
  if (!conv) throw notFound('Conversation (send a message from the simulator first)');
  await setSession(ctx, conv, 'idle', { use_draft: on });
  return { use_draft: on };
}

setInboundHandler(onCustomerMessage);
export { ensureCustomer };
