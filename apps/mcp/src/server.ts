import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { routes } from '../../server/src/registry.ts';
import '../../server/src/routes.ts';
import { AGENT_GUIDE } from './guide.ts';
import { PLAYBOOKS, playbookText } from './playbooks.ts';

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
export interface McpOptions { apiUrl: string; apiKey: string; fetcher?: Fetcher }

const toolRoutes = () => routes.filter((r) => r.mcp);

/** JSON schema for a tool: path params at top level, plus `query`, `body` and `dry_run`. */
export function toolSchema(r: (typeof routes)[number]) {
  const props: Record<string, any> = {};
  const required: string[] = [];
  for (const m of r.path.matchAll(/:(\w+)/g)) {
    const name = m[1];
    props[name] = { type: 'string', description: name === 'bid' ? 'Business id (from whoami / list_businesses)' : name === 'aid' ? 'Agency id (from whoami)' : `${name}` };
    required.push(name);
  }
  if (r.query) props.query = z.toJSONSchema(r.query, { io: 'input', unrepresentable: 'any' });
  if (r.body) { props.body = z.toJSONSchema(r.body, { io: 'input', unrepresentable: 'any' }); required.push('body'); }
  if (r.method !== 'GET') props.dry_run = { type: 'boolean', description: 'Preview the changes without saving. Use this first for anything you are unsure about.' };
  return { type: 'object', properties: props, required };
}

export function listTools() {
  return toolRoutes().map((r) => ({
    name: r.mcp!,
    description: `${r.summary}. [${r.method} /api/v1${r.path}]${r.method === 'GET' ? '' : ' Supports dry_run.'}`,
    inputSchema: toolSchema(r),
    annotations: { readOnlyHint: r.method === 'GET', destructiveHint: ['DELETE'].includes(r.method) || /cancel|refund|rollback|merge|bulk_apply/.test(r.mcp!) },
  }));
}

export async function callTool(opts: McpOptions, name: string, args: Record<string, any> = {}) {
  const r = toolRoutes().find((x) => x.mcp === name);
  if (!r) return { isError: true, content: [{ type: 'text', text: `Unknown tool ${name}` }] };
  let path = r.path;
  for (const m of r.path.matchAll(/:(\w+)/g)) {
    const v = args[m[1]];
    if (!v) return { isError: true, content: [{ type: 'text', text: `Missing ${m[1]}` }] };
    path = path.replace(`:${m[1]}`, encodeURIComponent(String(v)));
  }
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(args.query ?? {})) if (v !== undefined && v !== null) qs.set(k, String(v));
  if (args.dry_run) qs.set('dry_run', 'true');
  const url = `${opts.apiUrl.replace(/\/$/, '')}/api/v1${path}${qs.size ? `?${qs}` : ''}`;
  const fetcher = opts.fetcher ?? fetch;
  const res = await fetcher(url, {
    method: r.method,
    headers: { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json', 'user-agent': 'vectorscale-mcp' },
    body: r.method === 'GET' || r.method === 'DELETE' ? undefined : JSON.stringify(args.body ?? {}),
  });
  const text = await res.text();
  let payload: unknown = text;
  try { payload = JSON.parse(text); } catch { /* raw */ }
  const note = res.status === 202 ? 'NOTE: This action needs human approval. An approval request was created; nothing has changed yet.\n' : '';
  return { isError: !res.ok, content: [{ type: 'text', text: note + (typeof payload === 'string' ? payload : JSON.stringify(payload, null, 1)) }] };
}

export function createMcpServer(opts: McpOptions) {
  const server = new Server({ name: 'vectorscale', version: '1.0.0' }, { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: AGENT_GUIDE });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools() as any }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => callTool(opts, req.params.name, (req.params.arguments ?? {}) as any) as any);
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: listPrompts() }));
  server.setRequestHandler(GetPromptRequestSchema, async (req) => getPrompt(req.params.name, (req.params.arguments ?? {}) as Record<string, string>));
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      { uri: 'vectorscale://guide', name: 'How to work with VectorScale OS', mimeType: 'text/markdown' },
      { uri: 'vectorscale://openapi', name: 'Full REST API (OpenAPI)', mimeType: 'application/json' },
    ],
  }));
  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    if (req.params.uri === 'vectorscale://guide') return { contents: [{ uri: req.params.uri, mimeType: 'text/markdown', text: AGENT_GUIDE }] };
    if (req.params.uri === 'vectorscale://openapi') {
      const res = await (opts.fetcher ?? fetch)(`${opts.apiUrl.replace(/\/$/, '')}/api/v1/openapi.json`, { headers: { authorization: `Bearer ${opts.apiKey}` } });
      return { contents: [{ uri: req.params.uri, mimeType: 'application/json', text: await res.text() }] };
    }
    throw new Error('Unknown resource');
  });
  return server;
}

/** Playbooks as MCP prompts (spec §20.2). */
export function listPrompts() {
  return PLAYBOOKS.map((p) => ({ name: p.name, description: p.description, arguments: p.args }));
}
export function getPrompt(name: string, args: Record<string, string>) {
  const p = PLAYBOOKS.find((x) => x.name === name);
  if (!p) throw new Error(`Unknown prompt ${name}`);
  return { description: p.description, messages: [{ role: 'user' as const, content: { type: 'text' as const, text: playbookText(p, args) } }] };
}
