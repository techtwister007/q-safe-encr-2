import { Hono } from 'hono';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Staff app (receptionist, owner, agency): one installable page. The design system, components and screens are plain
 * files under static/staff (see docs/DESIGN_GUIDE.md). It talks only to /api/v1, the same API AI agents use.
 */
const STATIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../static');
const FILES = ['core.js', 'reception.js', 'owner.js', 'agency.js', 'setup.js', 'look.js', 'whatsapp.js'];
const versions = new Map<string, { t: number; v: string }>();

async function ver(rel: string) {
  const hit = versions.get(rel); if (hit && Date.now() - hit.t < 5000) return hit.v;
  const buf = await readFile(path.join(STATIC, rel)).catch(() => Buffer.alloc(0));
  let x = 0; for (const b of buf) x = (x * 31 + b) >>> 0;
  const v = x.toString(36); versions.set(rel, { t: Date.now(), v }); return v;
}

export function uiPages() {
  const app = new Hono();
  app.get('/app', async (c) => {
    const css = await ver('staff/staff.css');
    const scripts = await Promise.all(FILES.map(async (f) => `<script defer src="/static/staff/${f}?v=${await ver('staff/' + f)}"></script>`));
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><meta name="theme-color" content="#ffffff"><title>VectorScale</title>
<link rel="manifest" href="/app/manifest.json"><link rel="icon" href="/app/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/app/icon-192.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<link rel="preload" href="/static/fonts/poppins-latin-500.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/static/staff/staff.css?v=${css}"></head><body><div class="login"><div class="card" style="width:100%;max-width:400px"><div class="skel" style="height:60px"></div><div class="skel" style="height:120px"></div></div></div>${scripts.join('')}</body></html>`;
    return c.html(html, 200, { 'cache-control': 'no-store' });
  });
  app.get('/', (c) => c.redirect('/app'));
  const icon = (size: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9a5bd6"/><stop offset="1" stop-color="#d9777b"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="url(#g)"/><text x="256" y="350" text-anchor="middle" font-family="Poppins,Arial,sans-serif" font-size="300" font-weight="700" fill="#fff">V</text></svg>`;
  app.get('/app/icon.svg', (c) => c.body(icon(512), 200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' }));
  app.get('/app/icon-192.png', (c) => c.redirect('/static/staff/icon-192.png'));
  app.get('/app/manifest.json', (c) => c.json({
    name: 'VectorScale', short_name: 'VectorScale', description: 'Run your salon: bills, bookings, customers and reports.', start_url: '/app', scope: '/app', display: 'standalone', orientation: 'any',
    background_color: '#fdf2f2', theme_color: '#ffffff', icons: [{ src: '/static/staff/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/static/staff/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
    shortcuts: [{ name: 'Counter', url: '/app#counter' }, { name: 'Calendar', url: '/app#calendar' }, { name: 'Inbox', url: '/app#inbox' }],
  }, 200, { 'content-type': 'application/manifest+json', 'cache-control': 'public, max-age=3600' }));
  // Shell is cached so the app opens instantly; data always comes from the network (never cached).
  app.get('/app/sw.js', async (c) => {
    const v = (await Promise.all(['staff/staff.css', ...FILES.map((f) => 'staff/' + f), 'staff/icons.svg'].map(ver))).join('');
    const js = `const C='vs-staff-${v}';const SHELL=${JSON.stringify(['/static/staff/staff.css', '/static/staff/icons.svg', '/static/palette.js', '/static/fonts/poppins-latin-400.woff2', '/static/fonts/poppins-latin-500.woff2', '/static/fonts/poppins-latin-600.woff2'])};
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('vs-staff-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
if(u.pathname.startsWith('/static/staff/')||u.pathname==='/static/palette.js'||u.pathname.startsWith('/static/fonts/')){e.respondWith(fetch(e.request).then(r=>{const y=r.clone();caches.open(C).then(c=>c.put(e.request,y));return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));return}
if(u.pathname==='/app'){e.respondWith(fetch(e.request).catch(()=>new Response('<!doctype html><meta name=viewport content="width=device-width"><body style="font-family:system-ui;text-align:center;padding:48px"><h2>You are offline</h2><p>Connect to the internet and open the app again.</p>',{headers:{'content-type':'text/html'}})))}});`;
    return c.body(js, 200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache', 'service-worker-allowed': '/app' });
  });
  return app;
}
