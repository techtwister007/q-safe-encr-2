import { esc, rs, initials, priceLabel } from '../shared/format.ts';
import { icon } from '../shared/icons.ts';
import type { PageData, Screen } from '../types.ts';
import { creditLine, empty } from '../shared/parts.ts';

const head = (p: PageData) => { const l = p.d.splash?.logo_url ?? p.b.profile?.logo_url; return `<div class="brand-head rise"><span class="tile lg" style="overflow:hidden">${l ? `<img src="${esc(l)}" alt="" style="width:100%;height:100%;object-fit:cover">` : esc(initials(p.b.name))}</span><h1>${esc(p.b.name)}</h1></div>`; };
const TAP_ICONS: Record<string, string> = { review: 'star', instagram: 'camera', card: 'id-card', pay: 'wallet', book: 'calendar-plus', whatsapp: 'message-circle', contact: 'phone', prices: 'tag' };

/** NFC / QR tap page: the salon's buttons as large rounded rows. */
const tap: Screen = (p) => ({ title: p.b.name, nav: null, bare: true, robots: false, body: `<div class="simple">${head(p)}<div class="tap-list">${(p.x.buttons as any[]).map((b, i) => `<a class="rise" style="--i:${i + 1}" href="/t/${esc(p.x.code)}/go/${esc(b.key)}?s=${esc(p.x.source)}"><span class="tile">${icon(TAP_ICONS[b.key] ?? 'sparkles')}</span><span class="clamp1">${esc(b.label)}</span>${icon('chevron-right', 'chev')}</a>`).join('')}</div>${creditLine(p)}</div>` });

/** Card by link (balance, points, sessions, upcoming, visits). */
const card: Screen = (p) => {
  const d = p.x.card, bal = d.balances;
  const ents = (bal.entitlements ?? []) as any[];
  return { title: `My card · ${p.b.name}`, nav: null, bare: true, robots: false, body: `<div class="simple">${head(p)}
    <div class="mycard rise"><div class="row"><div class="grow"><div class="nm clamp1">Hi ${esc(d.customer.name)}</div><div style="font-size:13px;opacity:.92">${d.customer.visits} visits</div></div>${icon('id-card', 'lg')}</div>
      <div class="nums"><div class="num"><b>${bal.points ?? 0}</b><span>Loyalty points${bal.points_value_paise ? ` (worth ${rs(bal.points_value_paise)})` : ''}</span></div><div class="num"><b>${rs(bal.prepaid_paise) || '₹0'}</b><span>Prepaid balance</span></div></div>
      ${ents.filter((e) => e.type !== 'prepaid').length ? `<div class="ents">${ents.filter((e) => e.type !== 'prepaid').map((e) => `<div class="ent"><span class="clamp1">${esc(e.name)}</span><span>${e.type === 'package' ? esc((e.sessions ?? []).map((s: any) => `${s.left} ${s.item_name}`).join(', ') + ' left') : 'Active'}</span></div>`).join('')}</div>` : ''}</div>
    ${d.upcoming.length ? `<div class="sec-head"><h2>Upcoming</h2></div><div class="list">${d.upcoming.map((u: any) => `<div class="rowcard"><span class="tile sq">${icon('calendar-check')}</span><div class="grow"><div class="t clamp2">${esc(u.services ?? '')}</div><div class="s">${u.start_at ? esc(new Date(u.start_at).toLocaleString('en-IN', { timeZone: p.b.timezone, dateStyle: 'medium', timeStyle: 'short' })) : 'Requested'}</div></div></div>`).join('')}</div>` : ''}
    ${d.visits.length ? `<div class="sec-head"><h2>Recent visits</h2></div><div class="list">${d.visits.map((v: any) => `<div class="rowcard"><span class="tile sq">${icon('receipt')}</span><div class="grow"><div class="t clamp2">${esc(v.items ?? 'Visit')}</div></div><span class="price">${rs(v.total_paise)}</span></div>`).join('')}</div>` : ''}
    <a class="btn" style="margin-top:24px" href="${p.base}/services">Book again</a>${creditLine(p)}</div>` };
};

