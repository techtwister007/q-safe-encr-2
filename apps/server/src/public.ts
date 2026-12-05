import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as core from '@vs/core';
import { clientIp, rateLimit } from './app.ts';
import { registerCustomerApp, renderTapPage, staticRoutes } from './customer-app.ts';

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const rs = (p: number | null | undefined) => (p === null || p === undefined ? '' : core.rupees(p));
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES: Record<string, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const SCHEMA_DAYS: Record<string, string> = { mon: 'Mo', tue: 'Tu', wed: 'We', thu: 'Th', fri: 'Fr', sat: 'Sa', sun: 'Su' };

async function bySlug(slug: string) {
  return core.withTx(core.SYSTEM, (ctx) => core.one(ctx, 'SELECT id, slug, name, status, vertical, plan, timezone, profile FROM businesses WHERE slug = $1', [slug]));
}

function priceLabel(i: any) {
  if (i.variants?.length) {
    const prices = i.variants.map((v: any) => v.price_paise);
    const min = Math.min(...prices), max = Math.max(...prices);
    return min === max ? rs(min) : `${rs(min)} – ${rs(max)}`;
  }
  if (i.price_type === 'from') return `from ${rs(i.min_price_paise ?? i.price_paise)}`;
  if (i.price_type === 'variable') return 'on consultation';
  return rs(i.price_paise);
}

function themeCss(theme: any) {
  const c = theme.colors ?? {};
  return `:root{--primary:${c.primary};--accent:${c.accent};--bg:${c.background};--text:${c.text};--muted:${c.muted};--radius:${theme.radius};--font-h:${theme.font_heading};--font-b:${theme.font_body}}`;
}

const BASE_CSS = `*{box-sizing:border-box}body{margin:0;font-family:var(--font-b,system-ui);background:var(--bg,#fff);color:var(--text,#111);line-height:1.5}
h1,h2,h3{font-family:var(--font-h,inherit);margin:.2em 0}a{color:var(--primary)}main{max-width:960px;margin:auto;padding:0 16px}
section{padding:28px 0;border-bottom:1px solid #0001}.btn{display:inline-block;padding:12px 20px;background:var(--primary);color:#fff;text-decoration:none;border-radius:var(--radius);border:0;font-size:1rem;cursor:pointer}
.btn.alt{background:var(--accent)}.hero{padding:56px 0;text-align:var(--hero-align,center)}.muted{color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.card{border:1px solid #0002;border-radius:var(--radius);padding:12px;background:#fff8}.row{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px dashed #0001}
footer{padding:24px 16px;text-align:center;font-size:.85rem}.gallery img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:var(--radius)}
label{display:block;margin:10px 0 4px}input,select,textarea{width:100%;padding:10px;font-size:1rem;border:1px solid #0003;border-radius:6px}
.tap a{display:block;margin:10px 0;text-align:center}.notice{padding:12px;border-radius:6px;background:#fff3cd}.err{background:#f8d7da}.ok{background:#d1e7dd}
table{width:100%;border-collapse:collapse}td,th{padding:6px;border-bottom:1px solid #0001;text-align:left}`;

function page(opts: { title: string; body: string; theme?: any; css?: string; head?: string; footerCredit?: boolean; description?: string; base?: string }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(opts.title)}</title>${opts.description ? `<meta name="description" content="${esc(opts.description)}">` : ''}
<style>${opts.theme ? themeCss(opts.theme) : ':root{--primary:#222;--accent:#666;--bg:#fff;--text:#111;--muted:#666;--radius:6px}'}${BASE_CSS}${opts.css ?? ''}</style>${opts.head ?? ''}</head>
<body>${opts.body}<footer class="muted">${opts.footerCredit === false ? '' : 'Crafted by <a href="https://vectorscale.in" rel="noopener">VectorScale</a>'}</footer></body></html>`;
}

function hoursRows(profile: any) {
  const h = profile?.hours;
  if (!h) return '';
  return ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => {
    const v = h[d];
    return `<div class="row"><span>${DAY_NAMES[d]}</span><span>${v === null || v === 'closed' ? 'Closed' : `${esc(v?.open ?? '10:00')} – ${esc(v?.close ?? '21:00')}`}</span></div>`;
  }).join('');
}

function jsonLd(d: any, url: string) {
  const b = d.business, p = b.profile ?? {};
  const ld: any = { '@context': 'https://schema.org', '@type': core.VERTICALS[b.vertical]?.schemaType ?? 'LocalBusiness', name: b.name, url, telephone: p.phone, image: p.cover_url ?? p.logo_url,
    address: p.address ? { '@type': 'PostalAddress', streetAddress: p.address, addressLocality: p.city, addressCountry: 'IN' } : undefined,
    geo: p.lat && p.lng ? { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng } : undefined, sameAs: [p.instagram_url].filter(Boolean),
    priceRange: '₹₹', hasOfferCatalog: { '@type': 'OfferCatalog', name: 'Services', itemListElement: d.menu.flatMap((c: any) => c.items.slice(0, 30).map((i: any) => ({ '@type': 'Offer', itemOffered: { '@type': 'Service', name: i.name }, price: ((i.variants?.[0]?.price_paise ?? i.price_paise) / 100).toFixed(0), priceCurrency: 'INR' }))) } };
  if (d.reputation) ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: d.reputation.rating, reviewCount: d.reputation.review_count };
  if (p.hours) ld.openingHours = Object.entries(p.hours).filter(([, v]: any) => v && v !== 'closed').map(([k, v]: any) => `${SCHEMA_DAYS[k]} ${v.open ?? '10:00'}-${v.close ?? '21:00'}`);
  return `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;
}

