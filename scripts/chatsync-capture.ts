// Turn real ChatSync webhook requests into redacted test fixtures.
//
//   npx tsx scripts/chatsync-capture.ts --webhook-site <token uuid>        # requests captured on webhook.site
//   npx tsx scripts/chatsync-capture.ts --file captures.json                # output of wa_list_webhook_captures
//   ... [--write]                                                            # save packages/core/test/fixtures/chatsync-captured.json
//
// The repository is public: phones, names, emails, custom fields and media URL tokens are replaced before anything is
// written. Read the printed fixture before committing it.
import { readFileSync, writeFileSync } from 'node:fs';
import { ChatSyncProvider } from '../packages/core/src/wa/providers/chatsync.ts';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

async function load(): Promise<{ at: string; body: string }[]> {
  const site = opt('--webhook-site');
  if (site) {
    if (!/^[0-9a-f-]{36}$/.test(site)) throw new Error('--webhook-site takes the token uuid');
    const out: { at: string; body: string }[] = [];
    for (let page = 1; page <= 10; page++) {
      const r = await fetch(`https://webhook.site/token/${site}/requests?sorting=oldest&per_page=50&page=${page}`, { headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error(`webhook.site answered ${r.status}`);
      const j: any = await r.json();
      for (const x of j.data ?? []) if (x.method === 'POST' && x.content) out.push({ at: x.created_at, body: x.content });
      if (j.is_last_page !== false) break;
    }
    return out;
  }
  const file = opt('--file');
  if (file) {
    const rows = JSON.parse(readFileSync(file, 'utf8'));
    return (Array.isArray(rows) ? rows : rows.data ?? []).map((r: any) => ({ at: r.received_at, body: typeof r.body === 'string' ? r.body : JSON.stringify(r.body) }));
  }
  throw new Error('Give --webhook-site <uuid> or --file <captures.json>');
}

/** Same phone → same fake phone, so a conversation stays a conversation. */
const phones = new Map<string, string>();
const fakePhone = (digits: string) => {
  if (!phones.has(digits)) phones.set(digits, `9198000${String(90000 + phones.size).padStart(5, '0')}`);
  return phones.get(digits)!;
};
const ids = new Map<string, string>();
const PERSONAL = new Set(['first_name', 'last_name', 'email', 'agent_name', 'assigned_agent', 'whatsapp_bot_name', 'name', 'formatted_name', 'profile']);

export function redact(v: unknown, key = ''): unknown {
  if (v == null) return v;
  if (Array.isArray(v)) return v.map((x) => redact(x, key));
  if (typeof v === 'object') {
    if (key === 'custom_fields') return Object.fromEntries(Object.keys(v as object).map((k) => [k, typeof (v as any)[k] === 'object' ? redact((v as any)[k], 'custom_fields') : '(redacted)']));
    return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, redact(x, k)]));
  }
  if (typeof v === 'number') return /phone|chat_id|wa_id|from|to/i.test(key) && String(v).length >= 10 ? Number(fakePhone(String(v))) : v;
  let s = String(v);
  if (PERSONAL.has(key)) return s ? `(${key})` : s;
  // WhatsApp message ids ("wamid.HBgM…") carry the phone number in base64: replace them, consistently
  s = s.replace(/wamid\.[A-Za-z0-9+/=_-]+/g, (m) => { if (!ids.has(m)) ids.set(m, `wamid.CAPTURED${String(ids.size + 1).padStart(3, '0')}`); return ids.get(m)!; });
  if (key === 'custom_fields') return s ? '(redacted)' : s;
  if (key === 'email' || /@/.test(s) && /\.\w{2,}$/.test(s)) return '(email)';
  // URLs: keep scheme, host and file extension; drop the path and signed query (media links carry tokens)
  s = s.replace(/https?:\/\/([^/\s"]+)[^\s"]*/g, (u, host) => { const ext = u.split('?')[0].match(/\.(\w{2,5})$/)?.[1]; return `https://${host}/redacted${ext ? `.${ext}` : ''}`; });
  // phone numbers: digit runs of 10–15 (with optional + and spaces), also inside "<phone>-<bot id>"
  s = s.replace(/\+?\d[\d ]{9,17}\d/g, (m) => { const d = m.replace(/\D/g, ''); return d.length >= 10 && d.length <= 15 ? (m.startsWith('+') ? '+' : '') + fakePhone(d) : m; });
  return s;
}

const shape = (b: any) => (Array.isArray(b) ? `[${b.map(shape).join(', ')}]` : b && typeof b === 'object' ? `{${Object.keys(b).sort().join(',')}}` : typeof b);

const reqs = await load();
const p = new ChatSyncProvider(fetch, {} as any);
const ref = { id: 'n', provider: 'chatsync', phone_number_id: 'x', display_phone: '+910000000000', api_key_ref: null, webhook_secret_ref: null, coexistence: false, mode: 'B' } as any;
const fixtures = reqs.map((r, i) => {
  let body: unknown;
  try { body = JSON.parse(r.body); } catch { body = r.body; }
  const red = redact(body);
  const raw = typeof red === 'string' ? red : JSON.stringify(red);
  let parsed: unknown, look: unknown;
  try { parsed = p.parseWebhook(ref, raw); } catch (e) { parsed = { error: (e as Error).message }; }
  try { look = p.inspectWebhook(raw); } catch { look = null; }
  return { n: i + 1, received_at: r.at, shape: shape(body), body: red, parsed_today: parsed, inspect: look };
});
for (const f of fixtures) console.log(`#${f.n} ${f.received_at}\n  shape: ${f.shape}\n  inspect: ${JSON.stringify(f.inspect)}\n  parsed: ${JSON.stringify(f.parsed_today)}\n`);
console.log(`${fixtures.length} request(s).`);
if (args.includes('--write')) {
  const path = new URL('../packages/core/test/fixtures/chatsync-captured.json', import.meta.url);
  writeFileSync(path, `${JSON.stringify(fixtures.map(({ n, shape: s, body }) => ({ n, shape: s, body })), null, 2)}\n`);
  console.log(`Written ${path.pathname}. Read it before committing (public repository).`);
}
