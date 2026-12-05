import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import * as core from '@vs/core';
import { routes, openApiDocument, type RouteDef } from './registry.ts';
import './routes.ts';
import './customer-routes.ts';
import { customerCookieName } from './customer-routes.ts';
import { customHostRequests, publicPages } from './public.ts';
import { uiPages } from './ui.ts';

type Env = { Variables: { actor: core.Actor | null; authVia: 'cookie' | 'bearer' | null } };

// ───────── helpers ─────────
export function errorBody(e: unknown): { status: number; body: any } {
  if (e instanceof core.AppError) return { status: e.status, body: { error: { code: e.code, message: e.message, details: e.details ?? null } } };
  if (e instanceof z.ZodError) return { status: 400, body: { error: { code: 'validation', message: e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), details: e.issues } } };
  const pg = e as { code?: string; detail?: string; message?: string };
  if (pg?.code === '23505') return { status: 409, body: { error: { code: 'conflict', message: 'Already exists', details: pg.detail ?? null } } };
  if (pg?.code === '23503') return { status: 400, body: { error: { code: 'bad_reference', message: 'Refers to something that does not exist', details: pg.detail ?? null } } };
  if (pg?.code === '22P02') return { status: 400, body: { error: { code: 'bad_request', message: 'Invalid id or value', details: null } } };
  if (pg?.code === '42501') return { status: 403, body: { error: { code: 'forbidden', message: 'Not allowed for this business', details: null } } };
  void core.reportError(e, { where: 'request' });
  return { status: 500, body: { error: { code: 'internal', message: 'Something went wrong', details: null } } };
}

/** Shared (Postgres) rate limiter; see core.rateLimit. */
export const rateLimit = (key: string, max: number, windowMs: number) => core.rateLimit(key, max, windowMs);

/**
 * Client IP for rate limits. Behind our reverse proxy (Caddy) the proxy appends the real client address as the last
 * X-Forwarded-For hop, so we use that one (earlier hops can be forged). Behind a CDN set TRUSTED_IP_HEADER
 * (e.g. cf-connecting-ip).
 */
