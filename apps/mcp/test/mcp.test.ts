import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { resetDb, makeWorld, sys } from '../../../packages/core/test/helpers.ts';
import * as core from '@vs/core';
import { createApp } from '../../server/src/app.ts';
import { createMcpServer } from '../src/server.ts';

const app = createApp();
let client: Client;
let w: any;
const fetcher = (url: string, init: RequestInit) => app.request(url, init as any) as Promise<Response>;
const text = (r: any) => r.content[0].text as string;
const json = (r: any) => JSON.parse(text(r).replace(/^NOTE:.*\n/, ''));

beforeAll(async () => {
  await resetDb();
  w = await makeWorld();
  await sys((ctx) => core.setupDemoSalon(ctx, w.a.id));
  const agency = await sys((ctx) => core.actorForUser(ctx, w.agencyUser.id));
  const key = await core.withTx(agency, (ctx) => core.createApiKey(ctx, { agency_id: w.agency.id, name: 'claude-code', kind: 'agent', permissions: ['write'] }));
  const server = createMcpServer({ apiUrl: 'http://localhost', apiKey: key.token, fetcher });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
});
afterAll(async () => { await client.close(); await core.closePools(); });

describe('MCP server', () => {
  it('lists tools with schemas and the guide resource', async () => {
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(60);
    const t = tools.find((x) => x.name === 'create_bill')!;
    expect(t.inputSchema.required).toEqual(['bid', 'body']);
    expect((t.inputSchema.properties as any).dry_run).toBeTruthy();
    const g = await client.readResource({ uri: 'vectorscale://guide' });
    expect((g.contents[0] as any).text).toContain('dry_run');
    expect(client.getInstructions()).toContain('paise');
  });
  it('agent reads, dry-runs, writes, and risky actions become approvals', async () => {
    const me = json(await client.callTool({ name: 'whoami', arguments: {} }));
    expect(me.businesses.map((b: any) => b.name).sort()).toEqual(['Glamour Studio', 'Hair Hub']);
    const bid = w.a.id;
    const menu = json(await client.callTool({ name: 'get_menu', arguments: { bid } }));
    expect(menu.categories.length).toBeGreaterThan(0);
    const dry = json(await client.callTool({ name: 'create_customer', arguments: { bid, body: { name: 'Agent Test', phone: '9844000001' }, dry_run: true } }));
    expect(dry.dry_run).toBe(true);
    expect(json(await client.callTool({ name: 'search_customers', arguments: { bid, query: { q: 'Agent' } } }))).toHaveLength(0);
    json(await client.callTool({ name: 'create_customer', arguments: { bid, body: { name: 'Agent Test', phone: '9844000001' } } }));
    expect(json(await client.callTool({ name: 'search_customers', arguments: { bid, query: { q: '0001' } } }))[0].name).toBe('Agent Test');
    const risky = await client.callTool({ name: 'bulk_price_update', arguments: { bid, body: { percent: 5 } } });
    expect(text(risky)).toMatch(/^NOTE: This action needs human approval/);
    const bad = await client.callTool({ name: 'get_customer', arguments: { bid, cid: '00000000-0000-0000-0000-000000000000' } });
    expect(bad.isError).toBe(true);
    const audit = json(await client.callTool({ name: 'list_audit', arguments: { query: { business_id: bid } } }));
    expect(audit.some((a: any) => a.actor?.includes?.('claude-code') || JSON.stringify(a).includes('claude-code'))).toBe(true);
  });
});
