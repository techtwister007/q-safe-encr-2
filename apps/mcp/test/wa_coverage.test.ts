import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { makeWorld, resetDb, sys } from '../../../packages/core/test/helpers.ts';
import * as core from '@vs/core';
import { createApp } from '../../server/src/app.ts';
import { routes } from '../../server/src/registry.ts';
import { createMcpServer } from '../src/server.ts';
import { PLAYBOOKS } from '../src/playbooks.ts';

/**
 * Coverage rule (spec §20.4): every screen action has an API route and, where useful, an MCP tool. Then a test
 * conversation in which Claude-style tool calls run the playbooks against the fake provider.
 */
const app = createApp();
let client: Client;
let w: any;
const fetcher = (url: string, init: RequestInit) => app.request(url, init as any) as Promise<Response>;
const out = (r: any) => { const t = r.content[0].text as string; try { return JSON.parse(t.replace(/^NOTE:.*\n/, '')); } catch { return t; } };

// routes deliberately without an MCP tool: platform/dev plumbing, public pages, typing locks, raw files
const NO_TOOL = new Set(['/wa/setup-fake', '/wa/engine/run', '/wa/price-table', '/wa/price-table/:category', '/wa/templates/sync-status', '/wa/templates/library-sync', '/businesses/:bid/wa/simulate/transcript',
  '/businesses/:bid/wa/conversations/:id/lock', '/businesses/:bid/wa/saved-replies/:id', '/businesses/:bid/wa/faq/:id', '/businesses/:bid/wa/leads/:id/score', '/businesses/:bid/wa/simulate/use-draft', '/wa/feed/:bid/products.csv',
  '/agencies/:aid/wa/approval-policy/:action']);

beforeAll(async () => {
  await resetDb();
  w = await makeWorld();
  await sys((ctx) => core.setupDemoSalon(ctx, w.a.id));
  await sys((ctx) => core.wa.setupFakeWhatsApp(ctx));
  core.wa.setLLM(new core.wa.FakeLLM());
  const agency = await sys((ctx) => core.actorForUser(ctx, w.agencyUser.id));
  const key = await core.withTx(agency, (ctx) => core.createApiKey(ctx, { agency_id: w.agency.id, name: 'claude-code', kind: 'agent', permissions: ['write'] }));
  const server = createMcpServer({ apiUrl: 'http://localhost', apiKey: key.token, fetcher });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
});
afterAll(async () => { await client.close(); });