export function clientIp(c: Context) {
  const trusted = process.env.TRUSTED_IP_HEADER;
  if (trusted && c.req.header(trusted)) return c.req.header(trusted)!.trim();
  const hops = (c.req.header('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - 1] || c.req.header('x-real-ip') || 'local';
}

async function resolveActor(c: Context<Env>): Promise<void> {
  const auth = c.req.header('authorization');
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : null;
  const cookie = getCookie(c, 'vs_session');
  c.set('actor', null);
  c.set('authVia', null);
  try {
    if (bearer) {
      c.set('actor', bearer.startsWith('vs_ak_') || bearer.startsWith('vs_wa_') ? await core.actorForApiKey(bearer) : await core.actorForSession(bearer));
      c.set('authVia', 'bearer');
    } else if (cookie) {
      c.set('actor', await core.actorForSession(cookie));
      c.set('authVia', 'cookie');
    }
  } catch (e) {
    if (bearer) throw e; // explicit bad credentials → 401; stale cookie → anonymous
    deleteCookie(c, 'vs_session', { path: '/' });
  }
}

function wantsBool(v: string | undefined) { return v === 'true' || v === '1'; }

// ───────── app ─────────
export function createApp() {
  const app = new Hono<Env>();
  const api = new Hono<Env>();

  // client custom domains (www.mysalon.in/...) are served as /<slug>/... internally
  const mainHosts = new Set([new URL(core.publicBase()).hostname, new URL(core.shortBase()).hostname, 'localhost', '127.0.0.1']);
  // Caddy asks before issuing an on-demand certificate: only our own hosts and verified client domains get one
  app.get('/internal/tls-ask', async (c) => {
    const domain = (c.req.query('domain') ?? '').toLowerCase();
    if (!domain) return c.text('missing domain', 400);
    if (mainHosts.has(domain)) return c.text('ok');
    const b = await core.withTx(core.SYSTEM, (ctx) => core.businessForHost(ctx, domain));
    return b ? c.text('ok') : c.text('unknown domain', 404);
  });
  // a link with a trailing slash (https://salon.example/glamour-studio/) opens the same page
  app.use('*', async (c, next) => {
    const u = new URL(c.req.url);
    if (c.req.method === 'GET' && u.pathname.length > 1 && u.pathname.endsWith('/') && !u.pathname.startsWith('/api/')) return c.redirect(u.pathname.replace(/\/+$/, '') + u.search, 301);
    return next();
  });
  app.use('*', async (c, next) => {
    const host = (c.req.header('host') ?? '').toLowerCase().split(':')[0];
    if (!host || mainHosts.has(host) || customHostRequests.has(c.req.raw) || /^\/(api|media|t|app|static|internal)(\/|$)/.test(c.req.path)) return next();
    const b = await core.withTx(core.SYSTEM, (ctx) => core.businessForHost(ctx, host));
    if (!b) return next();
    const url = new URL(c.req.url);
    url.pathname = `/${b.slug}${url.pathname === '/' ? '' : url.pathname}`;
    const req = new Request(url, c.req.raw);
    customHostRequests.add(req);
    return app.fetch(req);
  });

  api.onError((e, c) => { const { status, body } = errorBody(e); return c.json(body, status as any); });
  api.use('*', async (c, next) => {
    await resolveActor(c);
    // cookie-authenticated writes must be JSON (blocks cross-site form posts)
    if (c.get('authVia') === 'cookie' && c.req.method !== 'GET' && !(c.req.header('content-type') ?? '').includes('application/json')) {
      return c.json({ error: { code: 'bad_request', message: 'Use application/json' } }, 415);
    }
    await next();
  });

  // uptime monitors: /health (database reachable) and /health/deep (jobs ran, messages not stuck, webhooks ok)
  api.get('/health', async (c) => { const h = await core.healthCheck(); return c.json(h, h.ok ? 200 : 503); });
  api.get('/health/deep', async (c) => {
    const token = process.env.HEALTH_TOKEN;
    if (token && c.req.query('token') !== token && c.req.header('authorization') !== `Bearer ${token}`) return c.json({ error: { code: 'unauthorized', message: 'Health token required' } }, 401);
    const h = await core.deepHealth({ jobsEnabled: process.env.JOBS !== 'off' });
    return c.json(h, h.ok ? 200 : 503);
  });
  api.get('/openapi.json', (c) => c.json(openApiDocument(`${core.publicBase()}/api/v1`)));

  // auth
  api.post('/auth/login', async (c) => {
    const ip = clientIp(c);
    if (!await rateLimit(`login:${ip}`, 10, 10 * 60000)) throw new core.AppError(429, 'rate_limited', 'Too many attempts, try again in a few minutes');
    const body = z.object({ email: z.string(), password: z.string() }).parse(await c.req.json());
    const r = await core.login(body.email, body.password);
    setCookie(c, 'vs_session', r.token, { httpOnly: true, sameSite: 'Lax', path: '/', secure: core.publicBase().startsWith('https'), maxAge: 30 * 86400 });
    return c.json({ ...r, me: await core.me(await core.actorForSession(r.token)) });
  });
  api.post('/auth/pin', async (c) => {
    const actor = c.get('actor');
    if (!actor) throw core.unauthorized();
    const body = z.object({ business_id: z.string().uuid(), member_id: z.string().uuid(), pin: z.string() }).parse(await c.req.json());
    if (!actor.platform && !actor.businessIds.includes(body.business_id)) throw core.forbidden();
    if (!await rateLimit(`pin:${body.business_id}:${clientIp(c)}`, 10, 5 * 60000)) throw new core.AppError(429, 'rate_limited', 'Too many attempts');
    const r = await core.pinLogin(body.business_id, body.member_id, body.pin);
    setCookie(c, 'vs_session', r.token, { httpOnly: true, sameSite: 'Lax', path: '/', secure: core.publicBase().startsWith('https'), maxAge: 86400 });
    return c.json({ ...r, me: await core.me(await core.actorForSession(r.token)) });
  });
  api.post('/auth/logout', async (c) => {
    const t = getCookie(c, 'vs_session') ?? c.req.header('authorization')?.replace('Bearer ', '');
    if (t) await core.logout(t);
    deleteCookie(c, 'vs_session', { path: '/' });
    return c.json({ ok: true });
  });

  // Meta Cloud API webhook verification handshake (GET with hub.challenge)
  api.get('/wa/webhooks/:number_id', (c) => {
    const token = process.env.META_WEBHOOK_VERIFY_TOKEN;
    if (c.req.query('hub.mode') === 'subscribe' && token && c.req.query('hub.verify_token') === token) return c.text(c.req.query('hub.challenge') ?? '');
    return c.text('forbidden', 403);
  });
  // WhatsApp provider webhook (raw body for the signature check; acknowledged fast, processed right after)
  // ChatSync's webhooks are unsigned: the secret rides in the URL (/wa/webhooks/{number_id}/{token} or ?token=)
  const waHook = async (c: Context<Env>) => {
    const id = c.req.param('number_id')!;
    if (!z.string().uuid().safeParse(id).success) return c.json({ error: { code: 'not_found', message: 'Unknown number' } }, 404);
    if (!await rateLimit(`wa-hook:${id}`, 3000, 60000)) return c.json({ error: { code: 'rate_limited', message: 'Slow down' } }, 429);
    const raw = await c.req.text();
    const headers: Record<string, string> = Object.fromEntries([...c.req.raw.headers.entries()].map(([k, v]) => [k.toLowerCase(), v]));
    delete headers['x-vs-url-token'];
    const urlToken = c.req.param('token') ?? c.req.query('token');
    if (urlToken) headers['x-vs-url-token'] = urlToken;
    const r = await core.wa.receiveWebhook(id, raw, headers);
    core.wa.kickEngine();
    return c.json({ ok: true, ...r });
  };
  api.post('/wa/webhooks/:number_id', waHook);
  api.post('/wa/webhooks/:number_id/:token', waHook);

  for (const r of routes) mount(api, r);

  app.route('/api/v1', api);
  app.route('/', uiPages());
  app.route('/', publicPages());
  app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: { code: 'not_found', message: 'No such endpoint' } }, 404) : c.html('<h1>Not found</h1>', 404)));
  app.onError((e, c) => {
    const { status, body } = errorBody(e);
    if (c.req.path.startsWith('/api/')) return c.json(body, status as any);
    return c.html(`<h1>${status === 404 ? 'Not found' : 'Error'}</h1><p>${escapeHtml(body.error.message)}</p>`, status as any);
  });
  return app;
}

