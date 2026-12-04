import { esc, rs, priceLabel, durationLabel, time12, dateLabel, monthLabel, initials, mapUrl, qs } from '../shared/format.ts';
import { icon, iconForService } from '../shared/icons.ts';
import type { PageData, Screen } from '../types.ts';
import { appBar, avatar, backBtn, cartBlock, creditLine, ctaBar, empty, flatItems, media, rating, stepBar } from '../shared/parts.ts';
import { screens as blush } from '../blush/screens.ts';
import { pages } from '../blush/pages.ts';

const content = (p: PageData) => p.d.site?.doc?.content ?? {};
const tracking = (x: Record<string, string | null | undefined>) => Object.entries(x).filter(([, v]) => v).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('');
const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;
const hourIn = (tz: string) => Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: tz }).format(new Date())) % 24;
const greeting = (tz: string) => { const h = hourIn(tz); return h < 12 ? 'Good morning!' : h < 17 ? 'Good afternoon!' : 'Good evening!'; };
const bannerImage = (p: PageData) => content(p).offer_image ?? (content(p).gallery ?? p.b.profile?.gallery ?? [])[0] ?? content(p).hero_image ?? null;

/** Service photo card with a round add button (adds to the booking; options open the service page). */
function serviceCard(p: PageData, i: any, idx: number, opts: { cartMode?: string } = {}) {
  const href = `${p.base}/service/${i.id}`;
  const needsOptions = !!(i.variants?.length || i.has_addons);
  const base = i.variants?.length ? Math.min(...i.variants.map((v: any) => v.price_paise)) : i.price_type === 'from' ? i.min_price_paise ?? i.price_paise : i.price_paise;
  const add = needsOptions
    ? `<a class="addbtn" href="${href}${opts.cartMode ? `?cart=${esc(opts.cartMode)}` : ''}" data-cart-options data-item="${i.id}" aria-label="Choose options for ${esc(i.name)}">${icon('plus')}</a>`
    : `<button class="addbtn" type="button" data-cart-add data-item="${i.id}" data-price="${base}" data-name="${esc(i.name)}" aria-pressed="false" aria-label="Add ${esc(i.name)} to my booking">${icon('plus', 'off')}${icon('check', 'on')}</button>`;
  return `<div class="svc scard rise" style="--i:${Math.min(idx, 8)}" data-cat="${esc(i.category_id ?? '')}" data-name="${esc(`${i.name} ${i.category ?? ''}`.toLowerCase())}">
    <div class="media">${i.photo_url ? `<img src="${esc(i.photo_url)}" alt="" loading="lazy" decoding="async">` : `<div class="ph">${icon(iconForService(i.name, i.category_icon))}</div>`}</div>
    <a class="nm clamp2" href="${href}${opts.cartMode ? `?cart=${esc(opts.cartMode)}` : ''}">${esc(i.name)}</a>
    <div class="meta">${icon('clock')}${esc(durationLabel(i.duration_min))}<span aria-hidden="true">·</span><span class="clamp1">${esc(i.category ?? '')}</span></div>
    <div class="foot"><span class="price">${priceLabel(i)}</span>${add}</div></div>`;
}

const catChip = (p: PageData, c: any, active: boolean, href: string, attr = '') => `<a class="chip ${active ? 'on' : ''}" href="${href}" ${attr} ${active ? 'aria-current="true"' : ''}><span class="cico">${icon(iconForService(c.name, c.icon))}</span>${esc(c.name)}</a>`;