const cardRequest: Screen = (p) => ({ title: `My card · ${p.b.name}`, nav: null, bare: true, robots: false, body: `<div class="simple">${head(p)}<p class="muted" style="text-align:center;margin-bottom:22px">Enter your number and we will send your card link (balance, points, sessions) on WhatsApp.</p>
  <form method="post" class="rise"><div class="field"><label for="ph">Mobile number</label><input id="ph" class="input" name="phone" required inputmode="tel" autocomplete="tel-national" placeholder="98765 43210"></div><button class="btn">Send my card</button></form></div>` });

/** Digital bill. */
const bill: Screen = (p) => {
  const d = p.x.bill, o = d.order;
  return { title: `Bill #${o.number} · ${p.b.name}`, nav: null, bare: true, robots: false, body: `<div class="simple">${head(p)}<p class="muted" style="text-align:center;margin:-12px 0 20px;font-size:13px;overflow-wrap:anywhere">${esc(d.business.address ?? '')}${d.business.gstin ? ` · GSTIN ${esc(d.business.gstin)}` : ''}</p>
    <div class="card rise"><div class="row between" style="margin-bottom:6px"><h2 style="font-size:18px">${o.gst_invoice ? 'Tax invoice' : 'Bill'} #${o.number}</h2>${o.status === 'cancelled' ? '<span class="badge off">Cancelled</span>' : '<span class="badge ok">Paid</span>'}</div>
      <p class="muted" style="font-size:13px;margin-bottom:10px">${esc(new Date(o.created_at).toLocaleString('en-IN', { timeZone: p.b.timezone, dateStyle: 'medium', timeStyle: 'short' }))}</p>
      <table class="bill-table">${d.lines.map((l: any) => `<tr><td>${esc(l.name)}${l.qty > 1 ? ` × ${l.qty}` : ''}${l.package_value_paise ? ' <span class="muted">(package)</span>' : ''}${l.benefit_free ? ' <span class="muted">(member benefit)</span>' : ''}</td><td>${rs(l.net_paise)}</td></tr>`).join('')}</table>
      ${o.member_discount_paise ? `<div class="kv"><span>Member savings</span><span class="v neg">${rs(o.member_discount_paise)}</span></div>` : ''}${o.offer_discount_paise ? `<div class="kv"><span>Offer</span><span class="v neg">-${rs(o.offer_discount_paise)}</span></div>` : ''}${o.manual_discount_paise ? `<div class="kv"><span>Discount</span><span class="v neg">-${rs(o.manual_discount_paise)}</span></div>` : ''}${o.points_value_paise ? `<div class="kv"><span>Points used</span><span class="v neg">-${rs(o.points_value_paise)}</span></div>` : ''}
      ${d.tax_breakup.map((x: any) => `<div class="kv"><span>CGST ${x.rate_bps / 200}% / SGST ${x.rate_bps / 200}%</span><span class="v">${rs(x.cgst_paise)} + ${rs(x.sgst_paise)}</span></div>`).join('')}
      <div class="kv total"><span>Total</span><span>${rs(o.total_paise)}</span></div>${d.payments.map((x: any) => `<div class="kv"><span class="muted">${esc(x.kind === 'refund' ? 'Refund' : x.mode)}</span><span class="v">${x.kind === 'refund' ? '-' : ''}${rs(x.amount_paise)}</span></div>`).join('')}${o.due_paise ? `<div class="kv"><b>Pending</b><b>${rs(o.due_paise)}</b></div>` : ''}</div>
    <p class="muted" style="text-align:center;margin-top:18px;font-size:13.5px">${esc(d.business.footer ?? 'Thank you for visiting!')}</p>${creditLine(p)}</div>` };
};

