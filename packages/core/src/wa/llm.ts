import { addDays, localDate } from '../util.ts';
import { detectIntent, matchServices, nearestSlot, norm, parseWhen, type MenuItemLite } from './nlu.ts';

/**
 * LLMProvider adapter (spec §6.8): Grok (xAI) today, swappable without code changes elsewhere. The model name and
 * key come from the environment (XAI_MODEL, XAI_API_KEY), never from code. Tests and the local simulator use the
 * deterministic FakeLLM, which "calls tools" the same way a real model does.
 */
export interface ChatMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string; name?: string }
export interface ToolCall { id: string; name: string; arguments: Record<string, any> }
export interface ToolDef { name: string; description: string; parameters: Record<string, unknown> }
export interface LLMResponse { content: string | null; tool_calls: ToolCall[]; usage: { input_tokens: number; output_tokens: number } }
export interface LLMProvider { readonly name: string; chat(input: { messages: ChatMessage[]; tools: ToolDef[] }): Promise<LLMResponse> }

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** xAI's API is OpenAI-compatible chat completions with function tools. */
export class GrokProvider implements LLMProvider {
  readonly name = 'grok';
  constructor(private fetcher: Fetcher = fetch, private env: NodeJS.ProcessEnv = process.env) {}
  async chat(input: { messages: ChatMessage[]; tools: ToolDef[] }): Promise<LLMResponse> {
    const key = this.env.XAI_API_KEY;
    const model = this.env.XAI_MODEL;
    if (!key || !model) throw new Error('Set XAI_API_KEY and XAI_MODEL to use the Grok AI receptionist');
    const res = await this.fetcher(`${this.env.XAI_BASE_URL ?? 'https://api.x.ai/v1'}/chat/completions`, {
      method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model, temperature: 0.2, tool_choice: 'auto',
        tools: input.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
        messages: input.messages.map((m) => m.role === 'tool' ? { role: 'tool', tool_call_id: m.tool_call_id, content: m.content ?? '' }
          : m.role === 'assistant' && m.tool_calls?.length ? { role: 'assistant', content: m.content ?? '', tool_calls: m.tool_calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) }
          : { role: m.role, content: m.content ?? '' }),
      }),
    });
    if (!res.ok) throw new Error(`Grok API error ${res.status}`);
    const j: any = await res.json();
    const msg = j.choices?.[0]?.message ?? {};
    return {
      content: msg.content ?? null,
      tool_calls: (msg.tool_calls ?? []).map((c: any) => ({ id: String(c.id), name: String(c.function?.name), arguments: safeJson(c.function?.arguments) })),
      usage: { input_tokens: Number(j.usage?.prompt_tokens ?? 0), output_tokens: Number(j.usage?.completion_tokens ?? 0) },
    };
  }
}
const safeJson = (s: unknown) => { try { return typeof s === 'string' ? JSON.parse(s) : (s ?? {}); } catch { return {}; } };

/**
 * Deterministic stand-in for the model. It reads the same system prompt (TODAY/TZ lines), the conversation and the
 * tool results, and decides the next tool call or the reply. Good enough to run every booking/enquiry path end to
 * end in tests and in the simulator; the real model replaces it with no other change.
 */