// ───────── home ─────────
function homeMobile(p: PageData) {
  const items = flatItems(p.d.menu);
  const c = p.customer, up = p.x.upcoming as any | null;
  const popular = (p.d.popular as string[]).map((id) => items.find((i) => i.id === id)).filter(Boolean).slice(0, 4) as any[];
  const offers = (p.d.offers as any[]).slice(0, 3);
  const img = bannerImage(p);
  const cats = (p.d.menu as any[]).filter((m) => m.items.some((i: any) => i.kind === 'service')).slice(0, 8);
  const staff = (p.d.staff as any[]).slice(0, 8);
  const rep = p.d.reputation;
  const today = p.x.todayKey as string, hrs = p.b.profile?.hours?.[today];
  return `<div class="page m-only" data-cartable>
    <div class="otop rise">${c ? avatar(c.name, null, '') : ''}<div class="hi"><small>Hello, ${esc(c ? firstName(c.name) : 'there')}</small><b>${greeting(p.b.timezone)}</b></div>${c ? '' : `<a class="pill soft" href="${p.base}/login">Log in</a>`}<a class="iconbtn bell" href="${p.base}/appointments" aria-label="Appointments${up ? ', you have one coming up' : ''}">${icon('bell')}${up ? '<i class="dot"></i>' : ''}</a></div>
    <form class="osearch rise" style="--i:1" action="${p.base}/services" role="search"><div class="field"><label class="sr" for="home-q">Search services</label>${icon('search')}<input id="home-q" class="input" name="q" type="search" placeholder="Search" autocomplete="off"></div><a class="go" href="${p.base}/services" aria-label="All services and filters">${icon('sliders-horizontal')}</a></form>
    ${cats.length ? `<div class="chips rise" style="--i:2" role="group" aria-label="Categories">${cats.map((m) => catChip(p, m, false, `${p.base}/services?cat=${m.id}`)).join('')}</div>` : ''}
    ${offers.length ? `<div class="sec-head" style="margin-top:14px"><h2>Special offers</h2><a href="${p.base}/offers">See all</a></div><div class="stack gap16">${offers.map((o, n) => offerBanner(p, o, img, n)).join('')}</div>` : ''}
    ${up ? `<div class="sec-head"><h2>Upcoming appointment</h2><a href="${p.base}/appointments">Manage</a></div><div class="card upcoming rise"><div class="when"><div class="datebox"><b>${esc(up.date.slice(8))}</b><span>${esc(dateLabel(up.date).slice(5).replace(/^\d+ /, '').slice(0, 3))}</span></div><div class="grow"><div class="clamp2" style="font-weight:700">${esc(up.services)}</div><div class="muted" style="font-size:13.5px">${up.time ? esc(time12(up.time)) : 'Time to be confirmed'}${up.staff ? ` · ${esc(up.staff)}` : ''}</div></div><span class="badge ${up.is_request ? 'warn' : 'ok'}">${up.is_request ? 'Requested' : 'Confirmed'}</span></div></div>` : ''}
    ${staff.length ? `<div class="sec-head"><h2>Top stylists</h2><a href="${p.base}/services">Book now</a></div><div class="hscroll">${staff.map((m, n) => `<a class="pro rise" style="--i:${n}" href="${p.base}/services" aria-label="Book with ${esc(m.name)}">${avatar(m.name, m.photo_url)}<div class="grow"><div class="nm clamp1">${esc(m.name)}</div><div class="role clamp1">${esc(m.title)}</div><div class="meta">${m.rating ? `<span class="rt">${icon('star')}${m.rating.average.toFixed(1)}</span><span>${m.rating.count} reviews</span>` : '<span>New</span>'}</div></div></a>`).join('')}</div>` : ''}
    ${popular.length ? `<div class="sec-head"><h2>Popular services</h2><a href="${p.base}/services">See all</a></div><div class="sgrid">${popular.map((i, n) => serviceCard(p, i, n)).join('')}</div>` : ''}
    <div class="sec-head"><h2>Visit our salon</h2><a href="${p.base}/about">Details</a></div>
    <a class="card salon rise" href="${p.base}/about">${media(content(p).hero_image ?? p.b.profile?.cover_url, 'salonimg', 'store', p.b.name)}<div class="salonbody"><div class="nm clamp2">${esc(p.b.name)}</div><div class="addr clamp2">${icon('map-pin', 'sm')}${esc(p.b.profile?.address ?? p.b.profile?.city ?? 'Address coming soon')}</div><div class="addr">${rep ? `<span class="rt">${icon('star')}${Number(rep.rating).toFixed(1)}</span> <span>(${rep.review_count})</span> · ` : ''}${icon('clock', 'sm')}${hrs && hrs !== 'closed' ? `${esc(hrs.open ?? '10:00')} - ${esc(hrs.close ?? '21:00')}` : 'See hours'}</div></div></a>
  </div>`;
}
function offerBanner(p: PageData, o: any, img: string | null, idx: number) {
  const label = o.kind === 'percent' ? `${o.value}% Off` : `${rs(o.value)} Off`;
  const when = o.valid_to ? `Valid till ${new Date(o.valid_to).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : 'This week only';
  return `<div class="obanner rise" style="--i:${idx};${img ? `--img:url('${esc(img)}')` : ''}"><span class="code">${esc(o.code)}</span><small class="clamp1" style="max-width:62%">${esc(o.name)}</small><div class="big">${esc(label)}</div><div class="when">${esc(when)}${o.min_bill_paise ? ` · on bills over ${rs(o.min_bill_paise)}` : ''}</div><a class="go" href="${p.base}/services" data-book>Get offer now <span class="circle">${icon('arrow-right', 'sm')}</span></a></div>`;
}
import { websiteDesktop } from '../blush/screens.ts';
const home: Screen = (p) => ({ title: `${p.b.name}${p.b.profile?.city ? ` · ${p.b.profile.city}` : ''}`, nav: 'home', splash: true, description: p.d.site?.doc?.seo?.description ?? content(p).about ?? p.b.profile?.about, body: homeMobile(p) + websiteDesktop(p) });

// ───────── services ─────────
const services: Screen = (p) => {
  const q = String(p.x.q ?? '').trim(), cat = String(p.x.cat ?? ''), cart = String(p.x.cart ?? '');
  const menu = (p.d.menu as any[]).map((c) => ({ ...c, items: c.items.filter((i: any) => i.kind === 'service') })).filter((c) => c.items.length);
  const shown = menu.map((c) => ({ ...c, items: c.items.filter((i: any) => (!cat || c.id === cat) && (!q || `${i.name} ${c.name}`.toLowerCase().includes(q.toLowerCase()))) })).filter((c) => c.items.length);
  let n = 0;
  const total = shown.reduce((a, c) => a + c.items.length, 0);
  return { title: `Services · ${p.b.name}`, nav: 'services', description: `Services and prices at ${p.b.name}`, body: `<div class="page" data-services data-cartable data-cart-seed="${esc(cart)}">
    <div class="otitle m-only">${backBtn(`${p.base}/`)}<h1>Services</h1><span class="sp"></span></div>
    <div class="title-block d-only rise"><h1>Services</h1><p>${menu.reduce((a, c) => a + c.items.length, 0)} treatments at ${esc(p.b.name)}</p></div>
    ${cart ? `<div class="notice rise" style="margin:6px 0 12px">${icon('plus')}<div><b>Add to your booking</b><div class="muted">Pick another service and it joins the same visit.</div></div><a class="pill soft" href="${p.base}/book/stylist${qs({ cart })}">Back</a></div>` : ''}
    <form class="osearch rise" action="${p.base}/services" role="search"><div class="field"><label class="sr" for="svc-q">Search services</label>${icon('search')}<input id="svc-q" class="input" name="q" type="search" value="${esc(q)}" placeholder="Search services" autocomplete="off" data-search>${cat ? `<input type="hidden" name="cat" value="${esc(cat)}">` : ''}</div><button class="go" type="submit" aria-label="Search">${icon('search')}</button></form>
    <div class="chips rise" style="--i:1" role="group" aria-label="Categories"><a class="chip ${cat ? '' : 'on'}" href="${p.base}/services${qs({ q, cart })}" data-cat="" ${cat ? '' : 'aria-current="true"'}><span class="cico">${icon('layout-grid')}</span>All</a>${menu.map((c) => catChip(p, c, cat === c.id, `${p.base}/services${qs({ cat: c.id, q, cart })}`, `data-cat="${esc(c.id ?? '')}"`)).join('')}</div>
    ${shown.map((c) => `<section class="cat-block"><h2 class="cat-title" style="margin:6px 0 12px">${esc(c.name)}</h2><div class="sgrid">${c.items.map((i: any) => serviceCard(p, { ...i, category: c.name, category_icon: c.icon }, n++, { cartMode: cart })).join('')}</div></section>`).join('')}
    <div data-empty ${total ? 'hidden' : ''}>${empty('search', 'No services found', 'Try a different word or clear the filter.', `<a class="btn soft auto" href="${p.base}/services">Show all services</a>`)}</div></div>` };
};

// ───────── experts, date and time on one screen ─────────
const MORE = (t: string) => (t < '12:00' ? 0 : t < '17:00' ? 1 : 2);
const time: Screen = (p) => {
  const x = p.x, s = x.spec, m = x.month as { month: string; today: string; last_bookable: string; days: any[] }, day = x.day as any;
  const reschedule = x.reschedule as string | null;
  const [y, mo] = m.month.split('-').map(Number);
  const firstWd = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7;
  const link = (o: Record<string, string>) => `${p.base}${x.path}${qs({ ...x.keep, ...o })}`;
  const prev = new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7), next = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
  const canPrev = prev >= m.today.slice(0, 7), canNext = next <= m.last_bookable.slice(0, 7);
  const cells = ['<span></span>'.repeat(firstWd)].concat(m.days.map((d) => {
    const n = Number(d.date.slice(8)), open = d.state === 'open', sel = d.date === x.date, today = d.date === m.today;
    const cls = `day${sel ? ' sel' : ''}${today ? ' today' : ''}${open ? '' : ' off'}`;
    const label = `${dateLabel(d.date, true)}${open ? `, ${d.slots} times available` : d.label ? `, ${d.label}` : ', not available'}`;
    return open ? `<a class="${cls}" href="${link({ date: d.date, month: m.month })}" aria-label="${esc(label)}"${sel ? ' aria-current="date"' : ''}>${n}<i class="dot"></i></a>` : `<span class="${cls}" aria-label="${esc(label)}">${n}</span>`;
  })).join('');
  const groups = ['Morning', 'Afternoon', 'Evening'];
  const buckets: any[][] = [[], [], []];
  for (const sl of day?.slots ?? []) buckets[MORE(sl.time)].push(sl);
  const noSlots = day && day.state !== 'open' ? ({ closed: ['calendar-x', `We are closed on ${dateLabel(day.date)}`, 'Please pick another day.'], holiday: ['calendar-x', `Closed for ${day.label ?? 'a holiday'}`, `We are closed on ${dateLabel(day.date)}. Please pick another day.`], full: ['calendar-x', 'No times left on this day', 'Everything is booked. Try another date.'], past: ['calendar-x', 'This day has passed', 'Please pick a later date.'], too_far: ['calendar-x', 'Too far ahead', `You can book up to ${x.horizon} days ahead.`] } as Record<string, string[]>)[day.state] : null;
  const back = reschedule ? `${p.base}/appointments` : `${p.base}/service/${s.item.id}${qs({ cart: x.cartStr })}`;
  const staffId = x.staffId ?? 'any';
  const expertHref = (id: string) => link({ staff: id, date: x.date ?? '', month: m.month });
  const experts = reschedule ? '' : `<div class="sec-head" style="margin:6px 0 8px"><h2>Select experts</h2></div><div class="experts rise" role="group" aria-label="Choose an expert">
    <a class="expert" href="${expertHref('any')}" ${staffId === 'any' ? 'aria-current="true"' : ''}><span class="chk">${icon('check')}</span><span class="avatar">${icon('sparkles')}</span><span class="nm">Anyone</span><span class="sub">Best match</span></a>
    ${(x.staff as any[]).map((e) => `<a class="expert" href="${expertHref(e.id)}" ${staffId === e.id ? 'aria-current="true"' : ''}><span class="chk">${icon('check')}</span>${avatar(e.name, e.photo_url)}<span class="nm clamp1">${esc(e.name)}</span><span class="sub clamp1">${e.rating ? `<span class="rt">${icon('star')}${e.rating.average.toFixed(1)}</span>` : esc(e.title)}</span></a>`).join('')}</div>`;
  return { title: `${reschedule ? 'Reschedule' : 'Select expert and time'} · ${p.b.name}`, nav: reschedule ? 'appointments' : 'services', robots: false, body: `${appBar(reschedule ? 'Reschedule' : 'Booking', back)}<form class="page flow-wide" action="${p.base}/book/summary" method="get" data-time-form ${reschedule ? `data-reschedule="${esc(reschedule)}"` : ''}>
    ${tracking({ cart: x.cartStr, staff: staffId, embed: p.embed ? '1' : '' })}
    ${reschedule ? '' : stepBar(2, 'Pick an expert, day and time')}
    <div class="error" data-error role="alert" hidden style="margin-bottom:14px"></div>
    ${experts}
    <div style="margin:4px 0 14px">${cartBlock(x.cartView, { compact: true })}</div>
    <div class="sec-head" style="margin:6px 0 10px"><h2>Date and time</h2></div>
    <div class="time-grid"><div class="card cal rise"><div class="cal-head">${canPrev ? `<a href="${link({ month: prev, date: '' })}" aria-label="Previous month">${icon('chevron-left')}</a>` : `<span class="nv" aria-hidden="true">${icon('chevron-left')}</span>`}<b>${esc(monthLabel(m.month))}</b>${canNext ? `<a href="${link({ month: next, date: '' })}" aria-label="Next month">${icon('chevron-right')}</a>` : `<span class="nv" aria-hidden="true">${icon('chevron-right')}</span>`}</div>
      <div class="cal-grid" role="group" aria-label="Pick a day">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<span class="wd">${d}</span>`).join('')}${cells}</div><div class="legend"><span><i></i>Times available</span><span>${icon('clock', 'sm')} ${durationLabel(x.duration)}</span></div></div>
    <div class="rise" style="--i:1"><h2 style="font-size:17px;margin:6px 0 0">${x.date ? esc(dateLabel(x.date, true)) : 'Available times'}</h2>
      ${noSlots ? `<div class="notice" style="margin-top:14px">${icon(noSlots[0])}<div><b>${esc(noSlots[1])}</b><div class="muted">${esc(noSlots[2])}</div></div></div>` : !x.date ? `<div class="notice" style="margin-top:14px">${icon('calendar-days')}<div><b>No days available</b><div class="muted">There are no free times this month. Try the next month.</div></div></div>` : buckets.map((b, i) => b.length ? `<div class="slot-group">${icon(['sun', 'sun', 'sparkles'][i], 'sm')} ${groups[i]}</div><div class="slots" role="radiogroup" aria-label="${groups[i]} times">${b.map((sl: any) => `<label class="slot"><input type="radio" name="start" value="${esc(sl.start_at)}" required><span>${esc(time12(sl.time))}</span></label>`).join('')}</div>` : '').join('')}</div></div>
    ${ctaBar(`<button class="btn" type="submit" data-continue>${reschedule ? 'Confirm new time' : 'Next'} ${icon('arrow-right', 'sm')}</button>`)}</form>` };
};

