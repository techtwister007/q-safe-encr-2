import { z } from 'zod';
import type { Actor, Ctx } from '@vs/core';

/**
 * One registry for every API route. It drives:
 *  - the Hono router (auth, validation, dry-run, idempotency, errors)
 *  - the OpenAPI document (/api/v1/openapi.json)
 *  - the MCP server's tools (routes with `mcp` set)
 */
export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export interface HandlerArgs<B = any, Q = any> {
  ctx: Ctx;
  actor: Actor;
  params: Record<string, string>;
  query: Q;
  body: B;
  bid: string;
  raw: Request;
  /** client address (for rate limits) */
  ip: string;
  /** logged-in customer of the salon, on `customer` routes */
  customer: { id: string; name: string; phone: string } | null;
}
export interface RouteDef<B = any, Q = any> {
  method: Method;
  path: string; // Hono style, relative to /api/v1
  tag: string;
  summary: string;
  body?: z.ZodType<B>;
  query?: z.ZodType<Q>;
  /** no login needed */
  public?: boolean;
  /** customer-app route of one salon (`:bid`): runs as the salon's public visitor; the customer comes from the salon cookie */
  customer?: 'optional' | 'required';
  /** run outside a DB transaction (handler manages its own) */
  noTx?: boolean;
  /** tool name for MCP; omitted = not exposed to agents */
  mcp?: string;
  /** raw response (e.g. CSV, SVG); handler returns a Response */
  raw?: boolean;
  handler: (a: HandlerArgs<B, Q>) => Promise<unknown>;
}

export const routes: RouteDef[] = [];
export function route<B = any, Q = any>(def: RouteDef<B, Q>) {
  routes.push(def as RouteDef);
}

// common schemas
export const zId = z.string().uuid();
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
export const zMonth = z.string().regex(/^\d{4}-\d{2}$/, 'YYYY-MM');
export const zPaise = z.number().int();
export const zPhone = z.string().min(6).max(20);
export const zPeriod = z.object({ from: zDate, to: zDate });
export const zAny = z.record(z.string(), z.any());

export function openApiDocument(baseUrl: string) {
  const paths: Record<string, any> = {};
  for (const r of routes) {
    const p = `/api/v1${r.path}`.replace(/:(\w+)/g, '{$1}');
    const params = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const op: any = {
      operationId: r.mcp ?? `${r.method.toLowerCase()}_${r.path.replace(/[/:]+/g, '_').replace(/^_|_$/g, '')}`,
      summary: r.summary, tags: [r.tag], parameters: params,
      responses: { 200: { description: 'OK' }, 400: { description: 'Validation error' }, 401: { description: 'Login required' }, 403: { description: 'Not allowed' }, 404: { description: 'Not found' }, 409: { description: 'Conflict' } },
    };
    if (r.query) {
      const js: any = z.toJSONSchema(r.query, { io: 'input', unrepresentable: 'any' });
      for (const [name, schema] of Object.entries(js.properties ?? {})) op.parameters.push({ name, in: 'query', required: (js.required ?? []).includes(name), schema });
    }
    if (r.method !== 'GET') op.parameters.push({ name: 'dry_run', in: 'query', required: false, schema: { type: 'boolean' }, description: 'Validate and show the changes without saving' });
    if (r.body) op.requestBody = { required: true, content: { 'application/json': { schema: z.toJSONSchema(r.body, { io: 'input', unrepresentable: 'any' }) } } };
    if (r.public) op.security = [];
    (paths[p] ??= {})[r.method.toLowerCase()] = op;
  }
  return {
    openapi: '3.1.0',
    info: { title: 'VectorScale OS API', version: '1.0.0', description: 'Every feature of the app is available here. Use `?dry_run=true` on any write to preview changes. Risky actions by AI agent keys become approvals for a human.' },
    servers: [{ url: baseUrl }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Session token or API key (vs_ak_… / vs_wa_…)' }, cookie: { type: 'apiKey', in: 'cookie', name: 'vs_session' } } },
    security: [{ bearer: [] }, { cookie: [] }],
    paths,
  };
}