export class FakeLLM implements LLMProvider {
  readonly name = 'fake';
  async chat(input: { messages: ChatMessage[]; tools: ToolDef[] }): Promise<LLMResponse> {
    const sys = input.messages.find((m) => m.role === 'system')?.content ?? '';
    const today = sys.match(/TODAY: (\d{4}-\d{2}-\d{2})/)?.[1] ?? localDate(new Date());
    const nowIso = sys.match(/NOW: (\S+)/)?.[1];
    const now = nowIso ? new Date(nowIso) : new Date(`${today}T06:00:00Z`);
    const msgs = input.messages;
    const lastUserIdx = msgs.map((m) => m.role).lastIndexOf('user');
    const userText = msgs[lastUserIdx]?.content ?? '';
    const usage = { input_tokens: Math.ceil(msgs.reduce((a, m) => a + (m.content?.length ?? 0), 0) / 4), output_tokens: 40 };
    const turnTools = msgs.slice(lastUserIdx + 1).filter((m) => m.role === 'tool');
    const lastTool = turnTools[turnTools.length - 1];
    const allTools = msgs.filter((m) => m.role === 'tool');
    const lastOf = (name: string, from = allTools) => { const t = [...from].reverse().find((m) => m.name === name); return t ? safeJson(t.content) : null; };
    const say = (content: string): LLMResponse => ({ content, tool_calls: [], usage });
    const call = (name: string, args: Record<string, any> = {}): LLMResponse => ({ content: null, tool_calls: [{ id: `call_${name}_${allTools.length}`, name, arguments: args }], usage });
    const userTexts = msgs.filter((m) => m.role === 'user').map((m) => m.content ?? '');
    const intent = detectIntent(userText);
    const when = parseWhen(userText, now);
    const prevSlots = lastOf('find_slots');
    const menu: MenuItemLite[] | null = lastOf('get_menu')?.items ?? null;
    const wantsBooking = intent === 'book' || userTexts.slice(-4).some((t) => detectIntent(t) === 'book');

    if (!lastTool) {
      if (intent === 'human') return call('handover', { reason: 'customer asked for a person' });
      if (intent === 'hours' || intent === 'location') return call('get_hours');
      if (intent === 'offers') return call('get_offers');
      if (intent === 'card') return call('get_card');
      if (intent === 'appointments' || intent === 'cancel' || intent === 'reschedule') return call('my_appointments');
      if (intent === 'prices') return call('get_menu', { query: userText });
      // a pick from slots offered earlier ("6 pm", "the second one", "haan 5:30 wala")
      if (prevSlots?.slots?.length && (when.time || /\b(first|second|third|pehla|dusra|1st|2nd|yes|haan|ok|theek)\b/.test(norm(userText))) && !when.date) {
        const pick = when.time ? nearestSlot(prevSlots.slots, { time: when.time, part: null }) : /\b(second|dusra|2nd)\b/.test(norm(userText)) ? prevSlots.slots[1] : prevSlots.slots[0];
        if (pick) return call('create_booking', { item_id: prevSlots.item_id, variant_id: prevSlots.variant_id ?? undefined, start_at: pick.start_at });
      }
      // a correction ("no, make it Sunday") reuses the service from the last slot search
      if (prevSlots?.item_id && (when.date || when.time || when.part)) return call('find_slots', { item_id: prevSlots.item_id, variant_id: prevSlots.variant_id ?? undefined, date: when.date ?? prevSlots.date, time: when.time, part: when.part });
      if (wantsBooking || when.date) return call('get_menu', { query: userTexts.slice(-3).join(' ') });
      if (intent === 'greeting') return say('Hello! I can help with prices, offers and booking an appointment. What would you like today?');
      if (intent === 'thanks') return say('You are welcome! 😊');
      return say("Sorry, I didn't quite get that. You can ask me about services and prices, offers, or say what you'd like to book and when.");
    }
    const r = safeJson(lastTool.content);
    if (r.error) return r.error === 'booking_off' ? call('handover', { reason: 'booking needs a person' }) : say(`Sorry, ${r.message ?? 'that did not work'}.`);
    switch (lastTool.name) {
      case 'get_menu': {
        const items: MenuItemLite[] = r.items ?? [];
        const found = matchServices(userTexts.slice(-3).join(' '), items, 3);
        if (!wantsBooking && !when.date) {
          const show = found.length ? found : items.slice(0, 6);
          return say(show.map((i: any) => `${i.name}: ${i.price}`).join('\n') + '\nWould you like to book?');
        }
        if (!found.length) return say(`Which service would you like? For example: ${items.slice(0, 3).map((i) => i.name).join(', ')}.`);
        const day = [...userTexts].reverse().map((t) => parseWhen(t, now)).find((w) => w.date)?.date ?? null;
        if (!day) return say(`Sure, ${found[0].name}. Which day would you like?`);
        const w2 = [...userTexts].reverse().map((t) => parseWhen(t, now)).find((w) => w.time || w.part) ?? when;
        return call('find_slots', { item_id: found[0].id, date: day, time: w2.time, part: w2.part });
      }
      case 'find_slots': {
        const slots = r.slots ?? [];
        if (!slots.length) return say(`Sorry, ${r.label} is fully booked. Shall I check another day?`);
        const args = safeJson(msgs.flatMap((m) => m.tool_calls ?? []).reverse().find((c) => c.name === 'find_slots')?.arguments) as any;
        const exact = args.time ? slots.find((s: any) => s.time === args.time) : null;
        if (exact) return call('create_booking', { item_id: r.item_id, variant_id: r.variant_id ?? undefined, start_at: exact.start_at });
        const near = args.time || args.part ? nearestSlot(slots, { time: args.time ?? null, part: args.part ?? null }) : null;
        const offer = near ? [near, ...slots.filter((s: any) => s !== near)].slice(0, 3) : slots.slice(0, 3);
        return say(`${args.time ? `${args.time} is not free. ` : ''}For ${r.label} I have ${offer.map((s: any) => s.label).join(', ')}. Which time works?`);
      }
      case 'create_booking':
        return say(r.mode === 'propose' ? `Thank you! We're confirming your slot for ${r.when} and will message you in a few minutes.` : `Booked ✅ ${r.service}, ${r.when}. See you then!`);
      case 'my_appointments': {
        const list = r.upcoming ?? [];
        if (!list.length) return say('You have no upcoming appointments. Would you like to book one?');
        if (intent === 'cancel' && list.length === 1) return call('cancel_booking', { booking_id: list[0].id });
        if (intent === 'reschedule' && list.length === 1) return say(`Your ${list[0].services} is ${list[0].when}. Which day and time would you like instead?`);
        return say(`Your appointments: ${list.map((b: any) => `${b.services}, ${b.when}`).join('; ')}.`);
      }
      case 'cancel_booking': return say('Your appointment is cancelled. Hope to see you soon!');
      case 'reschedule_booking': return say(`Done, your appointment is moved to ${r.when}.`);
      case 'get_hours': return say(`${r.text}${r.address ? `\nAddress: ${r.address}` : ''}${r.maps_url ? `\nMap: ${r.maps_url}` : ''}`);
      case 'get_offers': return say(r.offers?.length ? r.offers.map((o: any) => o.text).join('\n') : 'No offers running right now.');
      case 'get_card': return say(`You have ${r.text}.`);
      case 'handover': return say("I've asked a team member to help you. They'll reply here shortly.");
      case 'create_lead': return say('Thank you! Our team will get back to you shortly.');
      default: return say('Done.');
    }
  }
}

let current: LLMProvider | null = null;
/** The configured provider: Grok when XAI_API_KEY is set (WA_LLM=fake forces the fake), else the fake. */
export function llm(): LLMProvider {
  if (current) return current;
  return process.env.WA_LLM !== 'fake' && process.env.XAI_API_KEY ? new GrokProvider() : new FakeLLM();
}
export function setLLM(p: LLMProvider | null) { current = p; }
export const _test = { addDays };