function escapeHtml(s: string) { return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!); }

function mount(api: Hono<Env>, r: RouteDef) {
  const handler = async (c: Context<Env>) => {
    let actor = c.get('actor');
    const params = c.req.param() as Record<string, string>;
    const bid = params.bid;
    // customer-app routes run as the salon's public visitor (staff cookies are ignored here); the customer comes from the salon's cookie
    let customer: { id: string; name: string; phone: string } | null = null;
    if (r.public && r.customer) {
      if (!z.string().uuid().safeParse(bid).success) throw core.notFound('Business');
      actor = core.customerActor(bid);
      const token = getCookie(c, customerCookieName(bid));
      customer = token ? await core.withTx(actor, (ctx) => core.customerFromSession(ctx, bid, token)) : null;
      if (r.customer === 'required' && !customer) throw core.unauthorized('Please log in to continue');
      if (r.method !== 'GET' && !(c.req.header('content-type') ?? '').includes('application/json')) throw new core.AppError(415, 'bad_request', 'Use application/json');
    }
    if (!actor && !r.public) throw core.unauthorized();
    const query = r.query ? r.query.parse(Object.fromEntries(Object.entries(c.req.queries()).map(([k, v]) => [k, v.length > 1 ? v : v[0]]))) : {};
    const dryRunReq = r.method !== 'GET' && wantsBool(c.req.query('dry_run'));
    let body: unknown = {};
    if (r.method !== 'GET' && r.method !== 'DELETE') {
      const text = await c.req.text();
      const json = text ? JSON.parse(text) : {};
      body = r.body ? r.body.parse(json) : json;
    }
    // idempotency for writes
    const idemKey = r.method !== 'GET' ? c.req.header('idempotency-key') : undefined;
    const actorKey = `${actor?.type}:${actor?.id}`;
    if (idemKey && !dryRunReq) {
      const prev = await core.withTx(core.SYSTEM, (ctx) => core.one(ctx, 'SELECT status, response FROM idempotency_keys WHERE key = $1 AND actor_key = $2', [idemKey, actorKey]));
      if (prev) return c.json(prev.response, prev.status as any, { 'idempotent-replay': 'true' });
    }
    if (bid && actor && !actor.platform && !actor.businessIds.includes(bid)) throw core.forbidden('No access to this business');
    if (bid && c.req.path.includes('/whatsapp/') && actor && !actor.platform && !(actor.perms[bid] ?? []).includes('whatsapp')) throw core.forbidden('WhatsApp system key required');
    const ip = clientIp(c);
    const run = (ctx: core.Ctx) => r.handler({ ctx, actor: actor!, params, query, body, bid, raw: c.req.raw, ip, customer });
    if (dryRunReq) {
      const res = await core.dryRun(actor!, run);
      return c.json({ dry_run: true, result: res.result, changes: res.changes });
    }
    const result = r.noTx ? await r.handler({ ctx: null as any, actor: actor!, params, query, body, bid, raw: c.req.raw, ip, customer }) : await core.withTx(actor!, run);
    if (r.raw) return result as Response;
    const status = r.method === 'POST' && result && typeof result === 'object' && (result as any).approval_required ? 202 : 200;
    if (idemKey) await core.withTx(core.SYSTEM, (ctx) => core.q(ctx, 'INSERT INTO idempotency_keys (key, actor_key, status, response) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [idemKey, actorKey, status, JSON.stringify(result ?? null)]));
    return c.json(result ?? null, status as any);
  };
  const m = r.method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
  api[m](r.path, handler);
}