const stylist: Screen = (p) => ({ title: p.b.name, redirect: `${p.base}/book/time${qs({ cart: p.x.cartStr, staff: 'any', embed: p.embed ? '1' : '' })}`, body: '' });

// ───────── confirmed: a booking ticket ─────────
function barcode(seed: string) {
  let h = 2166136261, x = 0, bars = '';
  const rnd = () => { h ^= seed.charCodeAt(x++ % seed.length); h = Math.imul(h, 16777619) >>> 0; return h; };
  for (let i = 0; i < 46; i++) { const w = 1 + (rnd() % 4); bars += `<rect x="${x * 0 + i * 6.4}" y="0" width="${w}" height="64" fill="currentColor"/>`; }
  return `<svg class="barcode" viewBox="0 0 294 64" preserveAspectRatio="none" role="img" aria-label="Booking code">${bars}</svg>`;
}
const confirmed: Screen = (p) => {
  const b = p.x.booking, req = b.is_request, code = String(b.id).replace(/-/g, '').slice(0, 10).toUpperCase();
  const dots = Array.from({ length: 26 }, (_, i) => { const a = (i / 26) * Math.PI * 2, r = 90 + (i * 37) % 80; return `<i style="--x:${Math.round(Math.cos(a) * r)}px;--y:${Math.round(Math.sin(a) * r * 0.8 - 20)}px;--r:${(i * 83) % 360}deg;--d:${(i * 31) % 260}"></i>`; }).join('');
  return { title: `${req ? 'Request received' : 'Booking confirmed'} · ${p.b.name}`, nav: 'appointments', robots: false, body: `<div class="done-page" data-clear-cart><div class="done-hero"><div class="confetti" aria-hidden="true">${dots}</div>
    <div class="check-ring"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
    <h1>${req ? 'Request received' : 'Booking confirmed'}</h1><p>${req ? `${esc(p.b.name)} will confirm your time on WhatsApp shortly.` : `See you soon at ${esc(p.b.name)}.`}</p></div>
    <div class="page flow" style="max-width:520px"><div class="ticket rise"><div class="brand"><span class="tile">${icon('store')}</span><div><b class="clamp2">${esc(p.b.name)}</b><small>${esc(b.services)}</small></div></div>
      <div class="kv"><span>Date</span><span class="v">${b.date ? esc(dateLabel(b.date, true)) : '-'}</span></div><div class="kv"><span>Time</span><span class="v">${b.time ? esc(time12(b.time)) : '-'}</span></div><div class="kv"><span>Stylist</span><span class="v">${esc(b.staff ?? 'Any available stylist')}</span></div>${b.total_paise != null ? `<div class="kv"><span>Estimated total</span><span class="v">${rs(b.total_paise)}</span></div>` : ''}<div class="kv"><span>Payment</span><span class="v">Pay at salon</span></div>
      <div class="cut" aria-hidden="true"></div>${barcode(String(b.id))}<div class="code">${esc(code)}</div></div>
    <p class="notice rise" style="margin:18px 0">${icon('message-circle')}<span>You will get a WhatsApp reminder ${esc(String(p.flags['booking.reminder_hours'] ?? 3))} hours before your appointment.</span></p>
    <div class="stack gap8">${b.start_at ? `<a class="btn" href="/api/v1/public/${p.b.id}/bookings/${b.id}/ics" download="appointment.ics">${icon('calendar-plus', 'sm')} Add to calendar</a>` : ''}<a class="btn soft" href="${p.base}/services${p.embed ? '?embed=1' : ''}">Book another</a><a class="btn ghost" href="${p.base}/appointments${p.embed ? '?embed=1' : ''}">View my bookings</a></div></div></div>` };
};

export const screens: Record<string, Screen> = { ...blush, home, services, time, stylist, confirmed, ...pages };
void initials; void mapUrl; void creditLine; void rating;