describe('API / MCP coverage audit', () => {
  it('every WhatsApp-engine route is an MCP tool unless deliberately excluded; tool names are unique', () => {
    const wa = routes.filter((r) => /\/wa\/|\/wa$|\/intake|ops-queue|onboarding-gaps|referral-code/.test(r.path) && !r.public);
    const missing = wa.filter((r) => !r.mcp && !NO_TOOL.has(r.path)).map((r) => `${r.method} ${r.path}`);
    expect(missing).toEqual([]);
    const names = routes.filter((r) => r.mcp).map((r) => r.mcp!);
    expect(names.length).toBe(new Set(names).size);
  });

  it('every API call the staff app makes exists as a route', () => {
    const src = readFileSync(new URL('../../server/static/staff/whatsapp.js', import.meta.url), 'utf8');
    // api('METHOD', B('/x/'+id+'/y'…)) or api('METHOD', '/x/'+id…): keep the literal parts, any expression becomes one segment
    const calls: { method: string; path: string }[] = [];
    for (const m of src.matchAll(/api\('(GET|POST|PUT|PATCH|DELETE)',\s*(B\()?/g)) {
      let i = m.index! + m[0].length, depth = 0, expr = '';
      for (; i < src.length; i++) { const ch = src[i]; if (ch === '(') depth++; if (ch === ')') { if (depth === 0) break; depth--; } if (ch === ',' && depth === 0) break; expr += ch; }
      const parts = expr.split(/\+(?=(?:[^']*'[^']*')*[^']*$)/).map((x) => x.trim());
      const path = parts.map((x) => (/^'.*'$/.test(x) ? x.slice(1, -1) : 'X')).join('').split('?')[0];
      calls.push({ method: m[1], path: m[2] ? `/businesses/:bid${path}` : path });
    }
    expect(calls.length).toBeGreaterThan(20);
    const toRe = (p: string) => new RegExp(`^${p.replace(/:\w+/g, '[^/]+')}$`);
    const unknown = calls.filter((c) => !routes.some((r) => r.method === c.method && toRe(r.path).test(c.path.replace(/X/g, 'x').replace(/\/$/, ''))));
    expect(unknown).toEqual([]);
  });

  it('every tool a playbook names exists, and playbooks are served as MCP prompts', async () => {
    const { tools } = await client.listTools();
    const names = new Set(tools.map((t) => t.name));
    for (const p of PLAYBOOKS) for (const t of p.tools) expect(names.has(t), `${p.name} → ${t}`).toBe(true);
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(expect.arrayContaining(['onboard_salon', 'onboarding_gaps', 'daily_ops', 'update_bot', 'push_template_update', 'monthly_review', 'plan_campaign_calendar', 'health_fix', 'offboard_salon', 'change_client_settings']));
    const p = await client.getPrompt({ name: 'onboard_salon', arguments: { aid: w.agency.id, salon_name: 'Test' } });
    expect((p.messages[0].content as any).text).toContain('wa_save_intake');
  });
});

describe('Claude-style test conversation: playbooks over MCP with the fake provider', () => {
  const bid = () => w.a.id, aid = () => w.agency.id;
  const call = async (name: string, args: Record<string, unknown>) => {
    const r: any = await client.callTool({ name, arguments: args });
    if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
    return out(r);
  };

  it('daily_ops: ops queue and the WhatsApp overview', async () => {
    const q = await call('ops_queue', { aid: aid() });
    expect(Array.isArray(q)).toBe(true);
    expect(q.some((i: any) => i.kind === 'onboarding')).toBe(true);
    const ov = await call('wa_agency_overview', { aid: aid() });
    expect(ov.rows.length).toBeGreaterThan(0);
  });

  it('onboard_salon / onboarding_gaps: intake saved and applied, gaps listed', async () => {
    const before = await call('onboarding_gaps', { aid: aid() });
    expect(before.find((x: any) => x.business_id === bid()).intake_missing.length).toBeGreaterThan(5);
    await call('wa_save_intake', { bid: bid(), body: { answers: { salon_types: ['women', 'hair_colour'], audience: 'women', stylist_mode: 'balanced', min_bill: 600, booking_mode: 'propose', tone: 'premium', languages: ['en', 'hinglish'], faqs: [{ q: 'Is there parking?', a: 'Yes, free parking in the basement.' }] }, apply: true } });
    const flags = await call('get_flags', { bid: bid() });
    expect(flags['offers.min_order_paise'].value).toBe(60000);
    expect(flags['whatsapp.tone'].value).toBe('premium');
    const faq = await call('wa_list_faq', { bid: bid() });
    expect(faq[0].question).toBe('Is there parking?');
  });

  it('update_bot: FAQ, simulate, draft, publish needs approval for an agent', async () => {
    const sim = await call('wa_simulate_inbound', { bid: bid(), body: { phone: '9800000777', text: 'is there parking?' } });
    expect(sim.replies[0].body).toContain('free parking');
    const flow = await call('wa_get_flow', { bid: bid() });
    await call('wa_update_flow_draft', { bid: bid(), body: { definition: { ...flow.published.definition, greeting: 'Namaste{{name_part}}! Welcome to {{salon}}.' }, note: 'warmer greeting' } });
    const pub = await call('wa_publish_flow', { bid: bid() });
    expect(pub.approval_required).toBe(true);
  });

  it('push_template_update: lint, new version, bulk submit (dry run first)', async () => {
    const lint = await call('wa_lint_template', { body: { body: 'Hi {{name}}, your bill is ready: {{bill_url}} Thank you.', category: 'UTILITY' } });
    expect(lint.problems).toEqual([]);
    const dry = await call('wa_bulk_submit_templates', { aid: aid(), body: { keys: ['bill_receipt'] }, dry_run: true });
    expect(dry.dry_run).toBe(true);
  });

  it('plan_campaign_calendar / monthly_review: estimate, draft, submit (approval), report with the WhatsApp section', async () => {
    const est = await call('wa_campaign_estimate', { bid: bid(), body: { segment: { key: 'all_opted_in' } } });
    expect(est).toHaveProperty('unit_cost_paise', 86);
    const c = await call('create_campaign', { bid: bid(), body: { name: 'Diwali glow', segment: { key: 'all_opted_in' }, data: { message: 'Diwali glow facial: ₹300 off on bills of ₹1,500 or more' } } });
    const sub = await call('submit_campaign', { bid: bid(), id: c.id });
    expect(sub.approval_required).toBe(true);
    const rep = await call('generate_report', { bid: bid(), body: { month: '2026-12' } });
    expect(rep.period).toBe('2026-12');
  });

  it('health_fix: number health and queue', async () => {
    const nums = await call('wa_list_numbers', { query: { business_id: bid() } });
    const h = await call('wa_number_health', { id: nums.find((n: any) => n.business_id === bid()).id });
    expect(h.number.api_key_ref === null || h.number.api_key_ref === '(set)').toBe(true);
    expect(await call('wa_engine_health', {})).toHaveProperty('queued');
  });
});
