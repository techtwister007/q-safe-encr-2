import * as core from '@vs/core';
import { esc, initials } from '../shared/format.ts';
import { icon, spriteFor } from '../shared/icons.ts';
import { jsonLd } from '../shared/seo.ts';
import type { PageData, Rendered } from '../types.ts';

const NAV: [string, string, string, string][] = [['home', 'Home', 'house', '/'], ['services', 'Services', 'compass', '/services'], ['appointments', 'Bookings', 'calendar-days', '/appointments'], ['offers', 'Offers', 'gift', '/offers'], ['profile', 'Profile', 'user-round', '/profile']];
/** Which tab is lit for each screen. */
const TAB: Record<string, string> = { home: 'home', welcome: 'home', gallery: 'home', reviews: 'home', about: 'home', faq: 'home', services: 'services', service: 'services', stylist: 'services', time: 'services', summary: 'services', appointments: 'appointments', confirmed: 'appointments', offers: 'offers', profile: 'profile', profileEdit: 'profile', history: 'profile' };

function topbar(p: PageData, r: Rendered) {
  const lg = p.d.splash?.logo_url ?? p.b.profile?.logo_url;
  const links: [string, string][] = [['Home', '/'], ['Services', '/services'], ['Offers', '/offers'], ['Gallery', '/gallery'], ['Reviews', '/reviews'], ['Visit us', '/about']];
  const cur = (href: string) => ((r.nav === 'home' && href === '/') || (r.nav === 'services' && href === '/services') ? ' aria-current="page"' : '');
  return `<header class="topbar"><div class="in"><a class="logo" href="${p.base}/"><span class="lg">${lg ? `<img src="${esc(lg)}" alt="">` : esc(initials(p.b.name))}</span><span>${esc(p.b.name)}</span></a>
    <nav aria-label="Site">${links.map(([l, h]) => `<a href="${p.base}${h === '/' ? '/' : h}"${cur(h)}>${l}</a>`).join('')}</nav>
    <div class="acts">${p.customer ? `<a class="chip" href="${p.base}/profile">${icon('user-round', 'sm')} ${esc(p.customer.name.split(' ')[0])}</a>` : `<a class="chip" href="${p.base}/login">${icon('log-in', 'sm')} Log in</a>`}<a class="btn" href="${p.base}/services" data-book>Book now</a></div></div></header>`;
}

function footer(p: PageData) {
  const pr = p.b.profile ?? {};
  return `<footer class="dfoot"><div class="page"><div class="cols"><div><h4 style="font-size:18px">${esc(p.b.name)}</h4><p style="max-width:34ch">${esc(pr.about ?? '')}</p></div>
    <div><h4>Explore</h4><a href="${p.base}/services">Services</a><a href="${p.base}/offers">Offers</a><a href="${p.base}/gallery">Our work</a><a href="${p.base}/reviews">Reviews</a></div>
    <div><h4>Account</h4><a href="${p.base}/login">Log in</a><a href="${p.base}/appointments">My appointments</a><a href="${p.base}/profile">Profile</a><a href="${p.base}/faq">Questions</a></div>
    <div><h4>Visit</h4>${pr.address ? `<p>${esc(pr.address)}</p>` : ''}${pr.phone ? `<a href="tel:${esc(pr.phone)}">${esc(pr.phone)}</a>` : ''}${pr.instagram_url ? `<a href="${esc(pr.instagram_url)}" rel="noopener">Instagram</a>` : ''}</div></div>
    <div class="credit"><span>&copy; ${new Date().getFullYear()} ${esc(p.b.name)}</span>${p.flags['site.footer_credit'] ? `<span>Crafted by <a href="https://vectorscale.in" rel="noopener" style="display:inline">VectorScale</a></span>` : '<span></span>'}</div></div></footer>`;
}

function splash(p: PageData) {
  const s = p.d.splash ?? {}, name = esc(p.b.name);
  const bg = s.background && /^#[0-9a-fA-F]{6}$/.test(s.background) ? s.background : null;
  const ink = bg ? core.palette.onColor(bg) : null;
  const staticMark = s.logo_url ? `<img src="${esc(s.logo_url)}" alt="">` : `<span class="nm">${name}</span>`;
  return `<div class="splash" id="splash" role="status" aria-label="Loading ${name}"${s.lottie_url ? ` data-lottie="${esc(s.lottie_url)}"` : ''}${bg ? ` style="--splash-bg:${bg};--splash-ink:${ink}"` : ''}>
    <div class="mark">${s.lottie_url ? '<div class="lottie"></div>' : ''}<div class="static"${s.lottie_url ? ' hidden' : ''}>${staticMark}</div></div>${s.lottie_url || s.logo_url ? `<div class="nm" style="font-size:20px">${name}</div>` : ''}<div class="dots" aria-hidden="true"><i></i><i></i><i></i></div></div>`;
}

