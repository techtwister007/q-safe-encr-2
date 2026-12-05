import { esc, rs, priceLabel, durationLabel, time12, dateLabel, monthLabel, monthShort, initials, mapUrl, qs } from '../shared/format.ts';
import { icon, iconForService } from '../shared/icons.ts';
import type { PageData, Rendered, Screen } from '../types.ts';
import { appBar, cartBlock, avatar, backBtn, bookHref, creditLine, ctaBar, empty, flatItems, hoursTable, mapCard, media, offerBanner, offerLabel, rating, serviceRow, stepBar } from '../shared/parts.ts';

const content = (p: PageData) => p.d.site?.doc?.content ?? {};
const welcomeCopy = (p: PageData) => {
  const w = content(p).welcome ?? {};
  const headline = String(w.headline ?? 'Look good, feel beautiful'), hl = String(w.highlight ?? 'beautiful');
  const i = headline.toLowerCase().lastIndexOf(hl.toLowerCase());
  const html = hl && i >= 0 ? `${esc(headline.slice(0, i))}<em>${esc(headline.slice(i, i + hl.length))}</em>${esc(headline.slice(i + hl.length))}` : esc(headline);
  return { html, sub: String(w.subline ?? p.b.profile?.about ?? 'Book your next appointment in a few taps.') };
};
const heroImage = (p: PageData) => content(p).welcome?.image ?? content(p).hero_image ?? p.b.profile?.cover_url ?? null;
const logo = (p: PageData) => p.d.splash?.logo_url ?? p.b.profile?.logo_url ?? null;
const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;
const tracking = (x: Record<string, string | null | undefined>) => Object.entries(x).filter(([, v]) => v).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('');
const sections = (p: PageData) => (p.d.site?.sections ?? []).filter((s: any) => s.enabled) as any[];
const sectionOn = (p: PageData, type: string) => !p.d.site || sections(p).some((s) => s.type === type);
const titleOf = (p: PageData, type: string, dflt: string) => esc(sections(p).find((s) => s.type === type)?.props?.title ?? dflt);
const loginHref = (p: PageData, next = '') => `${p.base}/login${next ? `?next=${encodeURIComponent(next)}` : ''}`;

