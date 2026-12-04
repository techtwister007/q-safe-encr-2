import { esc, rs, priceLabel, durationLabel, initials, qs } from './format.ts';
import { icon, iconForService } from './icons.ts';
import type { PageData } from '../types.ts';

/** Image with a shimmer while it loads, or a tasteful gradient placeholder with an icon when there is no photo. */
export function media(src: string | null | undefined, cls: string, iconName = 'sparkles', alt = '', srcset?: string | null, sizes?: string) {
  if (!src) return `<div class="media ${cls}"><div class="ph">${icon(iconName)}</div></div>`;
  return `<div class="media ${cls}"><img src="${esc(src)}"${srcset ? ` srcset="${esc(srcset)}" sizes="${esc(sizes ?? '100vw')}"` : ''} alt="${esc(alt)}" loading="lazy" decoding="async"></div>`;
}

export function avatar(name: string, photo: string | null | undefined, cls = '') {
  return `<span class="avatar ${cls}" aria-hidden="true">${esc(initials(name))}${photo ? `<img src="${esc(photo)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}</span>`;
}

export const flatItems = (menu: any[]) => menu.flatMap((c) => c.items.filter((i: any) => i.kind === 'service').map((i: any) => ({ ...i, category: c.name, category_icon: c.icon })));

export function bookHref(base: string, i: any, cart = '') {
  if (cart) return `${base}/service/${i.id}${qs({ cart })}`;
  return i.variants?.length || i.has_addons ? `${base}/service/${i.id}` : `${base}/book/stylist${qs({ cart: i.id })}`;
}

export function rating(avg: number, count?: number) {
  return `<span class="rating">${icon('star')}${avg.toFixed(1)}${count ? ` <span class="muted" style="font-weight:400">(${count})</span>` : ''}</span>`;
}

export function empty(iconName: string, title: string, text: string, cta = '') {
  return `<div class="empty rise"><span class="tile">${icon(iconName, 'lg')}</span><h3>${esc(title)}</h3><p>${esc(text)}</p>${cta}</div>`;
}

export function serviceRow(p: PageData, i: any, idx = 0) {
  const href = `${p.base}/service/${i.id}`;
  const sub = [durationLabel(i.duration_min), i.category].filter(Boolean).join(' · ');
  return `<div class="svc rise" style="--i:${Math.min(idx, 8)}" data-cat="${esc(i.category_id ?? '')}" data-name="${esc(`${i.name} ${i.category ?? ''}`.toLowerCase())}">
    <a class="thumb media" href="${href}" tabindex="-1" aria-hidden="true">${i.photo_url ? `<img src="${esc(i.photo_url)}" alt="" loading="lazy" decoding="async">` : `<div class="ph">${icon(iconForService(i.name, i.category_icon))}</div>`}</a>
    <div class="info"><a class="nm clamp2" href="${href}">${esc(i.name)}</a><span class="sb clamp1">${esc(sub)}</span><span class="price">${priceLabel(i)}</span></div>
    <div class="side"><a class="pill" href="${bookHref(p.base, i, p.x.cart)}" ${p.x.cart ? '' : 'data-book'} aria-label="${p.x.cart ? 'Add' : 'Book'} ${esc(i.name)}">${p.x.cart ? 'Add' : 'Book'}</a></div></div>`;
}

export function offerLabel(o: any) { return o.kind === 'percent' ? `${o.value}% off` : `${rs(o.value)} off`; }