/** The whole document around one screen. */
export function shell(p: PageData, r: Rendered, tokensCss: string, cssHref: string) {
  if (r.nav) r = { ...r, nav: (TAB[p.x.screen] ?? r.nav) as any };
  const idx = Math.max(0, NAV.findIndex((n) => n[0] === r.nav));
  const hasCtaBar = r.body.includes('class="cta-bar');
  const bottom = r.bare || r.nav === undefined || hasCtaBar ? '' : `<nav class="bottom-nav" aria-label="Main"><div class="tabs${r.nav ? '' : ' none'}" style="--idx:${idx}"><span class="ind" aria-hidden="true"></span>${NAV.map(([k, label, ic, href]) => `<a href="${p.base}${href}"${r.nav === k ? ' aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`).join('')}</div></nav>`;
  const inner = `${r.bare ? '' : topbar(p, r)}${r.body}${r.bare ? '' : footer(p)}${bottom}`;
  const hasCta = r.body.includes('class="cta-bar');
  const branded = !!p.flags['site.branded_app'];
  const cfg = JSON.stringify({ bid: p.b.id, base: p.base, embed: p.embed, sw: branded ? `${p.base}/sw.js` : null }).replace(/</g, '\\u003c');
  const color = core.palette.parseHex(p.x.themeColor ?? '') ? p.x.themeColor : '#ffffff';
  const body = `<div class="app${r.nav === undefined || r.bare ? ' nonav' : ''}${hasCta ? ' sticky-cta' : ''}${r.bodyClass ? ` ${r.bodyClass}` : ''}">${inner}</div>
    <div class="bsheet" id="bsheet" hidden><div class="scrim" data-close-book></div><div class="panel" role="dialog" aria-modal="true" aria-label="Book an appointment"><header><span>Book an appointment</span><button type="button" class="iconbtn close" data-close-book aria-label="Close">${icon('x')}</button></header><iframe title="Booking" src="about:blank"></iframe></div></div>
    <div class="cartbar" id="cartbar" hidden><div class="sum"><b data-cart-count></b><span data-cart-total></span></div><a class="go" href="${p.base}/book/stylist" data-cart-go>Continue ${icon('arrow-right', 'sm')}</a></div>
    <div class="offline" id="offline" role="status" hidden>You are offline. Some things may not work.</div>`;
  const splashOn = r.splash && !p.embed && !p.preview;
  const headScript = splashOn ? `<script>(function(){try{var d=document.documentElement,s=${JSON.stringify(p.b.slug)},ua=navigator.userAgent;if(/bot|crawl|spider|lighthouse|slurp|preview/i.test(ua))return;var k='vs_s_'+s;window.__vsT0=Date.now();if(!sessionStorage.getItem(k)){sessionStorage.setItem(k,'1');d.classList.add('splash-on')}${r.nav === 'home' && !p.customer ? `;var w='vs_w_'+s;if(!localStorage.getItem(w)&&!/[?&]welcomed=1/.test(location.search)&&innerWidth<768){location.replace(${JSON.stringify(`${p.base}/welcome`)});return}` : ''}${r.nav === null ? `;localStorage.setItem('vs_w_'+s,'1')` : ''}}catch(e){}})()</script>` : '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${esc(r.title)}</title>
${r.description ? `<meta name="description" content="${esc(String(r.description).slice(0, 300))}">` : ''}<meta name="theme-color" content="${esc(color)}">
${r.robots === false || p.preview ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(p.x.canonical ?? '')}"><meta property="og:title" content="${esc(r.title)}"><meta property="og:type" content="website">${p.b.profile?.cover_url ? `<meta property="og:image" content="${esc(p.b.profile.cover_url)}">` : ''}`}
${branded ? `<link rel="manifest" href="${p.base}/manifest.json"><link rel="apple-touch-icon" href="${p.base}/icon-192.png">` : ''}<link rel="icon" href="${p.base}/icon.svg" type="image/svg+xml">
<link rel="preload" href="/static/fonts/jakarta-latin-500.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/static/fonts/jakarta-latin-700.woff2" as="font" type="font/woff2" crossorigin>
<style>${tokensCss}</style><link rel="stylesheet" href="${cssHref}">${r.head ?? ''}${r.nav === 'home' && !p.embed ? jsonLd(p.d, p.x.canonical ?? '') : ''}${headScript}</head>
<body>${splashOn ? splash(p) : ''}${body}<script type="application/json" id="vs-cfg">${cfg}</script><script src="/static/app.js?v=${p.x.jsVersion}" defer></script></body></html>`;
  return html.replace('<body>', `<body>${spriteFor(html)}`);
}