/** Feedback form after a visit (and its thank-you). */
const feedback: Screen = (p) => {
  if (p.x.done) return { title: p.b.name, nav: null, bare: true, robots: false, body: `<div class="simple">${head(p)}<div class="card rise" style="text-align:center"><span class="tile lg" style="margin:0 auto 12px">${icon('circle-check', 'lg')}</span><h2>Thank you!</h2><p class="muted" style="margin:8px 0 16px">${p.x.ask ? 'Would you share this on Google? It really helps us.' : 'Sorry it was not perfect. The owner will look into it personally.'}</p>${p.x.ask ? `<a class="btn" href="${esc(p.x.ask)}">Rate us on Google</a>` : ''}</div></div>` };
  return { title: `Feedback · ${p.b.name}`, nav: null, bare: true, robots: false, body: `<div class="simple">${head(p)}<h2 style="text-align:center;margin-bottom:6px;font-size:19px">How was your visit?</h2><p class="muted" style="text-align:center;margin-bottom:12px;font-size:14px">Tap a star to rate ${esc(p.x.business ?? p.b.name)}.</p>
    <form method="post" class="rise"><div class="stars-in" role="radiogroup" aria-label="Rating">${[5, 4, 3, 2, 1].map((n) => `<label><input type="radio" name="rating" value="${n}" required aria-label="${n} star${n > 1 ? 's' : ''}">${icon('star')}</label>`).join('')}</div>
    <div class="field"><label for="c">Anything we should know? (only the owner sees this)</label><textarea id="c" class="input" name="comment" maxlength="1000"></textarea></div><button class="btn">Send feedback</button></form></div>` };
};

/** Booking request by form (no login): fallback when online booking is not used. */
const requestForm: Screen = (p) => {
  const opts = (p.d.menu as any[]).map((cat) => `<optgroup label="${esc(cat.name)}">${cat.items.filter((i: any) => i.kind === 'service').flatMap((i: any) => i.variants?.length ? i.variants.map((v: any) => `<option value="${i.id}:${v.id}">${esc(i.name)} – ${esc(v.name)} (${rs(v.price_paise)})</option>`) : [`<option value="${i.id}:">${esc(i.name)} (${priceLabel(i)})</option>`]).join('')}</optgroup>`).join('');
  return { title: `Request a booking · ${p.b.name}`, nav: null, bare: true, robots: false, body: `<div class="simple" style="max-width:520px">${head(p)}<p class="muted" style="text-align:center;margin-bottom:20px">Send a request and we will confirm on WhatsApp.</p>
    <form method="post" class="card rise"><div class="field"><label for="n">Your name</label><input id="n" class="input" name="name" required maxlength="80" autocomplete="name"></div><div class="field"><label for="ph">Mobile number</label><input id="ph" class="input" name="phone" required inputmode="tel" maxlength="15" autocomplete="tel-national"></div>
    <div class="field"><label for="s1">Service</label><select id="s1" class="input" name="item" required>${opts}</select></div><div class="field"><label for="s2">Another service (optional)</label><select id="s2" class="input" name="item2"><option value="">None</option>${opts}</select></div>
    <div class="field"><label for="d">Day</label><input id="d" class="input" type="date" name="date" required min="${p.x.today}" value="${p.x.today}"></div>
    ${p.x.exact ? '<div class="field"><label for="t">Time</label><input id="t" class="input" type="time" name="time" required></div>' : '<div class="field"><label for="tod">Time of day</label><select id="tod" class="input" name="time_of_day"><option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option></select></div>'}
    ${p.x.bridal ? '<div class="field"><label for="ev">Event date</label><input id="ev" class="input" type="date" name="event_date"></div><div class="field"><label for="pp">How many people?</label><input id="pp" class="input" name="people" inputmode="numeric"></div>' : ''}
    <div class="field"><label for="nt">Note (optional)</label><textarea id="nt" class="input" name="notes" maxlength="500"></textarea></div><input type="text" name="website" style="display:none" tabindex="-1" autocomplete="off" aria-hidden="true"><button class="btn" type="submit">Send request</button></form></div>` };
};

export const pages: Record<string, Screen> = { tap, card, cardRequest, bill, feedback, requestForm };
export { empty };