function renderSection(s: any, d: any, base: string) {
  const b = d.business, p = b.profile ?? {}, content = d.site.doc.content ?? {}, t = esc(s.props?.title ?? '');
  const tpl = (str: string) => esc(String(str ?? '').replace(/\{\{business\.name\}\}/g, b.name).replace(/\{\{business\.profile\.about\}\}/g, content.about ?? p.about ?? ''));
  switch (s.type) {
    case 'hero': return `<section class="hero" id="top">${content.hero_image ? `<img src="${esc(content.hero_image)}" alt="" style="max-width:100%;border-radius:var(--radius)">` : ''}
      <h1>${tpl(s.props?.title ?? b.name)}</h1><p class="muted">${tpl(s.props?.subtitle ?? '')}</p>${content.announcement ? `<p class="notice">${esc(content.announcement)}</p>` : ''}
      ${d.flags['booking_requests.enabled'] ? `<a class="btn" href="${base}/book">${esc(s.props?.cta ?? 'Book now')}</a>` : ''} ${p.phone ? `<a class="btn alt" href="tel:${esc(p.phone)}">Call</a>` : ''}</section>`;
    case 'offers': return d.offers.length ? `<section id="offers"><h2>${t}</h2><div class="grid">${d.offers.map((o: any) => `<div class="card"><b>${esc(o.name)}</b><br>${o.kind === 'percent' ? `${o.value}% off` : `${rs(o.value)} off`}<br><span class="muted">Code ${esc(o.code)}</span></div>`).join('')}</div></section>` : '';
    case 'services': return `<section id="services"><h2>${t}</h2>${d.menu.map((c: any) => `<h3>${esc(c.name)}</h3>${c.items.map((i: any) => `<div class="row"><span>${esc(i.name)}${i.variants?.length ? ` <span class="muted">(${i.variants.map((v: any) => esc(v.name)).join(' / ')})</span>` : ''}</span><span>${priceLabel(i)}</span></div>`).join('')}`).join('')}</section>`;
    case 'memberships': return d.products.length ? `<section id="memberships"><h2>${t}</h2><div class="grid">${d.products.map((x: any) => `<div class="card"><b>${esc(x.name)}</b><br>${rs(x.price_paise)}${x.type === 'prepaid' && x.credit_paise ? ` → get ${rs(x.credit_paise)} credit` : ''}<br><span class="muted">${esc(x.description ?? '')} Valid ${x.validity_days} days</span></div>`).join('')}</div></section>` : '';
    case 'team': return d.staff.length ? `<section id="team"><h2>${t}</h2><div class="grid">${d.staff.map((x: any) => `<div class="card"><b>${esc(x.name)}</b><br><span class="muted">${esc(x.role_label ?? '')} ${esc(x.level ?? '')}</span></div>`).join('')}</div></section>` : '';
    case 'gallery': { const g = content.gallery ?? p.gallery ?? []; return g.length ? `<section id="gallery" class="gallery"><h2>${t}</h2><div class="grid">${g.map((u: string) => `<img loading="lazy" src="${esc(u)}" alt="">`).join('')}</div></section>` : ''; }
    case 'reviews': { const tm = content.testimonials ?? []; return d.reputation || tm.length ? `<section id="reviews"><h2>${t}</h2>${d.reputation ? `<p><b>${d.reputation.rating}★</b> from ${d.reputation.review_count} Google reviews ${p.google_review_url ? `· <a href="${esc(p.google_review_url)}">Write a review</a>` : ''}</p>` : ''}${tm.map((x: any) => `<blockquote class="card">${esc(x.text)}<br><span class="muted">— ${esc(x.name)}${x.rating ? ` · ${'★'.repeat(x.rating)}` : ''}</span></blockquote>`).join('')}</section>` : ''; }
    case 'instagram': return p.instagram_url ? `<section id="instagram"><h2>${t}</h2><a class="btn alt" href="${esc(p.instagram_url)}" rel="noopener">Instagram</a></section>` : '';
    case 'map_hours': return `<section id="visit"><h2>${t}</h2>${p.address ? `<p>${esc(p.address)}</p>` : ''}${hoursRows(p)}<p>${p.map_url || p.address ? `<a class="btn alt" href="${esc(p.map_url ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${b.name} ${p.address}`)}`)}">Directions</a>` : ''}</p></section>`;
    case 'faq': { const f = content.faq ?? p.faq ?? []; return f.length ? `<section id="faq"><h2>${t}</h2>${f.map((x: any) => `<details><summary>${esc(x.q)}</summary><p>${esc(x.a)}</p></details>`).join('')}</section>` : ''; }
    case 'bridal': { const items = d.menu.filter((c: any) => /bridal|makeup/i.test(c.name)).flatMap((c: any) => c.items); return `<section id="bridal"><h2>${t}</h2>${items.map((i: any) => `<div class="row"><span>${esc(i.name)}</span><span>${priceLabel(i)}</span></div>`).join('')}<p><a class="btn" href="${base}/book?bridal=1">Enquire for your date</a></p></section>`; }
    default: return '';
  }
}