// ───────── welcome ─────────
const welcome: Screen = (p) => {
  const c = welcomeCopy(p), img = heroImage(p), lg = logo(p);
  return { title: p.b.name, splash: true, nav: null, bare: true, robots: false, body: `<div class="welcome">
    <div class="bg">${img ? `<img src="${esc(img)}" alt="">` : `<svg viewBox="0 0 400 800" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" aria-hidden="true"><defs><radialGradient id="g1" cx="20%" cy="12%" r="70%"><stop offset="0" stop-color="var(--primary)" stop-opacity=".75"/><stop offset="1" stop-color="#1b1517" stop-opacity="0"/></radialGradient><radialGradient id="g2" cx="90%" cy="45%" r="55%"><stop offset="0" stop-color="var(--accent)" stop-opacity=".55"/><stop offset="1" stop-color="#1b1517" stop-opacity="0"/></radialGradient></defs><rect width="400" height="800" fill="#1b1517"/><rect width="400" height="800" fill="url(#g1)"/><rect width="400" height="800" fill="url(#g2)"/><circle cx="300" cy="190" r="120" fill="none" stroke="#fff" stroke-opacity=".08" stroke-width="2"/><circle cx="300" cy="190" r="170" fill="none" stroke="#fff" stroke-opacity=".06" stroke-width="2"/></svg>`}</div>
    <div class="brand"><span class="lg">${lg ? `<img src="${esc(lg)}" alt="">` : esc(initials(p.b.name))}</span><span class="clamp1">${esc(p.b.name)}</span></div>
    <div class="inner"><h1 class="rise">${c.html}</h1><p class="sub rise" style="--i:1">${esc(c.sub)}</p>
      <a class="btn rise" style="--i:2" href="${p.base}/services" data-welcome-go>Book appointment <span class="circle">${icon('arrow-right', 'sm')}</span></a>
      <a class="link rise" style="--i:3" href="${p.base}/?welcomed=1" data-welcome-go>Explore services</a></div></div>` };
};

// ───────── home (mobile app) + website (desktop) ─────────
function homeMobile(p: PageData) {
  const items = flatItems(p.d.menu);
  const popular = (p.d.popular as string[]).map((id) => items.find((i) => i.id === id)).filter(Boolean);
  const up = p.x.upcoming as any | null;
  const c = p.customer;
  const popCards = popular.map((i: any, n: number) => `<div class="pop-card rise" style="--i:${n}"><span class="tile">${icon(iconForService(i.name, i.category_icon), 'lg')}</span><a class="n clamp2" style="color:var(--text)" href="${p.base}/service/${i.id}">${esc(i.name)}</a><div class="f"><span class="price">${priceLabel(i)}</span><a class="pill" href="${bookHref(p.base, i)}" data-book aria-label="Book ${esc(i.name)}">Book</a></div></div>`).join('');
  const offers = (p.d.offers as any[]).slice(0, 3);
  const prod = (p.d.products as any[])[0];
  return `<div class="page m-only">
    <div class="topicons"><a class="iconbtn flat" href="${p.base}/profile" aria-label="Menu and profile">${icon('menu')}</a><span class="grow clamp1 brandname">${esc(p.b.name)}</span><a class="iconbtn flat bell" href="${p.base}/appointments" aria-label="Appointments${up ? ', you have one coming up' : ''}">${icon('bell')}${up ? '<i class="dot"></i>' : ''}</a></div>
    <div class="hello rise">${c ? `<div class="grow"><h1 class="clamp1">Hi, ${esc(firstName(c.name))}</h1><div class="sub">Welcome back!</div></div>` : `<div class="grow"><h1>Hi there</h1><div class="sub">Welcome to ${esc(p.b.name)}</div></div><a class="pill soft" href="${loginHref(p)}">Log in</a>`}</div>
    <form class="search rise" style="--i:1" action="${p.base}/services" role="search"><label class="sr" for="home-q">Search services</label><input id="home-q" class="input" name="q" type="search" placeholder="Search haircut, facial, spa" autocomplete="off"><button class="go" type="submit" aria-label="Search">${icon('search')}</button></form>
    ${up ? `<div class="sec-head"><h2>Upcoming appointment</h2><a href="${p.base}/appointments">Manage</a></div><div class="card upcoming rise"><div class="when"><div class="datebox"><b>${esc(up.date.slice(8))}</b><span>${esc(monthShort(up.date))}</span></div><div class="grow"><div class="clamp2" style="font-weight:600">${esc(up.services)}</div><div class="muted" style="font-size:13.5px">${up.time ? esc(time12(up.time)) : 'Time to be confirmed'}${up.staff ? ` · ${esc(up.staff)}` : ''}</div></div><span class="badge ${up.is_request ? 'warn' : 'ok'}">${up.is_request ? 'Requested' : 'Confirmed'}</span></div></div>` : ''}
    ${popular.length ? `<div class="sec-head"><h2>Popular services</h2><a href="${p.base}/services">See all</a></div><div class="hscroll">${popCards}</div>` : ''}
    ${offers.length ? `<div class="sec-head"><h2>Special offers</h2><a href="${p.base}/offers">See all</a></div><div class="stack gap16">${offers.map((o, n) => offerBanner(p, o, n)).join('')}</div>` : ''}
    ${prod ? `<div class="sec-head"><h2>Memberships and cards</h2></div><a class="teaser rise" href="${p.base}/offers#cards"><span class="tile">${icon('crown', 'lg')}</span><div class="grow"><div style="font-weight:600;color:var(--text)">${esc(prod.name)}</div><div class="muted" style="font-size:13px">From ${rs(prod.price_paise)}. Save on every visit.</div></div>${icon('chevron-right')}</a>` : ''}
    <div class="sec-head"><h2>More from ${esc(p.b.name)}</h2></div>
    <div class="menu rise"><a href="${p.base}/gallery"><span class="tile">${icon('images', 'sm')}</span>Our work${icon('chevron-right', 'chev')}</a><a href="${p.base}/reviews"><span class="tile">${icon('star', 'sm')}</span>Reviews${icon('chevron-right', 'chev')}</a><a href="${p.base}/about"><span class="tile">${icon('map-pin', 'sm')}</span>Hours and location${icon('chevron-right', 'chev')}</a></div>
  </div>`;
}

function websiteSection(p: PageData, s: any): string {
  const items = flatItems(p.d.menu);
  const t = esc(s.props?.title ?? '');
  switch (s.type) {
    case 'services': {
      const cats = p.d.menu.filter((c: any) => c.items.some((i: any) => i.kind === 'service'));
      const top = (p.d.popular as string[]).map((id) => items.find((i) => i.id === id)).filter(Boolean).slice(0, 8);
      const list = top.length >= 4 ? top : items.slice(0, 8);
      return `<section class="dsec" id="services"><h2>${t}</h2><p class="lead">Browse by category, see prices up front and book in under a minute.</p>
        <div class="tabsrow">${cats.slice(0, 8).map((c: any) => `<a class="chip" href="${p.base}/services?cat=${c.id}">${esc(c.name)}</a>`).join('')}</div>
        <div class="dgrid">${list.map((i: any) => `<div class="dsvc"><a class="media" href="${p.base}/service/${i.id}" tabindex="-1" aria-hidden="true">${i.photo_url ? `<img src="${esc(i.photo_url)}" alt="" loading="lazy">` : `<div class="ph">${icon(iconForService(i.name, i.category_icon))}</div>`}</a>
          <div><a class="nm clamp2" href="${p.base}/service/${i.id}">${esc(i.name)}</a><div class="muted" style="font-size:13px">${esc(durationLabel(i.duration_min))} · ${esc(i.category)}</div></div>
          <div class="f"><span class="price">${priceLabel(i)}</span><a class="pill" href="${bookHref(p.base, i)}" data-book aria-label="Book ${esc(i.name)}">Book</a></div></div>`).join('')}</div>
        <p style="margin-top:28px"><a class="btn soft auto" href="${p.base}/services">View all ${items.length} services ${icon('arrow-right', 'sm')}</a></p></section>`;
    }
    case 'team': return (p.d.staff as any[]).length ? `<section class="dsec" id="team"><h2>${t}</h2><p class="lead">Experienced stylists who know your hair, skin and style.</p><div class="dteam">${(p.d.staff as any[]).slice(0, 8).map((x) => `<div class="dstaff">${avatar(x.name, x.photo_url)}<b>${esc(x.name)}</b><span class="muted" style="font-size:13px">${esc(x.title)}</span>${x.rating ? rating(x.rating.average, x.rating.count) : ''}${x.specialities?.length ? `<div class="tags" style="justify-content:center">${x.specialities.slice(0, 3).map((t: string) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}</div>`).join('')}</div></section>` : '';
    case 'offers': return (p.d.offers as any[]).length ? `<section class="dsec" id="offers"><h2>${t}</h2><div class="doffers" style="margin-top:20px">${(p.d.offers as any[]).slice(0, 4).map((o, n) => offerBanner(p, o, n)).join('')}</div></section>` : '';
    case 'memberships': return (p.d.products as any[]).length ? `<section class="dsec" id="cards"><h2>${t}</h2><div class="dgrid" style="margin-top:20px">${(p.d.products as any[]).map((x) => productCard(x)).join('')}</div></section>` : '';
    case 'gallery': { const g = galleryList(p); return g.length ? `<section class="dsec" id="gallery"><h2>${t}</h2><div class="gal" style="margin-top:20px">${g.slice(0, 8).map((u) => media(u, '', 'image', 'Salon work')).join('')}</div></section>` : ''; }
    case 'reviews': return reviewsBlock(p, t);
    case 'map_hours': return `<section class="dsec" id="visit"><h2>${t}</h2><div class="dvisit" style="margin-top:20px"><div>${mapCard(mapUrl(p.b), p.b.profile?.address ?? null)}</div><div class="card">${hoursTable(p.b.profile, p.x.todayKey)}</div></div></section>`;
    case 'faq': { const f = content(p).faq ?? p.b.profile?.faq ?? []; return f.length ? `<section class="dsec" id="faq"><h2>${t}</h2><div style="margin-top:20px;max-width:760px">${f.map((x: any) => faqItem(x)).join('')}</div></section>` : ''; }
    default: return '';
  }
}

export function websiteDesktop(p: PageData) {
  const c = welcomeCopy(p), img = heroImage(p), rep = p.d.reputation;
  const items = flatItems(p.d.menu);
  const hero = `<section class="dhero"><div><h1 class="rise">${c.html}</h1><p class="sub rise" style="--i:1">${esc(c.sub)}</p>
    <div class="ctas rise" style="--i:2"><a class="btn" href="${p.base}/services" data-book>Book appointment <span class="circle">${icon('arrow-right', 'sm')}</span></a><a class="btn ghost auto" href="#services">Explore services</a></div>
    <div class="stats rise" style="--i:3"><div><b>${items.length}</b><span>Services</span></div><div><b>${(p.d.staff as any[]).length || '-'}</b><span>Stylists</span></div>${rep ? `<div><b>${rep.review_count}</b><span>Google reviews</span></div>` : ''}</div></div>
    <div class="visual rise" style="--i:1">${media(img, 'fill', 'sparkles', p.b.name)}${rep ? `<div class="float">${icon('star', 'lg')}<div><b>${Number(rep.rating).toFixed(1)}</b><small>${rep.review_count} reviews</small></div></div>` : ''}</div></section>`;
  return `<div class="page d-only">${hero}${sections(p).filter((s) => s.type !== 'hero').map((s) => websiteSection(p, s)).join('')}</div>`;
}

const home: Screen = (p) => ({ title: `${p.b.name}${p.b.profile?.city ? ` · ${p.b.profile.city}` : ''}`, nav: 'home', splash: true, description: p.d.site?.doc?.seo?.description ?? content(p).about ?? p.b.profile?.about, body: homeMobile(p) + websiteDesktop(p) });

// ───────── login ─────────
const login: Screen = (p) => ({ title: `Log in · ${p.b.name}`, nav: null, robots: false, body: `<div class="page" style="max-width:480px"><div class="login-top rise">
  <div class="logo">${logo(p) ? `<img src="${esc(logo(p))}" alt="">` : icon('user-round', 'lg')}</div><h1 data-title>Welcome back</h1><p>Log in to your account with your WhatsApp number</p></div>
  <div class="seg rise" role="tablist" style="--i:1;margin-bottom:22px"><button type="button" role="tab" class="on" aria-selected="true" data-mode="login">Log in</button><button type="button" role="tab" aria-selected="false" data-mode="signup">Sign up</button></div>
  <form data-login novalidate class="rise" style="--i:2" autocomplete="on">
    <div class="error" data-error role="alert" hidden></div>
    <div data-step="phone" class="step"><div data-signup-fields hidden class="field"><label for="su-name">Your name</label><div class="iconfield">${icon('user-round')}<input id="su-name" class="input" name="name" autocomplete="name" maxlength="80" placeholder="Full name"></div></div>
      <div class="field"><label for="ph">Mobile number</label><div class="iconfield">${icon('smartphone')}<span class="cc">+91</span><input id="ph" class="input" name="phone" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="98765 43210" maxlength="16"></div><span class="hint">We will send a 6-digit code on WhatsApp.</span></div>
      <button type="button" class="btn" data-send>Send code ${icon('arrow-right', 'sm')}</button></div>
    <div data-step="code" class="step" hidden><div class="field"><label for="cd">Enter the 6-digit code</label><input id="cd" class="input otp" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······"><span class="hint">Sent on WhatsApp to <b data-sent-to></b></span><div class="devhint" data-dev hidden></div></div>
      <button type="button" class="btn" data-verify>Verify and continue</button>
      <div class="row between" style="margin-top:8px"><button type="button" class="btn ghost sm" data-back>${icon('chevron-left', 'sm')} Change number</button><button type="button" class="btn ghost sm" data-resend>Send again</button></div></div>
    <div data-step="profile" class="step" hidden><p class="hint" style="margin-bottom:14px">Nice to meet you. Tell us a little about yourself to finish.</p>
      <div class="field"><label for="nm">Your name</label><input id="nm" class="input" name="name" autocomplete="name" maxlength="80" placeholder="Full name"></div>
      <div class="field"><label for="bd">Birthday (optional)</label><input id="bd" class="input" name="birthday" type="date" autocomplete="bday"><span class="hint">For a birthday treat from the salon.</span></div>
      <label class="check" style="margin-bottom:18px"><input type="checkbox" name="consent"><span>Also send me offers and news from ${esc(p.b.name)} on WhatsApp. Appointment confirmations and reminders are always sent. You can change this anytime in Profile.</span></label>
      <button type="button" class="btn" data-finish>Create account</button></div>
  </form>
  <p class="fineprint rise" style="--i:3;margin:22px 0 6px;text-align:center">By continuing you agree to receive WhatsApp messages about your bookings from ${esc(p.b.name)}.</p>
  <a class="btn ghost rise" style="--i:4;margin-top:14px" href="${p.base}/services">Continue without login</a></div>` });

// ───────── services ─────────
const services: Screen = (p) => {
  const q = String(p.x.q ?? '').trim(), cat = String(p.x.cat ?? '');
  const menu = (p.d.menu as any[]).map((c) => ({ ...c, items: c.items.filter((i: any) => i.kind === 'service') })).filter((c) => c.items.length);
  const shown = menu.map((c) => ({ ...c, items: c.items.filter((i: any) => (!cat || c.id === cat) && (!q || `${i.name} ${c.name}`.toLowerCase().includes(q.toLowerCase()))) })).filter((c) => c.items.length);
  let n = 0;
  const total = shown.reduce((a, c) => a + c.items.length, 0);
  return { title: `Services · ${p.b.name}`, nav: 'services', description: `Services and prices at ${p.b.name}`, body: `<div class="svc-wrap" data-services>
    <div class="svc-head"><div class="svc-head-in"><div class="row m-only" style="margin-bottom:6px"><a class="iconbtn flat onpink" href="${p.base}/" aria-label="Back">${icon('chevron-left')}</a></div>
      <h1 class="rise">Our services</h1><p class="rise" style="--i:1">Find the perfect service for you</p>
      <form class="search onpink rise" style="--i:2" action="${p.base}/services" role="search"><label class="sr" for="svc-q">Search services</label><input id="svc-q" class="input" name="q" type="search" value="${esc(q)}" placeholder="Search services" autocomplete="off" data-search>${cat ? `<input type="hidden" name="cat" value="${esc(cat)}">` : ''}<button class="go light" type="submit" aria-label="Search">${icon('sliders-horizontal')}</button></form></div></div>
    <div class="svc-sheet"><div class="page">${p.x.cart ? `<div class="notice rise" style="margin-bottom:14px">${icon('plus')}<div><b>Add to your booking</b><div class="muted">Pick another service and it joins the same visit.</div></div><a class="pill soft" href="${p.base}/book/stylist${qs({ cart: p.x.cart })}">Back</a></div>` : ''}<div class="chips rise" style="--i:2" role="group" aria-label="Categories"><a class="chip ${cat ? '' : 'on'}" href="${p.base}/services${qs({ q })}" data-cat="" ${cat ? '' : 'aria-current="true"'}>All</a>${menu.map((c) => `<a class="chip ${cat === c.id ? 'on' : ''}" href="${p.base}/services${qs({ cat: c.id, q })}" data-cat="${esc(c.id ?? '')}" ${cat === c.id ? 'aria-current="true"' : ''}>${icon(iconForService(c.name, c.icon), 'sm')}${esc(c.name)}</a>`).join('')}</div>
    ${shown.map((c) => `<section class="cat-block"><h2 class="cat-title">${esc(c.name)}</h2><div class="svc-list">${c.items.map((i: any) => serviceRow(p, { ...i, category: c.name, category_icon: c.icon }, n++)).join('')}</div></section>`).join('')}
    <div data-empty ${total ? 'hidden' : ''}>${empty('search', 'No services found', 'Try a different word or clear the filter.', `<a class="btn soft auto" href="${p.base}/services">Show all services</a>`)}</div></div></div></div>` };
};

// ───────── service detail ─────────
const service: Screen = (p) => {
  const s = p.x.service, member = s.member_prices as Record<string, number>;
  const hasVar = s.variants.length > 0, first = s.variants[0];
  const base = hasVar ? first.price_paise : (s.price_type === 'from' ? (s.min_price_paise ?? s.price_paise) : s.price_paise);
  const cart = String(p.x.cart ?? '');
  const bookUrl = `${p.base}/book/stylist${qs({ cart: [cart, s.id].filter(Boolean).join(',') })}`;
  const levels = new Set((s.staff as any[]).map((x) => x.title));
  return { title: `${s.name} · ${p.b.name}`, nav: 'services', description: s.description ?? `${s.name} at ${p.b.name}`, body: `<div class="app sticky-cta-wrap"><div class="page detail-wrap" data-detail data-base="${base}" data-duration="${s.duration_min}" data-from="${!hasVar && s.price_type === 'from' ? 1 : 0}" data-book="${p.base}/book/stylist" data-cart="${esc(cart)}" data-item="${s.id}" ${!hasVar && member.base ? `data-member="${member.base}"` : ''}>
    <div class="hero-img rise"><div class="back">${backBtn(`${p.base}/services`)}</div>${s.photo_url ? media(s.photo_url, '', 'sparkles', s.name).replace('class="media ', 'class="media fill ') : `<div class="media fill"><div class="ph">${icon(iconForService(s.name, s.category_icon), 'lg')}</div></div>`}</div>
    <div class="detail-body"><div class="grab-bar m-only" aria-hidden="true"></div><div class="detail-head rise" style="--i:1"><h1>${esc(s.name)}</h1><div style="text-align:right"><div class="price" data-total>${priceLabel({ ...s, variants: s.variants })}</div><s class="muted" data-orig hidden style="font-size:13px"></s></div></div>
    <div class="facts rise" style="--i:2"><div class="fact">${icon('clock')}<span>Duration<b data-dur>${esc(durationLabel(s.duration_min))}</b></span></div><div class="fact">${icon('users')}<span>Stylists<b>${s.staff.length ? `${s.staff.length} available` : 'Any'}</b></span></div><div class="fact">${icon('award')}<span>Level<b class="clamp1">${levels.size ? esc([...levels][0] as string) : 'Expert'}</b></span></div></div>
    ${p.customer && Object.keys(member).length ? `<div class="member-note rise" style="margin-top:12px">${icon('crown', 'sm')} Your member price is applied.</div>` : ''}
    ${hasVar ? `<div class="sec-head" style="margin-top:22px"><h2>Choose an option</h2></div><div class="opt-list" role="radiogroup">${s.variants.map((v: any, n: number) => `<label class="opt"><input type="radio" name="variant" value="${v.id}" data-price="${v.price_paise}" data-duration="${v.duration_min}" ${member[v.id] ? `data-member="${member[v.id]}"` : ''} ${n === 0 ? 'checked' : ''}><span>${esc(v.name)}</span><span class="pr">${rs(v.price_paise)}</span></label>`).join('')}</div>` : ''}
    ${s.addons.length ? `<div class="sec-head" style="margin-top:22px"><h2>Add-ons</h2></div><div class="opt-list">${s.addons.map((a: any) => `<label class="opt"><input type="checkbox" name="addon" value="${a.id}" data-price="${a.price_paise}" data-duration="${a.duration_min}"><span>${esc(a.name)} <small>+${durationLabel(a.duration_min)}</small></span><span class="pr">+${rs(a.price_paise)}</span></label>`).join('')}</div>` : ''}
    ${s.description ? `<div class="sec-head"><h2>About this service</h2></div><p class="muted" style="font-size:14.5px;line-height:1.7;overflow-wrap:anywhere">${esc(s.description)}</p>` : ''}
    ${!hasVar && s.price_type === 'from' ? `<p class="hint" style="margin-top:12px">The final price depends on your hair and is confirmed at the salon.</p>` : ''}
    ${ctaBar(`<div class="sum"><span>Total</span><b data-total>${priceLabel({ ...s, variants: s.variants })}</b></div><a class="btn" href="${bookUrl}" data-book-link ${cart ? '' : 'data-book'}>${cart ? 'Add to booking' : 'Book now'} ${icon('arrow-right', 'sm')}</a>`)}</div></div></div>` };
};

// ───────── select stylist ─────────
const stylist: Screen = (p) => {
  const x = p.x, s = x.spec;
  const back = `${p.base}/service/${s.item.id}`;
  return { title: `Choose a stylist · ${p.b.name}`, nav: 'services', robots: false, body: `${appBar('Select stylist', back)}<form class="page flow" action="${p.base}/book/time" method="get">
    ${tracking({ cart: x.cartStr, embed: p.embed ? '1' : '' })}
    ${stepBar(1, 'Choose your preferred staff')}
    ${cartBlock(x.cartView)}
    <div class="list" role="radiogroup" aria-label="Stylist">
      <label class="pick rise"><input type="radio" name="staff" value="any" checked><span class="tile">${icon('sparkles', 'lg')}</span><div class="grow"><div class="nm">Any available stylist</div><div class="tt">We will pick the best match for your time</div></div><span class="radio"></span></label>
      ${(x.staff as any[]).map((m, n) => `<label class="pick rise" style="--i:${n + 1}"><input type="radio" name="staff" value="${m.id}">${avatar(m.name, m.photo_url, 'lg')}<div class="grow"><div class="nm clamp1">${esc(m.name)}</div><div class="tt clamp1">${esc(m.title)}</div><div style="margin-top:4px">${m.rating ? rating(m.rating.average, m.rating.count) : '<span class="badge off">New</span>'}</div>${m.specialities?.length ? `<div class="tags">${m.specialities.slice(0, 3).map((t: string) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}</div><span class="radio"></span></label>`).join('')}
    </div>
    ${ctaBar(`<button class="btn" type="submit">Continue ${icon('arrow-right', 'sm')}</button>`)}</form>` };
};

// ───────── date and time ─────────
const MORE = (t: string) => t < '12:00' ? 0 : t < '17:00' ? 1 : 2;
const time: Screen = (p) => {
  const x = p.x, s = x.spec, m = x.month as { month: string; today: string; last_bookable: string; days: any[] }, day = x.day as any;
  const reschedule = x.reschedule as string | null;
  const [y, mo] = m.month.split('-').map(Number);
  const firstWd = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7; // Monday first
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
  const back = reschedule ? `${p.base}/appointments` : `${p.base}/book/stylist${qs({ cart: x.cartStr, embed: p.embed ? '1' : '' })}`;
  return { title: `${reschedule ? 'Reschedule' : 'Choose a time'} · ${p.b.name}`, nav: reschedule ? 'appointments' : 'services', robots: false, body: `${appBar(reschedule ? 'Reschedule' : 'Date and time', back)}<form class="page flow-wide" action="${p.base}/book/summary" method="get" data-time-form ${reschedule ? `data-reschedule="${esc(reschedule)}"` : ''}>
    ${tracking({ cart: x.cartStr, staff: x.staffId ?? 'any', embed: p.embed ? '1' : '' })}
    ${reschedule ? '' : stepBar(2, 'Pick a day and time')}
    <div class="error" data-error role="alert" hidden style="margin-bottom:14px"></div>
    <div style="margin-bottom:14px">${cartBlock(x.cartView, { compact: true })}</div>
    <div class="time-grid"><div class="card cal rise"><div class="cal-head">${canPrev ? `<a href="${link({ month: prev, date: '' })}" aria-label="Previous month">${icon('chevron-left')}</a>` : `<span class="nv" aria-hidden="true">${icon('chevron-left')}</span>`}<b>${esc(monthLabel(m.month))}</b>${canNext ? `<a href="${link({ month: next, date: '' })}" aria-label="Next month">${icon('chevron-right')}</a>` : `<span class="nv" aria-hidden="true">${icon('chevron-right')}</span>`}</div>
      <div class="cal-grid" role="group" aria-label="Pick a day">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<span class="wd">${d}</span>`).join('')}${cells}</div><div class="legend"><span><i></i>Times available</span><span>${icon('clock', 'sm')} ${durationLabel(x.duration)}</span></div></div>
    <div class="rise" style="--i:1"><h2 style="font-size:17px;margin:6px 0 0">${x.date ? esc(dateLabel(x.date, true)) : 'Available times'}</h2>
      ${noSlots ? `<div class="notice" style="margin-top:14px">${icon(noSlots[0])}<div><b>${esc(noSlots[1])}</b><div class="muted">${esc(noSlots[2])}</div></div></div>` : !x.date ? `<div class="notice" style="margin-top:14px">${icon('calendar-days')}<div><b>No days available</b><div class="muted">There are no free times this month. Try the next month.</div></div></div>` : buckets.map((b, i) => b.length ? `<div class="slot-group">${icon(['sun', 'sun', 'sparkles'][i], 'sm')} ${groups[i]}</div><div class="slots" role="radiogroup" aria-label="${groups[i]} times">${b.map((sl: any) => `<label class="slot"><input type="radio" name="start" value="${esc(sl.start_at)}" required><span>${esc(time12(sl.time))}</span></label>`).join('')}</div>` : '').join('')}</div></div>
    ${ctaBar(`<button class="btn" type="submit" data-continue>${reschedule ? 'Confirm new time' : 'Continue'} ${icon('arrow-right', 'sm')}</button>`)}</form>` };
};

// ───────── booking summary ─────────
const summary: Screen = (p) => {
  const x = p.x, s = x.spec, q = x.quote, sel = x.slot as { date: string; time: string; end: string };
  const map = mapUrl(p.b);
  const payload = JSON.stringify({ items: s.lines.map((l: any) => ({ item_id: l.item.id, variant_id: l.variant?.id ?? null, addon_ids: l.addons.map((a: any) => a.id) })), staff_id: x.staffId && x.staffId !== 'any' ? x.staffId : null, start_at: x.start, offer_code: x.code || null });
  const change = `${p.base}/book/time${qs({ cart: x.cartStr, staff: x.staffId ?? 'any', date: sel.date, embed: p.embed ? '1' : '' })}`;
  return { title: `Booking summary · ${p.b.name}`, nav: 'services', robots: false, body: `${appBar('Booking summary', change)}<div class="page flow-wide">${stepBar(3, 'Review and confirm')}
    <div class="error" data-error role="alert" hidden style="margin-bottom:14px"></div>
    <div class="sum-grid"><div class="stack gap16">
      <div class="card rise">${x.cartView.rows.map((r: any) => `<div class="row" style="margin-bottom:10px">${media(r.photo_url, 'thumb', iconForService(r.name), '')}<div class="grow"><div class="t clamp2" style="font-weight:600">${esc(r.name)}${r.variant ? ` · ${esc(r.variant)}` : ''}</div><div class="muted" style="font-size:13px">${durationLabel(r.duration_min)}${r.addons.length ? ` · ${esc(r.addons.join(', '))}` : ''}</div></div><span class="price">${rs(r.price_paise)}</span></div>`).join('')}
        <hr class="divider"><div class="row"><span class="tile sq">${icon('user-round')}</span><div class="grow"><div class="muted" style="font-size:12.5px">Stylist</div><div style="font-weight:500">${x.staffName ? esc(x.staffName) : 'Any available stylist'}</div></div></div>
        <hr class="divider"><div class="row"><span class="tile sq">${icon('calendar-check')}</span><div class="grow"><div class="muted" style="font-size:12.5px">Date and time</div><div style="font-weight:500">${esc(dateLabel(sel.date, true))}</div><div class="muted" style="font-size:13.5px">${esc(time12(sel.time))} to ${esc(time12(sel.end))}</div></div><a class="pill soft" href="${change}">Change</a></div>
        <hr class="divider"><div class="row"><span class="tile sq">${icon('map-pin')}</span><div class="grow"><div class="muted" style="font-size:12.5px">Location</div><div style="font-weight:500;overflow-wrap:anywhere">${esc(p.b.name)}</div><div class="muted" style="font-size:13.5px;overflow-wrap:anywhere">${esc(p.b.profile?.address ?? '')}</div></div>${map ? `<a class="pill soft" href="${esc(map)}" target="_blank" rel="noopener">Map</a>` : ''}</div></div>
      <form class="card rise" style="--i:1" action="${p.base}/book/summary" method="get">${tracking({ cart: x.cartStr, staff: x.staffId ?? 'any', start: x.start, embed: p.embed ? '1' : '' })}<label class="label" for="code">Offer code</label><div class="row gap8" style="margin-top:6px"><input id="code" class="input" name="code" value="${esc(x.code ?? '')}" placeholder="Enter code" autocapitalize="characters" autocomplete="off" style="text-transform:uppercase"><button class="btn soft sm" type="submit" style="flex:none">Apply</button></div>${x.codeError ? `<p class="hint" style="margin-top:8px;color:var(--text)">${esc(x.codeError)}</p>` : q.offer_applied ? `<p class="hint" style="margin-top:8px">${icon('circle-check', 'sm')} Code applied.</p>` : ''}</form></div>
    <div class="stack gap16"><div class="card rise" style="--i:2"><h2 style="font-size:17px;margin-bottom:8px">Price details</h2>
      <div class="kv"><span>Subtotal</span><span class="v">${rs(q.subtotal_paise)}</span></div>
      ${q.member_discount_paise ? `<div class="kv"><span>Member discount</span><span class="v neg">-${rs(q.member_discount_paise)}</span></div>` : ''}
      ${q.offer_discount_paise ? `<div class="kv"><span>Offer ${esc(x.code ?? '')}</span><span class="v neg">-${rs(q.offer_discount_paise)}</span></div>` : ''}
      ${q.gst_enabled ? `<div class="kv"><span>GST${q.gst_included ? ' (included)' : ''}</span><span class="v">${rs(q.gst_paise)}</span></div>` : ''}
      <div class="kv total"><span>Total</span><span>${rs(q.total_paise)}</span></div></div>
      <div class="card rise" style="--i:3"><h2 style="font-size:17px;margin-bottom:12px">Payment method</h2><div class="list" role="radiogroup">
        <label class="pick"><input type="radio" name="payment" value="pay_at_salon" checked><span class="tile">${icon('wallet')}</span><div class="grow"><div class="nm">Pay at salon</div><div class="tt">Cash, UPI or card after your visit</div></div><span class="radio"></span></label>
        ${x.payOnline ? `<label class="pick"><input type="radio" name="payment" value="online"><span class="tile">${icon('credit-card')}</span><div class="grow"><div class="nm">Pay online</div><div class="tt">Card or UPI now</div></div><span class="radio"></span></label>` : ''}</div>
        <p class="hint" style="margin-top:12px">Nothing to pay now. You will get a WhatsApp confirmation and a reminder.</p></div></div></div>
    ${ctaBar(`<div class="sum"><span>Total</span><b>${rs(q.total_paise)}</b></div><button class="btn" type="button" data-confirm-booking data-payload='${esc(payload)}' data-change="${change}">${p.flags['booking.online_auto_confirm'] === false ? 'Send booking request' : 'Confirm booking'}</button>`)}</div>` };
};

// ───────── confirmed ─────────
const confirmed: Screen = (p) => {
  const b = p.x.booking, req = b.is_request;
  const dots = Array.from({ length: 26 }, (_, i) => { const a = (i / 26) * Math.PI * 2, r = 90 + (i * 37) % 80; return `<i style="--x:${Math.round(Math.cos(a) * r)}px;--y:${Math.round(Math.sin(a) * r * 0.8 - 20)}px;--r:${(i * 83) % 360}deg;--d:${(i * 31) % 260}"></i>`; }).join('');
  return { title: `${req ? 'Request received' : 'Booking confirmed'} · ${p.b.name}`, nav: 'appointments', robots: false, body: `<div class="done-page"><div class="done-hero"><div class="confetti" aria-hidden="true">${dots}</div>
    <div class="check-ring"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
    <h1>${req ? 'Request received' : 'Booking confirmed'}</h1><p>${req ? `${esc(p.b.name)} will confirm your time on WhatsApp shortly.` : `See you soon at ${esc(p.b.name)}.`}</p></div>
    <div class="page flow" style="max-width:520px"><div class="card rise" style="margin:-34px 0 18px;position:relative"><div class="kv"><span>Service</span><span class="v">${esc(b.services)}</span></div><div class="kv"><span>Stylist</span><span class="v">${esc(b.staff ?? 'Any available stylist')}</span></div><div class="kv"><span>Date</span><span class="v">${b.date ? esc(dateLabel(b.date, true)) : '-'}</span></div><div class="kv"><span>Time</span><span class="v">${b.time ? esc(time12(b.time)) : '-'}</span></div>${b.total_paise != null ? `<div class="kv"><span>Estimated total</span><span class="v">${rs(b.total_paise)}</span></div>` : ''}<div class="kv"><span>Payment</span><span class="v">Pay at salon</span></div></div>
    <p class="notice rise" style="margin-bottom:20px">${icon('message-circle')}<span>You will get a WhatsApp reminder ${esc(String(p.flags['booking.reminder_hours'] ?? 3))} hours before your appointment.</span></p>
    <div class="stack gap8">${b.start_at ? `<a class="btn" href="/api/v1/public/${p.b.id}/bookings/${b.id}/ics" download="appointment.ics">${icon('calendar-plus', 'sm')} Add to calendar</a>` : ''}<a class="btn soft" href="${p.base}/services${p.embed ? '?embed=1' : ''}">Book another</a><a class="btn ghost" href="${p.base}/appointments${p.embed ? '?embed=1' : ''}">View my appointments</a></div></div></div>` };
};

// ───────── appointments ─────────
function apptCard(p: PageData, a: any, past: boolean, n: number) {
  const status = a.status === 'cancelled' ? ['off', 'Cancelled'] : a.status === 'no_show' ? ['off', 'Missed'] : a.status === 'completed' ? ['ok', 'Completed'] : a.is_request ? ['warn', 'Requested'] : ['ok', 'Confirmed'];
  const again = a.cart?.length ? `${p.base}/book/stylist${qs({ cart: a.cart.map((l: any) => [l.item_id, l.variant_id ?? '', (l.addon_ids ?? []).join('+')].join(':').replace(/:+$/, '')).join(',') })}` : `${p.base}/services`;
  return `<div class="card appt rise" style="--i:${Math.min(n, 6)}"><div class="top">${a.date ? `<div class="datebox"><b>${esc(a.date.slice(8))}</b><span>${esc(monthShort(a.date))}</span></div>` : `<span class="tile sq">${icon('calendar-days')}</span>`}<div class="grow"><div class="clamp2" style="font-weight:600">${esc(a.services)}</div><div class="muted" style="font-size:13.5px">${a.time ? esc(time12(a.time)) : 'Time to be confirmed'}${a.staff ? ` · ${esc(a.staff)}` : ''}</div></div><span class="badge ${status[0]}">${status[1]}</span></div>
    ${!past && (a.can_reschedule || a.can_cancel) ? `<div class="acts">${a.can_reschedule ? `<a class="btn soft sm" href="${p.base}/appointments/${a.id}/reschedule">${icon('calendar-days', 'sm')} Reschedule</a>` : ''}${a.can_cancel ? `<button class="btn ghost sm" type="button" data-cancel="${a.id}" data-name="${esc(a.services)}">Cancel</button>` : ''}</div>` : ''}
    ${!past && !a.can_cancel && a.status !== 'cancelled' ? `<p class="hint">Changes are possible up to ${a.policy_hours} hours before. Please call the salon.</p>` : ''}
    ${past ? `<div class="acts"><a class="btn soft sm" href="${again}" data-book>${icon('repeat', 'sm')} Book again</a></div>` : ''}</div>`;
}
const appointments: Screen = (p) => {
  const tab = p.x.tab === 'past' ? 'past' : 'upcoming', l = p.x.list as { upcoming: any[]; past: any[] } | null;
  const body = !p.customer ? empty('lock', 'Log in to see your appointments', 'Use your WhatsApp number to view and manage bookings.', `<a class="btn auto" href="${loginHref(p, `${p.base}/appointments`)}">Log in</a>`)
    : `<div class="seg rise" role="tablist" style="margin:6px 0 18px"><a role="tab" class="${tab === 'upcoming' ? 'on' : ''}" aria-selected="${tab === 'upcoming'}" href="${p.base}/appointments">Upcoming (${l!.upcoming.length})</a><a role="tab" class="${tab === 'past' ? 'on' : ''}" aria-selected="${tab === 'past'}" href="${p.base}/appointments?tab=past">Past</a></div>
      <div class="list">${(tab === 'upcoming' ? l!.upcoming : l!.past).map((a, n) => apptCard(p, a, tab === 'past', n)).join('') || empty(tab === 'upcoming' ? 'calendar-plus' : 'history', tab === 'upcoming' ? 'No upcoming appointments' : 'No past visits yet', tab === 'upcoming' ? 'Book your next treatment in a few taps.' : 'Your visits will show up here.', tab === 'upcoming' ? `<a class="btn auto" href="${p.base}/services" data-book>Book appointment</a>` : '')}</div>`;
  return { title: `Appointments · ${p.b.name}`, nav: 'appointments', robots: false, body: `<div class="page flow"><div class="title-block rise"><h1>Appointments</h1></div>${body}
    <div class="backdrop" id="cancel-sheet-bd" hidden></div><div class="sheet" id="cancel-sheet" role="dialog" aria-modal="true" aria-labelledby="cs-t" hidden><div class="grab"></div><h2 id="cs-t">Cancel this appointment?</h2><p><span data-cancel-name></span> will be cancelled and the time released.</p><div class="error" data-cancel-error role="alert" hidden style="margin-bottom:14px"></div><div class="stack gap8"><button class="btn" type="button" data-cancel-yes>Yes, cancel appointment</button><button class="btn ghost" type="button" data-close-sheet>Keep appointment</button></div></div></div>` };
};

// ───────── profile ─────────
function myCard(p: PageData, card: any, name: string) {
  const ents = (card.entitlements as any[]).filter((e) => e.type !== 'prepaid');
  const mem = (card.entitlements as any[]).find((e) => e.type === 'membership');
  return `<div class="mycard rise" id="card"><div class="row"><div class="grow"><div class="nm clamp1">${esc(name)}</div><div style="font-size:13px;opacity:.92">${mem ? `${esc(mem.name)}${mem.expires_at ? ` · valid till ${esc(new Date(mem.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: p.b.timezone }))}` : ''}` : 'My card'}</div></div>${icon('id-card', 'lg')}</div>
    <div class="nums"><div class="num"><b>${card.points}</b><span>Loyalty points${card.points_value_paise ? ` (worth ${rs(card.points_value_paise)})` : ''}</span></div><div class="num"><b>${rs(card.prepaid_paise) || '₹0'}</b><span>Prepaid balance</span></div></div>
    ${ents.length ? `<div class="ents">${ents.map((e) => `<div class="ent"><span class="clamp1">${esc(e.name)}</span><span>${e.type === 'package' ? esc((e.sessions ?? []).map((s: any) => `${s.left} ${s.item_name}`).join(', ') + ' left') : 'Active'}</span></div>`).join('')}</div>` : ''}</div>`;
}
const profile: Screen = (p) => {
  const pr = p.x.profile, c = p.customer;
  const links = `<div class="menu rise"><a href="${p.base}/appointments"><span class="tile">${icon('calendar-days', 'sm')}</span>My appointments${icon('chevron-right', 'chev')}</a><a href="${p.base}/offers"><span class="tile">${icon('gift', 'sm')}</span>Offers and memberships${icon('chevron-right', 'chev')}</a><a href="${p.base}/gallery"><span class="tile">${icon('images', 'sm')}</span>Our work${icon('chevron-right', 'chev')}</a><a href="${p.base}/reviews"><span class="tile">${icon('star', 'sm')}</span>Reviews${icon('chevron-right', 'chev')}</a><a href="${p.base}/about"><span class="tile">${icon('map-pin', 'sm')}</span>About and contact${icon('chevron-right', 'chev')}</a><a href="${p.base}/faq"><span class="tile">${icon('circle-question-mark', 'sm')}</span>Questions${icon('chevron-right', 'chev')}</a></div>`;
  if (!c) return { title: `Profile · ${p.b.name}`, nav: 'profile', robots: false, body: `<div class="page flow"><div class="profile-top rise"><span class="avatar xl">${icon('user-round', 'lg')}</span><h1>Welcome</h1><p class="muted">Log in to book, see your card and manage appointments.</p><a class="btn auto" href="${loginHref(p, `${p.base}/profile`)}">Log in or sign up</a></div>${links}${creditLine(p)}</div>` };
  return { title: `Profile · ${p.b.name}`, nav: 'profile', robots: false, body: `<div class="page flow"><div class="profile-top rise">${avatar(c.name, null, 'xl')}<h1 class="clamp1" style="max-width:100%">${esc(c.name)}</h1><p class="muted">${esc(c.phone)}</p>${pr.customer.birthday ? `<span class="badge">${icon('cake', 'sm')} Birthday ${esc(dateLabel(pr.customer.birthday))}</span>` : ''}</div>
    ${myCard(p, pr.card, c.name)}
    <div class="sec-head"><h2>Account</h2></div><div class="menu rise"><a href="${p.base}/profile/edit"><span class="tile">${icon('square-pen', 'sm')}</span><span class="grow">Edit details<span class="sub">Name, birthday and anniversary</span></span>${icon('chevron-right', 'chev')}</a><a href="${p.base}/profile/history"><span class="tile">${icon('receipt', 'sm')}</span><span class="grow">Visit history<span class="sub">${pr.visits.length ? `${pr.visits.length} recent ${pr.visits.length === 1 ? 'visit' : 'visits'} with bills` : 'No visits yet'}</span></span>${icon('chevron-right', 'chev')}</a>
      <div class="mi"><span class="tile">${icon('message-circle', 'sm')}</span><span class="grow"><label for="wa" style="cursor:pointer">WhatsApp offers</label><span class="sub">Appointment messages are always sent</span></span><label class="switch"><input id="wa" type="checkbox" data-consent ${pr.customer.whatsapp_consent === 'opted_in' ? 'checked' : ''} aria-label="Receive WhatsApp offers"></label></div></div>
    <div class="sec-head"><h2>Explore</h2></div>${links}
    <button class="btn ghost" type="button" data-logout style="margin-top:24px">${icon('log-out', 'sm')} Log out</button>${creditLine(p)}</div>` };
};
const profileEdit: Screen = (p) => {
  const c = p.x.profile.customer;
  return { title: `Edit details · ${p.b.name}`, nav: 'profile', robots: false, body: `${appBar('Edit details', `${p.base}/profile`)}<form class="page flow" data-profile-form style="max-width:520px"><div class="error" data-error role="alert" hidden style="margin-bottom:14px"></div>
    <div class="field"><label for="n">Name</label><input id="n" class="input" name="name" value="${esc(c.name)}" required maxlength="80" autocomplete="name"></div>
    <div class="field"><label>Mobile number</label><input class="input" value="${esc(c.phone)}" disabled aria-label="Mobile number"><span class="hint">Your number is your login and cannot be changed here.</span></div>
    <div class="field"><label for="b">Birthday</label><input id="b" class="input" type="date" name="birthday" value="${esc(c.birthday ?? '')}"></div>
    <div class="field"><label for="a">Anniversary</label><input id="a" class="input" type="date" name="anniversary" value="${esc(c.anniversary ?? '')}"></div>
    <button class="btn" type="submit">Save changes</button></form>` };
};
const history: Screen = (p) => {
  const v = p.x.profile.visits as any[];
  return { title: `Visit history · ${p.b.name}`, nav: 'profile', robots: false, body: `${appBar('Visit history', `${p.base}/profile`)}<div class="page flow"><div class="list">${v.map((x, n) => `<div class="rowcard rise" style="--i:${Math.min(n, 6)}"><span class="tile sq">${icon('receipt')}</span><div class="grow"><div class="t clamp2">${esc(x.items ?? 'Visit')}</div><div class="s">${esc(new Date(x.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: p.b.timezone }))} · Bill #${x.number}</div></div><div style="text-align:right"><div class="price">${rs(x.total_paise)}</div>${x.bill_url ? `<a href="${esc(x.bill_url)}" style="font-size:13px;display:inline-flex;min-height:44px;align-items:center">View bill</a>` : ''}</div></div>`).join('') || empty('receipt', 'No visits yet', 'Bills from your visits will appear here.', `<a class="btn auto" href="${p.base}/services" data-book>Book appointment</a>`)}</div></div>` };
};

// ───────── offers, gallery, reviews, about, faq ─────────
export function productCard(x: any) {
  const label = x.type === 'prepaid' ? 'Prepaid card' : x.type === 'package' ? 'Package' : 'Membership';
  return `<div class="card rise"><div class="row" style="margin-bottom:10px"><span class="tile">${icon(x.type === 'membership' ? 'crown' : x.type === 'package' ? 'layers' : 'wallet')}</span><div class="grow"><div class="clamp2" style="font-weight:600">${esc(x.name)}</div><span class="badge">${label}</span></div></div>
    <div class="price" style="font-size:20px">${rs(x.price_paise)}</div>${x.type === 'prepaid' && x.credit_paise ? `<p class="muted" style="font-size:13.5px">Get ${rs(x.credit_paise)} credit</p>` : ''}<p class="muted" style="font-size:13px;margin-top:6px">${esc(x.description ?? '')} Valid ${x.validity_days} days.</p></div>`;
}
const offers: Screen = (p) => {
  const o = p.d.offers as any[], pr = p.d.products as any[];
  return { title: `Offers · ${p.b.name}`, nav: 'home', body: `<div class="page flow-wide"><div class="title-block rise"><h1>Offers</h1><p>Save on your next visit</p></div>
    ${o.length ? `<div class="doffers stack gap16" style="margin-top:18px">${o.map((x, n) => offerBanner(p, x, n)).join('')}</div>` : empty('gift', 'No offers right now', 'Check back soon for seasonal offers.')}
    <div class="sec-head" id="cards"><h2>Memberships and cards</h2></div>${pr.length ? `<div class="dgrid" style="display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(250px,1fr))">${pr.map((x) => productCard(x)).join('')}</div><p class="hint" style="margin-top:14px">Ask at the salon to buy a card. Your balance appears in your profile.</p>` : `<p class="muted">No cards or memberships are listed yet.</p>`}</div>` };
};
export const galleryList = (p: PageData): string[] => (content(p).gallery ?? p.b.profile?.gallery ?? []) as string[];
const gallery: Screen = (p) => {
  const g = galleryList(p);
  return { title: `Our work · ${p.b.name}`, nav: 'home', body: `<div class="page flow-wide"><div class="title-block rise"><h1>Our work</h1><p>A look at recent work from the salon</p></div><div style="margin-top:18px">${g.length ? `<div class="gal">${g.map((u, n) => `<div class="rise" style="--i:${Math.min(n, 8)}">${media(u, '', 'image', `${p.b.name} work ${n + 1}`)}</div>`).join('')}</div>` : empty('images', 'Photos coming soon', 'We are adding our latest work. Visit us to see it in person.')}</div></div>` };
};
function reviewsBlock(p: PageData, t: string) {
  const rep = p.d.reputation, tm = (content(p).testimonials ?? []) as any[];
  if (!rep && !tm.length) return '';
  return `<section class="dsec" id="reviews"><h2>${t}</h2>${rep ? `<div class="card rate-sum rise" style="margin:20px 0;max-width:520px"><div class="big">${Number(rep.rating).toFixed(1)}</div><div><div class="rating">${[1, 2, 3, 4, 5].map(() => icon('star')).join('')}</div><div class="muted" style="font-size:13.5px">${rep.review_count} Google reviews</div>${p.b.profile?.google_review_url ? `<a href="${esc(p.b.profile.google_review_url)}" rel="noopener" style="display:inline-flex;min-height:44px;align-items:center;font-weight:500">Write a review</a>` : ''}</div></div>` : ''}
    <div class="dgrid">${tm.map((x) => `<div class="card review rise"><div class="rating">${Array.from({ length: Math.max(1, Math.min(5, x.rating ?? 5)) }, () => icon('star')).join('')}</div><q>${esc(x.text)}</q><span class="by">${esc(x.name)}</span></div>`).join('')}</div></section>`;
}
const reviews: Screen = (p) => ({ title: `Reviews · ${p.b.name}`, nav: 'home', body: `<div class="page flow-wide"><div class="title-block rise"><h1>Reviews</h1></div>${reviewsBlock(p, 'What clients say').replace('<section class="dsec" id="reviews"><h2>What clients say</h2>', '<section id="reviews">') || empty('star', 'No reviews yet', 'Be the first to share your experience.')}</div>` });
export function faqItem(x: any) { return `<details class="faq rise"><summary>${esc(x.q)}${icon('chevron-down', 'sm')}</summary><p>${esc(x.a)}</p></details>`; }
const faq: Screen = (p) => {
  const f = (content(p).faq ?? p.b.profile?.faq ?? []) as any[];
  return { title: `Questions · ${p.b.name}`, nav: 'home', body: `<div class="page flow"><div class="title-block rise"><h1>Questions</h1><p>Quick answers before you visit</p></div><div style="margin-top:18px">${f.length ? f.map(faqItem).join('') : empty('circle-question-mark', 'No questions yet', 'Call or message us and we will be happy to help.')}</div></div>` };
};
const about: Screen = (p) => {
  const pr = p.b.profile ?? {}, phone = pr.phone as string | undefined, wa = (pr.whatsapp ?? pr.phone) as string | undefined;
  return { title: `About · ${p.b.name}`, nav: 'home', description: content(p).about ?? pr.about, body: `<div class="page flow-wide"><div class="title-block rise"><h1>${esc(p.b.name)}</h1><p>${esc(pr.city ?? '')}</p></div>
    ${content(p).about ?? pr.about ? `<p class="muted rise" style="margin:14px 0 22px;line-height:1.75;max-width:62ch;overflow-wrap:anywhere">${esc(content(p).about ?? pr.about)}</p>` : ''}
    <div class="sum-grid"><div class="stack gap16"><div class="rise">${mapCard(mapUrl(p.b), pr.address ?? null)}</div><div class="contact-btns rise">${phone ? `<a class="btn soft" href="tel:${esc(phone)}">${icon('phone', 'sm')} Call</a>` : ''}${wa ? `<a class="btn soft" href="https://wa.me/${esc(wa.replace(/\D/g, ''))}?text=${encodeURIComponent('Hi! I would like to book an appointment. (ref:website)')}" rel="noopener">${icon('message-circle', 'sm')} WhatsApp</a>` : ''}${pr.instagram_url ? `<a class="btn soft" href="${esc(pr.instagram_url)}" rel="noopener" style="grid-column:1/-1">${icon('camera', 'sm')} Instagram</a>` : ''}</div></div>
    <div class="card rise" style="--i:1"><h2 style="font-size:17px;margin-bottom:10px">Opening hours</h2>${hoursTable(pr, p.x.todayKey)}</div></div>${creditLine(p)}</div>` };
};

// ───────── generic message ─────────
const message: Screen = (p) => ({ title: p.x.title ?? p.b.name, nav: null, robots: false, status: p.x.status, bare: true, body: `<div class="simple"><div class="brand-head rise"><span class="tile lg">${icon(p.x.icon ?? 'info', 'lg')}</span><h1>${esc(p.x.heading ?? p.b.name)}</h1><p class="muted">${esc(p.x.text ?? '')}</p></div>${p.x.actions ?? ''}</div>` });
const offline: Screen = (p) => ({ title: `Offline · ${p.b.name}`, nav: null, robots: false, bare: true, body: `<div class="simple"><div class="brand-head"><span class="tile lg">${icon('wifi-off', 'lg')}</span><h1>You are offline</h1><p class="muted">Check your connection. Pages you opened before are still available.</p></div><button class="btn" type="button" onclick="location.reload()">Try again</button></div>` });

export const screens: Record<string, Screen> = { welcome, home, login, services, service, stylist, time, summary, confirmed, appointments, profile, profileEdit, history, offers, gallery, reviews, faq, about, message, offline };
export type { Rendered };
