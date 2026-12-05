// Live check of the ChatSync adapter against a real account (read-only unless --send-to is given).
//
//   CHATSYNC_API_KEY=... npx tsx scripts/chatsync-live-check.ts
// (behind an HTTPS proxy that injects the key: NODE_USE_ENV_PROXY=1 CHATSYNC_API_KEY=proxy-injected …) [--phone-number-id <id>] [--send-to <+91…>]
//
// 1. account info (numbers on the account, subscriber and credit usage)
// 2. templates on the number and their status
// 3. recovery poller: customer messages of the last 24 hours (via Subscriber List + Get Conversation)
// 4. with --send-to: a free-form text to that phone (it must have messaged the number in the last 24 hours), then its
//    delivery status. Use your own test phone only.
// The key is read from the environment and never printed.
import { ChatSyncProvider } from '../packages/core/src/wa/providers/chatsync.ts';
import { ProviderError } from '../packages/core/src/wa/providers/types.ts';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (!process.env.CHATSYNC_API_KEY) { console.error('Set CHATSYNC_API_KEY (the proxy may inject the real key; any placeholder value works then).'); process.exit(1); }

const p = new ChatSyncProvider(fetch, process.env);
const ref = (phone_number_id: string) => ({ id: 'live', provider: 'chatsync', phone_number_id, display_phone: '', api_key_ref: 'CHATSYNC_API_KEY', webhook_secret_ref: null, coexistence: false, mode: 'B' } as any);
const step = async <T>(name: string, fn: () => Promise<T>) => {
  try { const r = await fn(); console.log(`✓ ${name}`); return r; } catch (e) {
    console.log(`✗ ${name}: ${e instanceof ProviderError ? `[${e.code}] ` : ''}${(e as Error).message}`);
    return null;
  }
};

const info = await step('account info (/user/myInfo)', () => p.accountInfo(ref(opt('--phone-number-id') ?? '0')));
if (info) console.log(`  numbers: ${info.numbers.map((n) => `${n.phone} (phone_number_id ${n.phone_number_id})`).join(', ') || 'none'}; subscribers ${info.subscribers_used}/${info.subscribers_limit}; credits left ${info.credits_left ?? 'unlimited'}; plan ${info.plan ?? '?'} until ${info.expires_at ?? '?'}`);
const pnid = opt('--phone-number-id') ?? info?.numbers[0]?.phone_number_id;
if (!pnid) { console.log(info ? 'No WhatsApp number is connected to this ChatSync account yet (connect one in ChatSync, then run again).' : 'No phone_number_id: pass --phone-number-id.'); process.exit(info ? 0 : 1); }
const n = ref(pnid);

const tpls = await step('templates (/whatsapp/get/template/list)', () => p.listTemplates(n));
if (tpls) {
  const by = tpls.reduce<Record<string, number>>((a, t) => ({ ...a, [t.status]: (a[t.status] ?? 0) + 1 }), {});
  console.log(`  ${tpls.length} templates: ${JSON.stringify(by)}; VectorScale ones: ${tpls.filter((t) => t.name.startsWith('vs_')).length}`);
}
const evs = await step('recovery poller, last 24 h (/whatsapp/subscriber/list + /whatsapp/get/conversation)', () => p.pollInbound(n, new Date(Date.now() - 86400000)));
if (evs) console.log(`  ${evs.length} customer message(s); kinds: ${JSON.stringify(evs.reduce<Record<string, number>>((a, e) => (e.type === 'message' ? { ...a, [e.message.kind]: (a[e.message.kind] ?? 0) + 1 } : a), {}))}`);

const to = opt('--send-to');
if (to) {
  if (!/^\+\d{10,15}$/.test(to)) { console.log('--send-to takes +<country><number>'); process.exit(1); }
  const sent = await step(`send a text to ${to.slice(0, 5)}…${to.slice(-2)}`, () => p.send(n, { kind: 'text', to, body: 'VectorScale live check: please ignore.', client_id: `live-${Date.now()}` }));
  if (sent) {
    console.log(`  provider id ${sent.provider_message_id.slice(0, 14)}…`);
    await new Promise((r) => setTimeout(r, 8000));
    const st = await step('message status (/whatsapp/get/message-status)', () => p.messageStatus(n, sent.provider_message_id));
    if (st) console.log(`  status: ${st.status}${st.error ? ` (${st.error})` : ''}`);
  }
}