export function offerBanner(p: PageData, o: any, idx = 0) {
  const valid = o.valid_to ? `Valid till ${new Date(o.valid_to).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : 'This week only';
  const detail = o.name.toLowerCase().includes(offerLabel(o).toLowerCase()) && !o.min_bill_paise ? '' : `<div class="sub">${esc(offerLabel(o))}${o.min_bill_paise ? ` on bills over ${rs(o.min_bill_paise)}` : ''}</div>`;
  return `<div class="banner rise" style="--i:${idx}"><img class="art" src="/static/art/banner.svg" alt="" loading="lazy" decoding="async"><div class="eyebrow">${esc(valid)}</div><h3>${esc(o.name)}</h3>${detail}
    <div class="code">${icon('ticket', 'sm')} ${esc(o.code)}</div><div><a class="btn" href="${p.base}/services" data-book>Book now ${icon('arrow-right', 'sm')}</a></div></div>`;
}

const DAY = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_NAMES: Record<string, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
export function hoursTable(profile: any, todayKey: string) {
  const h = profile?.hours;
  if (!h) return '<p class="muted">Opening hours coming soon.</p>';
  return `<div class="hours">${DAY.map((d) => { const v = h[d]; const closed = v === null || v === 'closed';
    return `<div class="kv${d === todayKey ? ' today' : ''}"><span>${DAY_NAMES[d]}${d === todayKey ? ' (today)' : ''}</span><span class="v">${closed ? 'Closed' : `${esc(v?.open ?? '10:00')} – ${esc(v?.close ?? '21:00')}`}</span></div>`; }).join('')}</div>`;
}

/** Stylised map card: no third-party map is loaded; the button opens directions. */
export function mapCard(href: string | null, address: string | null, label = 'Get directions') {
  return `<div class="card pad0 mapcard"><div class="mapart" aria-hidden="true"><svg viewBox="0 0 400 180" preserveAspectRatio="xMidYMid slice"><rect width="400" height="180" fill="var(--primary-soft)"/>
    <g stroke="var(--surface)" stroke-width="10" fill="none" stroke-linecap="round"><path d="M-10 120 L120 90 L230 140 L420 60"/><path d="M60 -10 L90 90 L70 190"/><path d="M250 -10 L230 140 L260 190"/><path d="M-10 40 L180 30 L420 110"/></g>
    <g stroke="var(--surface)" stroke-width="4" fill="none" opacity=".8"><path d="M150 -10 L170 190"/><path d="M-10 170 L420 150"/></g>
    <circle cx="200" cy="82" r="30" fill="var(--primary)" opacity=".16"/></svg><span class="pin">${icon('map-pin', 'lg')}</span></div>
    <div class="stack gap8" style="padding:16px"><div>${address ? esc(address) : '<span class="muted">Address coming soon</span>'}</div>${href ? `<a class="btn soft" href="${esc(href)}" rel="noopener" target="_blank">${icon('navigation', 'sm')} ${label}</a>` : ''}</div></div>`;
}

export function stepBar(n: 1 | 2 | 3, label: string) {
  // two looks in one markup: a segmented bar (Blush) and a dotted stepper with names (Orchid); each template's CSS shows its own
  const names = ['Services', 'Expert and time', 'Confirm'];
  const state = (i: number) => (i === 0 ? 'done' : i === 1 ? (n > 2 ? 'done' : 'now') : n === 3 ? 'now' : 'next');
  return `<div class="steps-label">Step ${n} of 3 · ${esc(label)}</div><div class="steps" aria-hidden="true">${[1, 2, 3].map((i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</div>
  <ol class="ostep" aria-label="Booking steps">${names.map((nm, i) => `<li class="st ${state(i)}"${state(i) === 'now' ? ' aria-current="step"' : ''}><i>${state(i) === 'done' ? icon('check') : ''}</i>${nm}</li>`).join('')}</ol>`;
}

export function backBtn(href: string, label = 'Back') {
  return `<a class="iconbtn" href="${esc(href)}" aria-label="${label}">${icon('chevron-left')}</a>`;
}

export function appBar(title: string, back: string | null) {
  return `<header class="appbar">${back ? backBtn(back) : '<span class="sp"></span>'}<h1 class="clamp1">${esc(title)}</h1><span class="sp"></span></header>`;
}

export function creditLine(p: PageData) {
  return p.flags['site.footer_credit'] ? `<p class="fineprint" style="text-align:center;margin:28px 0 8px">Crafted by <a href="https://vectorscale.in" rel="noopener">VectorScale</a></p>` : '';
}

export function ctaBar(inner: string, cls = '') { return `<div class="cta-bar ${cls}"><div>${inner}</div></div>`; }

/** The services in this booking: one row each (with remove when there are several) and a link to add another. */
export function cartBlock(cv: { rows: any[]; addMore: string | null }, opts: { compact?: boolean } = {}) {
  const rows = cv.rows.map((r) => `<div class="cartrow">${media(r.photo_url, 'thumb sm', iconForService(r.name), '')}<div class="grow"><div class="t clamp2">${esc(r.name)}${r.variant ? ` <span class="muted">· ${esc(r.variant)}</span>` : ''}</div><div class="s">${durationLabel(r.duration_min)}${r.addons.length ? ` · ${esc(r.addons.join(', '))}` : ''}</div></div><span class="price">${rs(r.price_paise)}</span>${r.remove ? `<a class="iconbtn flat sm" href="${esc(r.remove)}" aria-label="Remove ${esc(r.name)}">${icon('x', 'sm')}</a>` : ''}</div>`).join('');
  return `<div class="card cart rise${opts.compact ? ' compact' : ''}">${rows}${cv.addMore ? `<a class="addmore" href="${esc(cv.addMore)}">${icon('plus', 'sm')} Add another service</a>` : ''}</div>`;
}