export async function renderSite(businessId: string, base: string, opts: { preview?: boolean } = {}) {
  const d = await core.withTx(core.publicActor(businessId), (ctx) => core.publicSiteData(ctx, businessId, opts));
  if (!d.site) return null;
  const b = d.business, p = b.profile ?? {};
  const doc = d.site.doc;
  const body = doc.custom_home_html && d.flags['site.custom_code']
    ? `<main>${doc.custom_home_html}</main>`
    : `<main>${d.site.sections.filter((s: any) => s.enabled).map((s: any) => renderSection(s, d, base)).join('')}</main>`;
  const head = [jsonLd(d, base), `<link rel="canonical" href="${esc(base)}">`,
    d.flags['site.branded_app'] ? `<link rel="manifest" href="${base}/manifest.json"><meta name="theme-color" content="${esc(d.site.theme.colors?.primary)}">` : '',
    `<meta property="og:title" content="${esc(b.name)}"><meta property="og:type" content="website">${p.cover_url ? `<meta property="og:image" content="${esc(p.cover_url)}">` : ''}`,
    opts.preview ? '<meta name="robots" content="noindex">' : ''].join('');
  const css = `${d.site.theme.hero_style === 'left' ? ':root{--hero-align:left}' : ''}${d.site.theme.button_style === 'pill' ? '.btn{border-radius:999px}' : ''}${d.flags['site.custom_code'] ? doc.custom_css : ''}`;
  return page({ title: doc.seo?.title ?? `${b.name}${p.city ? ` · ${p.city}` : ''}`, description: doc.seo?.description ?? doc.content?.about ?? p.about, theme: d.site.theme, css, head, body: (opts.preview ? '<p class="notice" style="text-align:center">Preview of unpublished changes</p>' : '') + body, footerCredit: !!d.flags['site.footer_credit'] });
}

async function siteTheme(businessId: string) {
  const s = await core.withTx(core.SYSTEM, (ctx) => core.siteForRender(ctx, businessId, {}).catch(() => null));
  const f = await core.withTx(core.SYSTEM, (ctx) => core.flags(ctx, businessId));
  return { theme: s?.theme, footerCredit: !!f['site.footer_credit'] };
}

/** Requests that arrived on a client's custom domain (rewritten to /:slug internally). */
export const customHostRequests = new WeakSet<Request>();
const isCustom = (c: Context) => customHostRequests.has(c.req.raw);

/** URL base for a business as seen by this request (custom domain or /slug). */
function baseFor(c: Context, slug: string) {
  return isCustom(c) ? '' : `/${slug}`;
}

export function publicPages() {
  const app = new Hono();

  staticRoutes(app);
  app.get('/media/*', async (c) => {
    const rel = c.req.path.slice('/media/'.length);
    if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}(-\d{1,5})?\.(jpg|png|webp|gif|svg|json)$/.test(rel)) return c.notFound();
    try {
      const buf = await readFile(path.join(core.mediaDir(), rel));
      const ext = rel.split('.').pop()!;
      const type = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', json: 'application/json' }[ext]!;
      return c.body(buf, 200, { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
    } catch { return c.notFound(); }
  });

  app.get('/llms.txt', (c) => c.text(`# VectorScale OS\n\nAPI for AI agents: ${core.publicBase()}/api/v1/openapi.json (Bearer API key).\nMCP server: npm run mcp (env VS_API_URL, VS_API_KEY). Agent rules: AGENTS.md in the repository.\nRisky actions return 202 and wait for human approval. Use ?dry_run=true before changes.\n`));
  app.get('/robots.txt', (c) => c.text(`User-agent: *\nAllow: /\nDisallow: /app\nDisallow: /api\nSitemap: ${core.publicBase()}/sitemap.xml\n`));
  app.get('/sitemap.xml', async (c) => {
    const rows = await core.withTx(core.SYSTEM, (ctx) => core.q(ctx, `SELECT b.slug, s.updated_at FROM businesses b JOIN sites s ON s.business_id = b.id WHERE b.status = 'active' AND s.published_version > 0`));
    const urls = rows.map((r: any) => `${core.publicBase()}/${r.slug}`);
    return c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${esc(u)}</loc></url>`).join('')}</urlset>`, 200, { 'content-type': 'application/xml' });
  });

  // ───────── NFC / QR tap pages ─────────
  app.get('/t/:code', async (c) => {
    const link = await core.withTx(core.SYSTEM, (ctx) => core.linkByCode(ctx, c.req.param('code')));
    if (!link || !link.active || link.business_status !== 'active') return c.html(page({ title: 'Link not active', body: '<main><h1>This link is not active</h1></main>' }), 404);
    const source = c.req.query('s') ?? 'nfc';
    // counts are spam-protected: one visitor can add at most 20 opens an hour
    if (await rateLimit(`tap:${link.id}:${clientIp(c)}`, 20, 60 * 60000)) await core.withTx(core.publicActor(link.business_id), (ctx) => core.recordLinkEvent(ctx, link, 'open', { source }));
    const buttons = await core.withTx(core.publicActor(link.business_id), (ctx) => core.tapButtons(ctx, link.business_id, link));
    if (link.kind === 'redirect') {
      const dest = buttons.find((b) => b.key === link.destination)?.href ?? link.destination;
      return c.redirect(dest, 302);
    }
    const b = await core.withTx(core.SYSTEM, (ctx) => core.one(ctx, 'SELECT id, slug, name, timezone, profile FROM businesses WHERE id = $1', [link.business_id]));
    const rose = await renderTapPage(b, link, buttons, source);
    if (rose) return c.html(rose);
    const t = await siteTheme(link.business_id);
    const body = `<main class="tap" style="max-width:420px"><h1 style="text-align:center">${esc(b.name)}</h1>${buttons.map((x, i) => `<a class="btn${i ? ' alt' : ''}" href="/t/${esc(link.code)}/go/${x.key}?s=${esc(source)}">${esc(x.label)}</a>`).join('')}</main>`;
    return c.html(page({ title: b.name, body, theme: t.theme, footerCredit: t.footerCredit, head: '<meta name="robots" content="noindex">' }));
  });
  app.get('/t/:code/go/:button', async (c) => {
    const link = await core.withTx(core.SYSTEM, (ctx) => core.linkByCode(ctx, c.req.param('code')));
    if (!link || !link.active) return c.notFound();
    const buttons = await core.withTx(core.publicActor(link.business_id), (ctx) => core.tapButtons(ctx, link.business_id, link));
    const btn = buttons.find((b) => b.key === c.req.param('button'));
    if (!btn) return c.notFound();
    if (await rateLimit(`tapc:${link.id}:${clientIp(c)}`, 30, 60 * 60000)) await core.withTx(core.publicActor(link.business_id), (ctx) => core.recordLinkEvent(ctx, link, 'click', { button: btn.key, source: c.req.query('s') ?? 'nfc' }));
    return c.redirect(btn.href!, 302);
  });

  // ───────── per-business public pages ─────────
  const pub = new Hono();
  pub.use('*', async (c, next) => {
    const custom = isCustom(c);
    const slug = c.req.param('slug');
    if (!slug || core.RESERVED_SLUGS.has(slug)) return c.notFound();
    const b = await bySlug(slug);
    if (!b) return c.notFound();
    // a business with a live custom domain: old vectorscale.in/slug links 301 to the domain
    if (!custom) {
      const dom = await core.withTx(core.SYSTEM, (ctx) => core.one(ctx, `SELECT host FROM domains WHERE business_id = $1 AND status = 'active' ORDER BY verified_at DESC LIMIT 1`, [b.id]));
      if (dom && c.req.method === 'GET') {
        const rest = c.req.path.slice(`/${slug}`.length) || '/';
        return c.redirect(`https://${dom.host}${rest}${new URL(c.req.url).search}`, 301);
      }
    }
    if (b.status !== 'active') return c.html(page({ title: b.name, body: `<main><h1>${esc(b.name)}</h1><p>This page is temporarily unavailable.</p></main>` }), 503);
    c.set('biz' as never, b as never);
    await next();
  });

  const biz = (c: Context) => c.get('biz' as never) as any;
  registerCustomerApp(pub, { biz, baseFor, canPreview: async (c, b) => {
    const tok = getCookie(c, 'vs_session');
    const actor = tok ? await core.actorForSession(tok).catch(() => null) : null;
    return !!actor && (actor.platform || (actor.perms[b.id] ?? []).includes('site.read'));
  } });

  pub.get('/', async (c) => {
    const b = biz(c);
    let preview = false;
    if (c.req.query('preview')) {
      const tok = getCookie(c, 'vs_session');
      const actor = tok ? await core.actorForSession(tok).catch(() => null) : null;
      preview = !!actor && (actor.platform || (actor.perms[b.id] ?? []).includes('site.read'));
    }
    const html = await renderSite(b.id, baseFor(c, b.slug), { preview });
    if (!html) return c.html(page({ title: b.name, body: `<main><h1>${esc(b.name)}</h1><p>Website coming soon.</p></main>` }), 200);
    return c.html(html);
  });

  pub.get('/manifest.json', async (c) => {
    const b = biz(c);
    const f = await core.withTx(core.SYSTEM, (ctx) => core.flags(ctx, b.id));
    if (!f['site.branded_app']) return c.notFound();
    const t = await siteTheme(b.id);
    const start = baseFor(c, b.slug) || '/';
    return c.json({ name: b.name, short_name: b.name.slice(0, 12), start_url: start, scope: start, display: 'standalone', background_color: t.theme?.colors?.background ?? '#ffffff', theme_color: t.theme?.colors?.primary ?? '#000000',
      icons: b.profile?.logo_url ? [{ src: b.profile.logo_url, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] : [] });
  });

  // booking request form
  pub.get('/book', async (c) => {
    const b = biz(c);
    const d = await core.withTx(core.publicActor(b.id), (ctx) => core.publicSiteData(ctx, b.id));
    if (!d.flags['booking_requests.enabled']) return c.html(page({ title: b.name, body: `<main><h1>${esc(b.name)}</h1><p>Please call us to book: ${esc(b.profile?.phone ?? '')}</p></main>` }));
    const exact = d.flags['booking.exact_times'];
    const today = core.localDate(new Date(), b.timezone);
    const options = d.menu.map((cat: any) => `<optgroup label="${esc(cat.name)}">${cat.items.filter((i: any) => i.kind === 'service').flatMap((i: any) => i.variants?.length ? i.variants.map((v: any) => `<option value="${i.id}:${v.id}">${esc(i.name)} – ${esc(v.name)} (${rs(v.price_paise)})</option>`) : [`<option value="${i.id}:">${esc(i.name)} (${priceLabel(i)})</option>`]).join('')}</optgroup>`).join('');
    const body = `<main style="max-width:520px"><h1>Book at ${esc(b.name)}</h1><p class="muted">Send a request and we will confirm on WhatsApp.</p>
      <form method="post"><label>Your name</label><input name="name" required maxlength="80"><label>Mobile number</label><input name="phone" required inputmode="tel" maxlength="15">
      <label>Service</label><select name="item" required>${options}</select><label>Another service (optional)</label><select name="item2"><option value="">—</option>${options}</select>
      <label>Day</label><input type="date" name="date" required min="${today}" value="${today}">
      ${exact ? '<label>Time</label><input type="time" name="time" required>' : '<label>Time</label><select name="time_of_day"><option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option></select>'}
      ${c.req.query('bridal') ? '<label>Event date</label><input type="date" name="event_date"><label>How many people?</label><input name="people" inputmode="numeric">' : ''}
      <label>Note (optional)</label><textarea name="notes" maxlength="500"></textarea><input type="text" name="website" style="display:none" tabindex="-1" autocomplete="off">
      <p><button class="btn" type="submit">Send request</button></p></form></main>`;
    return c.html(page({ title: `Book · ${b.name}`, body, theme: d.site?.theme, footerCredit: !!d.flags['site.footer_credit'] }));
  });
  pub.post('/book', async (c) => {
    const b = biz(c);
    const t = await siteTheme(b.id);
    if (!await rateLimit(`book:${b.id}:${clientIp(c)}`, 5, 60 * 60000)) return c.html(page({ title: b.name, theme: t.theme, body: '<main><p class="notice err">Too many requests. Please call or WhatsApp us.</p></main>' }), 429);
    const f = await c.req.parseBody();
    if (f.website) return c.html(page({ title: b.name, theme: t.theme, body: '<main><p class="notice ok">Thanks!</p></main>' })); // honeypot
    const parse = (v: unknown) => { const [item_id, variant_id] = String(v ?? '').split(':'); return item_id ? { item_id, variant_id: variant_id || null } : null; };
    const items = [parse(f.item), parse(f.item2)].filter(Boolean) as any[];
    const notes = [f.notes, f.people ? `People: ${f.people}` : ''].filter(Boolean).join('\n');
    try {
      await core.withTx(core.publicActor(b.id, ['bookings.write', 'bookings.read', 'customers.write', 'customers.read']), (ctx) => core.requestBooking(ctx, b.id, {
        name: String(f.name ?? '').slice(0, 80), phone: String(f.phone ?? ''), items, date: String(f.date ?? ''), time_of_day: (f.time_of_day as any) || null, time: (f.time as string) || null,
        notes: notes || null, source: 'website', event_date: (f.event_date as string) || null,
      }));
      return c.html(page({ title: b.name, theme: t.theme, footerCredit: t.footerCredit, body: `<main><h1>Request sent</h1><p class="notice ok">Thank you! ${esc(b.name)} will confirm your time on WhatsApp shortly.</p><p><a href="${baseFor(c, b.slug) || '/'}">Back</a></p></main>` }));
    } catch (e: any) {
      const msg = e instanceof core.AppError ? e.message : 'Could not send the request. Please try again.';
      return c.html(page({ title: b.name, theme: t.theme, body: `<main><p class="notice err">${esc(msg)}</p><p><a href="javascript:history.back()">Go back</a></p></main>` }), 400);
    }
  });

  // card: ask for link on WhatsApp
  pub.get('/card', async (c) => {
    const b = biz(c), t = await siteTheme(b.id);
    return c.html(page({ title: `My card · ${b.name}`, theme: t.theme, footerCredit: t.footerCredit, body: `<main style="max-width:420px"><h1>My card</h1><p>Enter your number. We will send your card link (balance, points, sessions) to your WhatsApp.</p><form method="post"><label>Mobile number</label><input name="phone" required inputmode="tel"><p><button class="btn">Send my card</button></p></form></main>` }));
  });
  pub.post('/card', async (c) => {
    const b = biz(c), t = await siteTheme(b.id);
    if (!await rateLimit(`card:${b.id}:${clientIp(c)}`, 5, 60 * 60000)) return c.html(page({ title: b.name, theme: t.theme, body: '<main><p class="notice err">Too many requests.</p></main>' }), 429);
    const f = await c.req.parseBody();
    try {
      const r = await core.withTx(core.publicActor(b.id), (ctx) => core.requestCardLink(ctx, b.id, String(f.phone ?? '')));
      return c.html(page({ title: b.name, theme: t.theme, footerCredit: t.footerCredit, body: `<main><p class="notice ok">${esc(r.message)}</p></main>` }));
    } catch (e: any) {
      return c.html(page({ title: b.name, theme: t.theme, body: `<main><p class="notice err">${esc(e.message)}</p></main>` }), 400);
    }
  });

  pub.get('/c/:token', async (c) => {
    const b = biz(c), t = await siteTheme(b.id);
    const d = await core.withTx(core.publicActor(b.id), (ctx) => core.cardPage(ctx, b.id, c.req.param('token')));
    const bal = d.balances;
    const ents = (bal.entitlements ?? []).map((e: any) => `<div class="card"><b>${esc(e.name)}</b> <span class="muted">${esc(e.type)}${e.family_shared ? ' · family' : ''}</span><br>
      ${e.type === 'prepaid' ? `Balance <b>${rs(e.prepaid_paise)}</b><br>` : ''}${(e.sessions ?? []).map((s: any) => `${esc(s.name)}: <b>${s.left}</b> left<br>`).join('')}
      ${e.expires_at ? `<span class="muted">Valid till ${esc(core.localDate(new Date(e.expires_at), b.timezone))}</span>` : ''}</div>`).join('');
    const body = `<main style="max-width:520px"><h1>${esc(b.name)}</h1><h2>Hi ${esc(d.customer.name)}</h2>
      <div class="grid">${bal.points ? `<div class="card">Points<br><b>${bal.points}</b></div>` : ''}${bal.stamps ? `<div class="card">Stamps<br><b>${bal.stamps}</b></div>` : ''}${bal.prepaid_paise ? `<div class="card">Prepaid<br><b>${rs(bal.prepaid_paise)}</b></div>` : ''}<div class="card">Visits<br><b>${d.customer.visits}</b></div></div>
      ${ents ? `<h3>Your cards</h3><div class="grid">${ents}</div>` : ''}
      ${d.upcoming.length ? `<h3>Upcoming</h3>${d.upcoming.map((u: any) => `<div class="row"><span>${esc(u.services ?? '')}</span><span>${u.start_at ? esc(new Date(u.start_at).toLocaleString('en-IN', { timeZone: b.timezone, dateStyle: 'medium', timeStyle: 'short' })) : 'Requested'}</span></div>`).join('')}` : ''}
      ${d.visits.length ? `<h3>Recent visits</h3>${d.visits.map((v: any) => `<div class="row"><span>${esc(v.items ?? '')}</span><span>${rs(v.total_paise)}</span></div>`).join('')}` : ''}
      <p><a class="btn" href="${baseFor(c, b.slug)}/book">Book again</a></p></main>`;
    return c.html(page({ title: `My card · ${b.name}`, theme: t.theme, footerCredit: t.footerCredit, body, head: '<meta name="robots" content="noindex">' }));
  });

  pub.get('/bill/:token', async (c) => {
    const b = biz(c), t = await siteTheme(b.id);
    const d = await core.withTx(core.publicActor(b.id), (ctx) => core.billPage(ctx, b.id, c.req.param('token')));
    const o = d.order;
    const body = `<main style="max-width:560px"><h1>${esc(d.business.name)}</h1><p class="muted">${esc(d.business.address ?? '')} ${d.business.gstin ? `· GSTIN ${esc(d.business.gstin)}` : ''}</p>
      <h2>${o.gst_invoice ? 'Tax invoice' : 'Bill'} #${o.number}</h2><p class="muted">${esc(new Date(o.created_at).toLocaleString('en-IN', { timeZone: b.timezone }))}${o.status === 'cancelled' ? ' · <b>CANCELLED</b>' : ''}</p>
      <table><tr><th>Item</th><th>Amount</th></tr>${d.lines.map((l: any) => `<tr><td>${esc(l.name)}${l.qty > 1 ? ` × ${l.qty}` : ''}${l.package_value_paise ? ' <span class="muted">(package)</span>' : ''}${l.benefit_free ? ' <span class="muted">(member benefit)</span>' : ''}</td><td>${rs(l.net_paise)}</td></tr>`).join('')}</table>
      ${o.member_discount_paise ? `<div class="row"><span>Member savings</span><span>${rs(o.member_discount_paise)}</span></div>` : ''}${o.offer_discount_paise ? `<div class="row"><span>Offer</span><span>−${rs(o.offer_discount_paise)}</span></div>` : ''}
      ${o.manual_discount_paise ? `<div class="row"><span>Discount</span><span>−${rs(o.manual_discount_paise)}</span></div>` : ''}${o.points_value_paise ? `<div class="row"><span>Points used</span><span>−${rs(o.points_value_paise)}</span></div>` : ''}
      ${d.tax_breakup.map((x: any) => `<div class="row"><span>CGST ${x.rate_bps / 200}% / SGST ${x.rate_bps / 200}%</span><span>${rs(x.cgst_paise)} + ${rs(x.sgst_paise)}</span></div>`).join('')}
      <div class="row"><b>Total</b><b>${rs(o.total_paise)}</b></div>${d.payments.map((p: any) => `<div class="row"><span class="muted">${esc(p.kind === 'refund' ? 'Refund' : p.mode)}</span><span>${p.kind === 'refund' ? '−' : ''}${rs(p.amount_paise)}</span></div>`).join('')}
      ${o.due_paise ? `<div class="row"><b>Pending</b><b>${rs(o.due_paise)}</b></div>` : ''}<p class="muted">${esc(d.business.footer ?? 'Thank you for visiting!')}</p></main>`;
    return c.html(page({ title: `Bill #${o.number} · ${b.name}`, theme: t.theme, footerCredit: t.footerCredit, body, head: '<meta name="robots" content="noindex">' }));
  });

  pub.get('/f/:token', async (c) => {
    const b = biz(c), t = await siteTheme(b.id);
    const d = await core.withTx(core.publicActor(b.id), (ctx) => core.feedbackContext(ctx, b.id, c.req.param('token')));
    if (d.already_submitted) return c.html(page({ title: b.name, theme: t.theme, body: '<main><p class="notice ok">Thanks, we have your feedback.</p></main>' }));
    const body = `<main style="max-width:420px"><h1>How was your visit to ${esc(d.business)}?</h1><form method="post"><div style="font-size:2rem">${[1, 2, 3, 4, 5].map((n) => `<label style="display:inline"><input type="radio" name="rating" value="${n}" required style="width:auto"> ${n}★</label>`).join(' ')}</div>
      <label>Anything we should know? (only the owner sees this)</label><textarea name="comment" maxlength="1000"></textarea><p><button class="btn">Send</button></p></form></main>`;
    return c.html(page({ title: `Feedback · ${b.name}`, theme: t.theme, footerCredit: t.footerCredit, body, head: '<meta name="robots" content="noindex">' }));
  });
  pub.post('/f/:token', async (c) => {
    const b = biz(c), t = await siteTheme(b.id);
    const token = c.req.param('token');
    core.readToken(token, b.id);
    const f = await c.req.parseBody();
    const rating = Number(f.rating);
    try {
      await core.withTx(core.publicActor(b.id), (ctx) => core.submitFeedback(ctx, token, { rating, comment: String(f.comment ?? '').slice(0, 1000) || null }));
    } catch (e: any) {
      return c.html(page({ title: b.name, theme: t.theme, body: `<main><p class="notice err">${esc(e.message)}</p></main>` }), 400);
    }
    const ctxInfo = await core.withTx(core.publicActor(b.id), (ctx) => core.feedbackContext(ctx, b.id, token));
    const happy = rating >= ctxInfo.google_min_rating;
    // soft routing: unhappy customers reach the owner first, but are never kept from Google (Google forbids review gating)
    const ask = happy && ctxInfo.review_url
      ? `<p>Would you share this on Google? It really helps us.</p><a class="btn" href="${esc(ctxInfo.review_url)}">Rate us on Google</a>`
      : `<p>Sorry it was not perfect. The owner will look into it personally and get back to you.</p>${!happy && ctxInfo.routing === 'soft' && ctxInfo.review_url ? `<p class="muted" style="font-size:.85rem;margin-top:2rem">You can also review us on <a href="${esc(ctxInfo.review_url)}">Google</a>.</p>` : ''}`;
    return c.html(page({ title: b.name, theme: t.theme, footerCredit: t.footerCredit, body: `<main><h1>Thank you!</h1>${ask}</main>` }));
  });

  pub.get('/r/:token/pdf', async (c) => {
    const b = biz(c);
    const r = await core.withTx(core.publicActor(b.id), (ctx) => core.reportPage(ctx, b.id, c.req.param('token')));
    const pdf = await core.reportPdf(r, b.name);
    return c.body(pdf as any, 200, { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${b.slug}-${r.period}.pdf"`, 'x-robots-tag': 'noindex' });
  });
  pub.get('/r/:token', async (c) => {
    const b = biz(c), t = await siteTheme(b.id);
    const r = await core.withTx(core.publicActor(b.id), (ctx) => core.reportPage(ctx, b.id, c.req.param('token')));
    const d = r.data;
    const i = d.insights, g = d.growth;
    const body = `<main><h1>${esc(b.name)} · ${esc(r.period)} report</h1><p><a class="btn alt" href="${baseFor(c, b.slug)}/r/${esc(c.req.param('token'))}/pdf">Download PDF</a></p>${d.agency_note ? `<p class="notice">${esc(d.agency_note)}</p>` : ''}<ul>${d.highlights.map((h: string) => `<li>${esc(h)}</li>`).join('')}</ul>
      <h2>Sales</h2><div class="grid"><div class="card">Sales<br><b>${rs(i.sales)}</b></div><div class="card">Collected<br><b>${rs(i.collected_paise)}</b></div><div class="card">Bills<br><b>${i.bills}</b></div><div class="card">Average bill<br><b>${rs(i.avg_bill_paise)}</b></div></div>
      <h2>By stylist</h2><table><tr><th>Stylist</th><th>Services</th><th>Revenue</th><th>Commission</th></tr>${i.by_staff.map((s: any) => `<tr><td>${esc(s.name)}</td><td>${s.services}</td><td>${rs(s.revenue_paise)}</td><td>${rs(s.commission_paise)}</td></tr>`).join('')}</table>
      <h2>Growth</h2><div class="grid"><div class="card">Came back after reminders<br><b>${g.returned_after_reminders.customers}</b> · ${rs(g.returned_after_reminders.revenue_paise)}</div><div class="card">Messages sent<br><b>${g.messages_sent_total}</b></div><div class="card">Card taps<br><b>${g.taps.reduce((a: number, x: any) => a + x.opens, 0)}</b></div>${g.reputation ? `<div class="card">Google rating<br><b>${g.reputation.rating}★</b> (${g.reputation.reviews})</div>` : ''}</div>
      <h2>Customers</h2><p>${d.customers.total} customers · ${d.customers.members} members · repeat rate ${i.repeat_rate_percent}%</p></main>`;
    return c.html(page({ title: `Report ${r.period} · ${b.name}`, theme: t.theme, footerCredit: t.footerCredit, body, head: '<meta name="robots" content="noindex">' }));
  });

  pub.get('/sitemap.xml', (c) => c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${esc(new URL(c.req.url).origin)}/</loc></url></urlset>`, 200, { 'content-type': 'application/xml' }));
  app.route('/:slug', pub);
  return app;
}

export { DAYS };
