/* Receptionist screens: Counter (search, customer sheet, bill), Calendar, Inbox, Close day, Customers. */
'use strict';
const CACHE = {};
async function menuData() { return CACHE.menu ||= await api('GET', B('/menu')); }
async function staffData() { return CACHE.staff ||= await api('GET', B('/staff')); }
const flatItems = (menu) => menu.categories.flatMap((c) => c.items.map((i) => ({ ...i, cat: c.name })));
const priceText = (i) => i.variants?.length ? 'from ' + rs(Math.min(...i.variants.map((v) => v.price_paise))) : (i.price_type === 'from' ? 'from ' : '') + rs(i.price_paise);
const svcIcon = (n) => /bridal|makeup/i.test(n) ? 'gem' : /spa|massage/i.test(n) ? 'flower-2' : /facial|skin/i.test(n) ? 'sparkles' : /colou?r/i.test(n) ? 'palette' : 'scissors';
const toneOf = (t) => ({ green: 'ok', amber: 'warn', red: 'bad', blue: 'info', grey: '' }[t] ?? t ?? '');
const cbadge = (b) => badge({ ...b, tone: toneOf(b.tone) });
const localInput = (d) => { const x = new Date(d.getTime() + IST); return x.toISOString().slice(0, 16); };
const nextHalfHour = () => { const d = new Date(); d.setMinutes(d.getMinutes() + 30 - (d.getMinutes() % 30), 0, 0); return d; };
const fromLocal = (v) => new Date(v + ':00+05:30').toISOString();

/* ================= Counter ================= */
function waitingList(cal) {
  const by = new Map();
  for (const a of cal?.appointments || []) {
    if (!['confirmed', 'arrived'].includes(a.status)) continue;
    const g = by.get(a.id) || { id: a.id, status: a.status, start: a.start_at, customer_id: a.customer_id, name: a.customer_name, services: [], staff: new Set() };
    g.services.push(a.item_name); if (a.staff_name) g.staff.add(a.staff_name); by.set(a.id, g);
  }
  return [...by.values()].sort((a, b) => (a.status === 'arrived' ? -1 : 1) - (b.status === 'arrived' ? -1 : 1) || new Date(a.start) - new Date(b.start));
}
const apptRow = (g) => '<div class="row-item" data-appt="' + g.id + '">' + avatar(g.name || '?') + '<div class="grow"><div class="t">' + h(g.name || 'Walk-in') + '</div><div class="s">' + fmtTime(g.start) + ' · ' + h(g.services.join(', ')) + (g.staff.size ? ' · ' + h([...g.staff].join(', ')) : '') + '</div></div>'
  + (g.status === 'arrived' ? '<button class="sm" data-bill="' + g.id + '">' + ic('receipt') + 'Bill</button>' : '<button class="sm soft" data-arr="' + g.id + '">' + ic('check') + 'Arrived</button>') + '</div>';

VIEWS.counter = async (m) => {
  const cal = can('bookings.read') ? await api('GET', B('/calendar?date=' + today())).catch(() => null) : null;
  const wait = waitingList(cal);
  m.innerHTML = '<div class="searchbox">' + ic('search') + '<label class="sr" for="q">Find a customer</label><input id="q" type="search" placeholder="Find customer by name or phone" autocomplete="off" enterkeyhint="search"></div>'
    + '<div id="res" aria-live="polite"></div>'
    + '<div class="quick"><button class="qa main" id="walk"><span class="iconbox">' + ic('receipt') + '</span>Walk-in bill<small>Start a bill now</small></button>'
    + '<button class="qa" id="newc"><span class="iconbox">' + ic('user-plus') + '</span>New customer<small>Name and mobile</small></button>'
    + '<button class="qa" id="book"><span class="iconbox">' + ic('calendar-plus') + '</span>Book appointment<small>Pick a time</small></button>'
    + (can('closing.write') ? '<button class="qa" id="close"><span class="iconbox">' + ic('door-closed') + '</span>Close the day<small>Count the cash</small></button>' : '<button class="qa" id="inb"><span class="iconbox">' + ic('inbox') + '</span>Inbox<small>' + (INBOX_N ? INBOX_N + ' to follow up' : 'All clear') + '</small></button>') + '</div>'
    + card('<h3>Today at the salon</h3>' + (wait.length ? '<div class="list" id="wait">' + wait.map(apptRow).join('') + '</div>' : empty('calendar-check', 'No one is waiting', 'Appointments for today appear here. When a customer arrives, tap Arrived, then Bill.', '<button class="soft" id="book2">' + ic('calendar-plus') + 'Book an appointment</button>')));
  const q = $('#q'); let t;
  q.oninput = () => { clearTimeout(t); t = setTimeout(() => guard(() => search(q.value.trim())), 200); };
  $('#walk').onclick = () => openBill(null); $('#newc').onclick = () => newCustomerSheet(); $('#book').onclick = () => bookSheet();
  if ($('#book2')) $('#book2').onclick = () => bookSheet();
  if ($('#close')) $('#close').onclick = () => go('closing'); if ($('#inb')) $('#inb').onclick = () => go('inbox');
  wireAppts(m, () => VIEWS.counter(m));
  if (matchMedia('(min-width:900px)').matches) q.focus();
};
async function search(q) {
  const el = $('#res'); if (!el) return;
  if (q.length < 2) { el.innerHTML = ''; return; }
  const r = await api('GET', B('/customers?q=' + encodeURIComponent(q)));
  el.innerHTML = card(r.length ? '<div class="list">' + r.map((c) => '<button data-id="' + c.id + '">' + avatar(c.name) + '<div class="grow"><div class="t">' + h(c.name) + '</div><div class="s">' + h(c.phone || 'No phone') + (c.visits_count ? ' · ' + c.visits_count + ' visits' : '') + '</div></div>' + (c.badges || []).slice(0, 2).map(cbadge).join('') + ic('chevron-right') + '</button>').join('') + '</div>'
    : empty('user-plus', 'No one found for "' + q + '"', 'Check the spelling, or add them as a new customer.', '<button id="addq">' + ic('user-plus') + 'Add ' + h(q) + '</button>'), 'flat');
  $$('[data-id]', el).forEach((b) => b.onclick = () => openCustomer(b.dataset.id));
  if ($('#addq')) $('#addq').onclick = () => newCustomerSheet(/^[\d\s+-]+$/.test(q) ? { phone: q } : { name: q });
}
function wireAppts(root, after) {
  $$('[data-arr]', root).forEach((b) => b.onclick = () => guard(async () => { await api('POST', B('/bookings/' + b.dataset.arr + '/status'), { status: 'arrived' }); toast('Marked as arrived'); after(); }));
  $$('[data-bill]', root).forEach((b) => b.onclick = () => guard(async () => { const bk = await api('GET', B('/bookings/' + b.dataset.bill)); const c = bk.customer_id ? await api('GET', B('/customers/' + bk.customer_id)) : null; openBill(c, bk); }));
}

/* ---------- customer sheet ---------- */
function newCustomerSheet(pre = {}, onDone) {
  const s = sheet('New customer', '<form id="nc"><div class="field"><label for="ncn">Name</label><input id="ncn" name="name" required autocomplete="off" value="' + h(pre.name || '') + '"></div>'
    + '<div class="field"><label for="ncp">Mobile number</label><input id="ncp" name="phone" type="tel" inputmode="tel" autocomplete="off" placeholder="10 digits" value="' + h(pre.phone || '') + '"><span class="hint">Used for bills, reminders and loyalty. Leave empty for a walk-in.</span></div>'
    + '<div class="field"><label for="ncb">Birthday (optional)</label><input id="ncb" name="birthday" type="date"></div>'
    + '<label class="check"><input type="checkbox" name="consent"> Customer agrees to get offers on WhatsApp</label><div class="bar end"><button type="submit" class="block">Save customer</button></div></form>');
  $('#nc', s.el).onsubmit = (e) => { e.preventDefault(); guard(async () => {
    const f = new FormData(e.target); const body = { name: f.get('name'), phone: f.get('phone') || null, birthday: f.get('birthday') || null, consent: f.get('consent') ? 'opted_in' : 'unknown' };
    try { const c = await api('POST', B('/customers'), body); s.close(); toast('Customer saved'); onDone ? onDone(c) : openCustomer(c.id); }
    catch (err) {
      if (err.status !== 409 || !err.body?.error?.details?.existing_id) throw err;
      const ex = err.body.error.details.existing_id; s.close();
      const d = sheet('This number is already saved', '<p>' + h(err.message) + '</p><div class="stack"><button class="block" id="dx">Open the existing customer</button><button class="soft block" id="dn">Add as a family member with the same number</button></div>');
      $('#dx', d.el).onclick = () => { d.close(); onDone ? api('GET', B('/customers/' + ex)).then(onDone) : openCustomer(ex); };
      $('#dn', d.el).onclick = () => guard(async () => { const c = await api('POST', B('/customers'), { ...body, force: true }); d.close(); onDone ? onDone(c) : openCustomer(c.id); });
    } }); };
}
async function openCustomer(id) {
  const c = await api('GET', B('/customers/' + id)); const bal = c.balances || {};
  const s = sheet(c.name, '<div class="row">' + avatar(c.name, 'lg') + '<div class="grow"><div class="muted">' + h(c.phone || 'No phone saved') + '</div><div class="row" style="margin:4px 0 0">' + (c.badges || []).map(cbadge).join('') + '</div></div></div>'
    + '<div class="stats s3" style="margin-top:12px">' + stat('Visits', c.visits_count) + stat('Spent', rs(c.total_spent_paise)) + stat('Prepaid', rs(bal.prepaid_paise || 0)) + '</div>'
    + (bal.points || bal.stamps ? '<p class="small muted">' + (bal.points ? bal.points + ' points (worth ' + rs(bal.points_value_paise || 0) + ')' + (bal.points_expiring_30d ? ', ' + bal.points_expiring_30d + ' expire soon' : '') : '') + (bal.stamps ? ' · ' + bal.stamps + ' stamps' : '') + '</p>' : '')
    + (bal.entitlements || []).map((e) => '<div class="badge ok" style="margin:0 6px 6px 0">' + h(e.name) + (e.prepaid_paise ? ' ' + rs(e.prepaid_paise) : '') + (e.sessions || []).map((x) => ' · ' + h(x.name) + ' ' + x.left + ' left').join('') + '</div>').join('')
    + '<div class="bar"><button id="cb">' + ic('receipt') + 'Start bill</button><button class="soft" id="ck">' + ic('calendar-plus') + 'Book</button></div>'
    + '<div class="bar"><button class="soft sm" data-l="review">' + ic('star') + 'Send review link</button><button class="soft sm" data-l="card">' + ic('credit-card') + 'Send card</button>' + (c.whatsapp_consent !== 'opted_in' ? '<button class="soft sm" id="optin">' + ic('message-circle') + 'Customer agrees to WhatsApp</button>' : '') + '</div>'
    + (c.family?.length ? '<p class="small muted">Family: ' + c.family.map((f) => h(f.name)).join(', ') + '</p>' : '')
    + (c.upcoming?.length ? '<h4 style="margin-top:12px">Coming up</h4><div class="list">' + c.upcoming.map((u) => '<div class="row-item"><span class="iconbox">' + ic('calendar-check') + '</span><div class="grow t">' + h(fmtDT(u.start_at || u.created_at)) + '</div></div>').join('') + '</div>' : '')
    + '<h4 style="margin-top:14px">Visit history</h4>' + ((c.history || []).length ? '<div class="list">' + c.history.map((o) => '<div class="row-item"><div class="grow"><div class="t">' + h(o.items || 'Bill') + '</div><div class="s">#' + o.number + ' · ' + h(fmtDate(o.created_at)) + '</div></div><div class="v">' + rs(o.total_paise) + (o.due_paise ? '<div>' + status('bad', 'Due ' + rs(o.due_paise)) + '</div>' : '') + '</div></div>').join('') + '</div>' : '<p class="muted small">No visits yet. Start their first bill.</p>')
    + (c.notes ? '<p class="small muted">Note: ' + h(c.notes) + '</p>' : ''));
  $('#cb', s.el).onclick = () => { s.close(); openBill(c); };
  $('#ck', s.el).onclick = () => { s.close(); bookSheet(c); };
  $$('[data-l]', s.el).forEach((b) => b.onclick = () => guard(async () => { const r = await api('POST', B('/customers/' + id + '/send-link'), { kind: b.dataset.l }); toast(r.queued ? 'Queued on WhatsApp' : 'Not sent: ' + r.reason, { bad: !r.queued }); }));
  if ($('#optin', s.el)) $('#optin', s.el).onclick = () => guard(async () => { await api('POST', B('/customers/' + id + '/consent'), { status: 'opted_in', source: 'counter' }); toast('Saved'); s.close(); openCustomer(id); });
}

/* ---------- book an appointment (several services allowed) ---------- */
async function bookSheet(c0) {
  const [menu, staff] = await Promise.all([menuData(), staffData()]);
  let cust = c0 || null; const picked = new Map();
  const s = sheet('Book an appointment', '<div id="bk-cust"></div><h4>Services</h4><p class="small muted">Pick one or more.</p><div id="bk-svc"></div><div class="field" style="margin-top:12px"><label for="bs">Stylist</label><select id="bs"><option value="">Any available stylist</option>' + staff.map((x) => '<option value="' + x.id + '">' + h(x.name) + '</option>').join('') + '</select></div>'
    + '<div class="field"><label for="bt">Date and time</label><input id="bt" type="datetime-local" value="' + localInput(nextHalfHour()) + '"></div><div class="bar end"><button id="bgo" class="block">' + ic('calendar-check') + 'Save appointment</button></div>');
  const custEl = $('#bk-cust', s.el);
  const drawCust = () => { custEl.innerHTML = cust ? '<div class="row-item">' + avatar(cust.name) + '<div class="grow"><div class="t">' + h(cust.name) + '</div><div class="s">' + h(cust.phone || '') + '</div></div><button class="ghost sm" id="bc-x">Change</button></div>'
    : '<div class="field"><label for="bcq">Customer</label><input id="bcq" placeholder="Search by name or phone" autocomplete="off"></div><div id="bcr" class="list"></div>';
    if (cust) $('#bc-x', s.el).onclick = () => { cust = null; drawCust(); };
    else { let t; $('#bcq', s.el).oninput = (e) => { clearTimeout(t); t = setTimeout(() => guard(async () => { const q = e.target.value.trim(); if (q.length < 2) return $('#bcr', s.el).innerHTML = ''; const r = await api('GET', B('/customers?q=' + encodeURIComponent(q))); $('#bcr', s.el).innerHTML = r.map((x) => '<button data-id="' + x.id + '">' + avatar(x.name) + '<div class="grow"><div class="t">' + h(x.name) + '</div><div class="s">' + h(x.phone || '') + '</div></div></button>').join('') + '<button id="bcn">' + '<span class="iconbox">' + ic('user-plus') + '</span><div class="grow t">New customer</div></button>'; $$('[data-id]', s.el).forEach((b) => b.onclick = () => { cust = r.find((y) => y.id === b.dataset.id); drawCust(); }); $('#bcn', s.el).onclick = () => newCustomerSheet(/^[\d\s+-]+$/.test(q) ? { phone: q } : { name: q }, (n) => { cust = n; drawCust(); }); }), 200); }; } };
  drawCust();
  const items = flatItems(menu);
  const drawSvc = () => { $('#bk-svc', s.el).innerHTML = '<div class="svc-grid">' + items.map((i) => { const on = picked.has(i.id); return '<button class="svc' + (on ? '" style="border-color:var(--primary);background:var(--primary-soft)' : '') + '" data-i="' + i.id + '" aria-pressed="' + on + '">' + (on ? ic('check', 'sm') : '') + '<span>' + h(i.name) + '</span><small>' + h(priceText(i)) + '</small></button>'; }).join('') + '</div>'
    + [...picked.values()].filter((i) => i.variants?.length).map((i) => '<div class="field" style="margin-top:10px"><label>' + h(i.name) + ' option</label><select data-v="' + i.id + '">' + i.variants.map((v) => '<option value="' + v.id + '">' + h(v.name) + ' ' + rs(v.price_paise) + '</option>').join('') + '</select></div>').join('');
    $$('[data-i]', s.el).forEach((b) => b.onclick = () => { const it = items.find((x) => x.id === b.dataset.i); picked.has(it.id) ? picked.delete(it.id) : picked.set(it.id, it); drawSvc(); }); };
  drawSvc();
  $('#bgo', s.el).onclick = () => guard(async () => {
    if (!cust) return toast('Choose the customer first', { bad: true }); if (!picked.size) return toast('Pick at least one service', { bad: true });
    const lines = [...picked.values()].map((i) => ({ item_id: i.id, variant_id: $('[data-v="' + i.id + '"]', s.el)?.value || null, staff_id: $('#bs', s.el).value || null }));
    const r = await api('POST', B('/bookings'), { customer_id: cust.id, start_at: fromLocal($('#bt', s.el).value), lines });
    s.close(); toast('Booked for ' + fmtDT(fromLocal($('#bt', s.el).value)) + (r.warnings?.length ? ' — ' + r.warnings.join('; ') : ''), { bad: false }); if (CUR === 'calendar' || CUR === 'counter') reload();
  });
}

/* ================= Bill ================= */
async function openBill(c, booking) {
  const [menu, staff, products, frequent] = await Promise.all([menuData(), staffData(), api('GET', B('/products')).catch(() => []), api('GET', B('/items/frequent')).catch(() => [])]);
  let lines = []; if (booking) { const all = flatItems(menu); lines = (await api('GET', B('/bookings/' + booking.id + '/bill-draft'))).lines.map((l) => ({ ...l, price_type: l.price_type || all.find((i) => i.id === l.item_id)?.price_type })); }
  let lastMode = 'cash'; try { lastMode = localStorage.vsPayMode || 'cash'; } catch { /* ignore */ }
  BILL = { customer: c, lines, payments: [], mode: lastMode, split: false, later: false, discount: null, offer_code: '', redeem_points: 0, booking_id: booking?.id || null, menu, staff, products, frequent, cat: 'all', total: 0, pv: null };
  BILL.sheet = sheet('Bill', '<div id="bl"></div>', { onClose: () => { BILL = null; } });
  drawBill();
}
const payloadOf = (withPay) => ({ customer_id: BILL.customer?.id || null, booking_id: BILL.booking_id, lines: BILL.lines.map((l) => ({ item_id: l.item_id, variant_id: l.variant_id, product_id: l.product_id, staff_id: l.staff_id || null, price_paise: l.price_paise || null, addon_ids: l.addon_ids })), offer_code: BILL.offer_code || null, discount: BILL.discount, redeem_points: BILL.redeem_points || undefined, payments: withPay ? finalPayments() : undefined });
function finalPayments() { if (BILL.later) return []; if (BILL.split && BILL.payments.length) return BILL.payments; return [{ mode: BILL.mode, amount_paise: BILL.total }]; }
function drawBill() {
  const el = $('#bl'); if (!el) return; const b = BILL; const items = flatItems(b.menu);
  const cats = ['all', ...b.menu.categories.map((c) => c.name), ...(b.products.length ? ['Cards'] : [])];
  const shown = b.cat === 'Cards' ? [] : items.filter((i) => b.cat === 'all' || i.cat === b.cat);
  el.innerHTML = '<div class="steps"><span class="on">1 Services</span><span>2 Pay</span></div>'
    + '<div id="bl-cust"></div><h4 style="margin-top:12px">On this bill</h4><div id="bl-lines"></div><h4 style="margin-top:16px">Add services</h4>'
    + (b.frequent.length && !b.lines.length ? '<p class="cap">Often billed</p><div class="chips">' + b.frequent.slice(0, 8).map((i) => '<button class="chip" data-q="' + i.id + '">' + ic('plus', 'sm') + h(i.name) + '</button>').join('') + '</div>' : '')
    + '<div class="chips" role="tablist" aria-label="Service categories">' + cats.map((c) => '<button class="chip' + (c === b.cat ? ' on' : '') + '" data-cat="' + h(c) + '">' + h(c === 'all' ? 'All' : c) + '</button>').join('') + '</div>'
    + '<div class="svc-grid">' + shown.map((i) => '<button class="svc" data-add="' + i.id + '"><span>' + h(i.name) + '</span><small>' + h(priceText(i)) + (i.duration_min ? ' · ' + i.duration_min + ' min' : '') + '</small></button>').join('')
    + (b.cat === 'Cards' || b.cat === 'all' ? b.products.map((p) => '<button class="svc" data-addp="' + p.id + '"><span>' + h(p.name) + '</span><small>Card · ' + rs(p.price_paise) + '</small></button>').join('') : '') + '</div><div id="bl-var"></div>'
    + '<details style="margin:10px 0"><summary class="small" style="cursor:pointer;min-height:44px;display:flex;align-items:center;gap:8px;color:var(--primary-ink);font-weight:600">' + ic('tag') + 'Offer code, discount or points</summary><div class="cols" style="margin-top:8px"><div class="field"><label for="oc">Offer code</label><input id="oc" value="' + h(b.offer_code) + '"></div><div class="field"><label for="rp">Redeem points</label><input id="rp" type="number" inputmode="numeric" min="0" value="' + (b.redeem_points || '') + '"></div><div class="field"><label for="dk">Discount</label><select id="dk"><option value="">None</option><option value="percent">Percent off</option><option value="flat">Rupees off</option></select></div><div class="field"><label for="dv">Discount value</label><input id="dv" type="number" inputmode="decimal" min="0"></div></div><div class="field"><label for="dr">Reason (owner sees this)</label><input id="dr" placeholder="e.g. regular customer"></div></details>'
    + '<div id="bl-pay"></div><div class="sticky-bar" style="bottom:0"><div class="grow"><div class="cap">Total</div><b class="money" id="bl-total" style="font-size:24px">' + rs(0) + '</b></div><button id="save" disabled>' + ic('check') + 'Save bill</button></div>';
  drawCustomerBox(); drawLines(); drawPay();
  $$('[data-cat]', el).forEach((x) => x.onclick = () => { b.cat = x.dataset.cat; drawBill(); });
  $$('[data-q]', el).forEach((x) => x.onclick = () => addItem(x.dataset.q));
  $$('[data-add]', el).forEach((x) => x.onclick = () => addItem(x.dataset.add));
  $$('[data-addp]', el).forEach((x) => x.onclick = () => { const p = b.products.find((y) => y.id === x.dataset.addp); b.lines.push({ product_id: p.id, label: p.name + ' (card)' }); drawLines(); });
  ['#oc', '#dk', '#dv', '#dr', '#rp'].forEach((sel) => $(sel, el).onchange = () => { b.offer_code = $('#oc', el).value; b.discount = $('#dk', el).value ? { kind: $('#dk', el).value, value: Number($('#dv', el).value || 0), reason: $('#dr', el).value || undefined } : null; b.redeem_points = Number($('#rp', el).value || 0); preview(); });
  $('#save', el).onclick = saveBill;
}
function drawCustomerBox() {
  const b = BILL, el = $('#bl-cust'); if (!el) return;
  if (b.customer) { el.innerHTML = '<div class="row-item">' + avatar(b.customer.name) + '<div class="grow"><div class="t">' + h(b.customer.name) + '</div><div class="s">' + h(b.customer.phone || 'No phone') + '</div></div>' + (b.booking_id ? '' : '<button class="ghost sm" id="bc-x">Change</button>') + '</div>'; if ($('#bc-x')) $('#bc-x').onclick = () => { b.customer = null; drawCustomerBox(); }; return; }
  el.innerHTML = '<div class="banner info">' + ic('info') + '<div class="grow">Walk-in customer. Add their number to give loyalty points and send the bill.</div><button class="sm soft" id="bc-add">' + ic('user-plus') + 'Add customer</button></div><div id="bc-box"></div>';
  $('#bc-add').onclick = () => { $('#bc-box').innerHTML = '<div class="field"><label for="bcq">Search customer</label><input id="bcq" autocomplete="off" placeholder="Name or phone"></div><div class="list" id="bcr"></div>'; $('#bcq').focus(); let t; $('#bcq').oninput = (e) => { clearTimeout(t); t = setTimeout(() => guard(async () => { const q = e.target.value.trim(); if (q.length < 2) return; const r = await api('GET', B('/customers?q=' + encodeURIComponent(q))); $('#bcr').innerHTML = r.map((x) => '<button data-id="' + x.id + '">' + avatar(x.name) + '<div class="grow"><div class="t">' + h(x.name) + '</div><div class="s">' + h(x.phone || '') + '</div></div></button>').join('') + '<button id="bcn"><span class="iconbox">' + ic('user-plus') + '</span><div class="grow t">New customer</div></button>'; $$('#bcr [data-id]').forEach((x) => x.onclick = async () => { b.customer = await api('GET', B('/customers/' + x.dataset.id)); drawCustomerBox(); preview(); }); $('#bcn').onclick = () => newCustomerSheet(/^[\d\s+-]+$/.test(q) ? { phone: q } : { name: q }, (n) => { b.customer = n; drawCustomerBox(); preview(); }); }), 200); }; };
}
function addItem(id) {
  const b = BILL; const it = flatItems(b.menu).find((i) => i.id === id);
  if (it.variants?.length) { const box = $('#bl-var'); box.innerHTML = card('<h4>' + h(it.name) + ': choose one</h4><div class="chips" style="flex-wrap:wrap">' + it.variants.map((v) => '<button class="chip" data-v="' + v.id + '">' + h(v.name) + ' · ' + rs(v.price_paise) + '</button>').join('') + '</div>', 'tint'); $$('[data-v]', box).forEach((x) => x.onclick = () => { const v = it.variants.find((y) => y.id === x.dataset.v); pushLine(it, v); box.innerHTML = ''; }); box.scrollIntoView({ block: 'nearest' }); return; }
  pushLine(it, null);
}
function pushLine(it, v) { BILL.lines.push({ item_id: it.id, variant_id: v?.id || null, staff_id: BILL.customer?.last_staff_id || null, label: it.name + (v ? ' – ' + v.name : ''), price_type: it.price_type }); drawLines(); }
function drawLines() {
  const b = BILL, el = $('#bl-lines'); if (!el) return;
  if (!b.lines.length) { el.innerHTML = empty('receipt', 'Nothing on the bill yet', 'Tap a service above to add it.'); $('#save').disabled = true; $('#bl-total').textContent = rs(0); $('#bl-pay').innerHTML = ''; return; }
  const nostaff = b.lines.filter((l) => !l.product_id && !l.staff_id).length;
  el.innerHTML = (nostaff ? '<p class="small" style="margin:0 0 6px">' + status('warn', nostaff + (nostaff > 1 ? ' services have' : ' service has') + ' no stylist yet') + ' <span class="muted">Choose who did the work so earnings are counted.</span></p>' : '') + b.lines.map((l, i) => '<div class="bill-line"><div><div class="t" style="font-weight:600">' + h(l.label || l.name || '') + '</div>' + (l.product_id ? '' : '<select data-st="' + i + '" aria-label="Stylist for ' + h(l.label || '') + '"><option value="">Stylist…</option>' + b.staff.map((s) => '<option value="' + s.id + '"' + (s.id === l.staff_id ? ' selected' : '') + '>' + h(s.name) + '</option>').join('') + '</select>') + '</div>'
    + '<div style="text-align:right"><div class="money" data-lp="' + i + '"></div><button class="ghost sm" data-rm="' + i + '" aria-label="Remove ' + h(l.label || '') + '">' + ic('trash-2') + 'Remove</button></div>' + (l.price_type === 'from' ? '<div class="field" style="grid-column:1/-1;margin:0"><label for="pr' + i + '">Final price (₹), this service is priced "from"</label><input id="pr' + i + '" data-pr="' + i + '" type="number" inputmode="decimal" value="' + (l.price_paise ? l.price_paise / 100 : '') + '"></div>' : '') + '</div>').join('') + '<div id="bl-pv"></div>';
  $$('[data-st]', el).forEach((x) => x.onchange = () => { b.lines[x.dataset.st].staff_id = x.value || null; preview(); });
  $$('[data-pr]', el).forEach((x) => x.onchange = () => { b.lines[x.dataset.pr].price_paise = Math.round(Number(x.value) * 100); preview(); });
  $$('[data-rm]', el).forEach((x) => x.onclick = () => { b.lines.splice(Number(x.dataset.rm), 1); drawLines(); });
  preview();
}
async function preview() {
  const b = BILL; if (!b?.lines.length) return; const el = $('#bl-pv'); if (!el) return;
  try {
    const p = await api('POST', B('/bills/preview'), payloadOf(false)); if (BILL !== b) return; b.total = p.total_paise; b.pv = p;
    p.lines.forEach((l, i) => { const t = $('[data-lp="' + i + '"]'); if (t) t.innerHTML = rs(l.net_paise) + (l.gross_paise !== l.net_paise ? '<div class="cap"><s>' + rs(l.gross_paise) + '</s></div>' : '') + (l.member_discount_paise ? '<div class="cap">' + status('ok', 'Member −' + rs(l.member_discount_paise)) + '</div>' : '') + (l.package_value_paise ? '<div class="cap">' + status('ok', 'From package') + '</div>' : '') + (l.benefit_free ? '<div class="cap">' + status('ok', 'Free benefit') + '</div>' : ''); });
    el.innerHTML = (p.tax_paise ? '<p class="small muted">Includes GST ' + rs(p.tax_paise) + '</p>' : '') + (p.points_earned ? '<p class="small">' + ic('star', 'sm') + ' Earns ' + p.points_earned + ' points</p>' : '') + (p.approval_required ? banner('warn', 'This discount needs the owner to approve. You can still save the bill.') : '');
    $('#bl-total').textContent = rs(p.total_paise); $('#save').disabled = false; drawPay();
  } catch (e) { el.innerHTML = '<p class="err" role="alert">' + h(e.message) + '</p>'; $('#save').disabled = true; }
}
function drawPay() {
  const b = BILL, el = $('#bl-pay'); if (!el || !b.lines.length) return;
  const modes = [['cash', 'Cash', 'banknote'], ['upi', 'UPI', 'smartphone'], ['card', 'Card', 'credit-card'], ['prepaid', 'Prepaid card', 'wallet'], ['other', 'Other', 'coins']];
  const paid = b.payments.reduce((a, p) => a + p.amount_paise, 0);
  el.innerHTML = '<h4 style="margin-top:12px">How is the customer paying?</h4><div class="paychips" role="radiogroup">' + modes.map((x) => '<button class="chip' + (!b.later && b.mode === x[0] && !b.split ? ' on' : '') + '" data-m="' + x[0] + '" role="radio" aria-checked="' + (!b.later && b.mode === x[0]) + '">' + ic(x[2], 'sm') + x[1] + '</button>').join('') + '<button class="chip' + (b.later ? ' on' : '') + '" data-later>' + ic('clock', 'sm') + 'Pay later</button></div>'
    + '<label class="check"><input type="checkbox" id="split"' + (b.split ? ' checked' : '') + '> Split between several modes</label>'
    + (b.split ? '<div class="bar"><select id="pm" style="max-width:150px" aria-label="Mode">' + modes.map((x) => '<option value="' + x[0] + '">' + x[1] + '</option>').join('') + '</select><input id="pa" type="number" inputmode="decimal" placeholder="Amount ₹" style="max-width:140px" aria-label="Amount" value="' + (Math.max(b.total - paid, 0) / 100 || '') + '"><button class="soft sm" id="padd">' + ic('plus', 'sm') + 'Add</button></div>' + (b.payments.length ? '<div class="row">' + b.payments.map((p, i) => '<span class="badge pri">' + h(p.mode) + ' ' + rs(p.amount_paise) + ' <button class="ghost sm" style="min-height:24px;padding:0" data-px="' + i + '" aria-label="Remove payment">' + ic('x', 'sm') + '</button></span>').join('') + '</div><p class="small ' + (paid === b.total ? 'muted' : 'err') + '">' + (paid === b.total ? 'Fully paid' : paid < b.total ? rs(b.total - paid) + ' still to pay (will stay pending)' : 'More than the total') + '</p>' : '') : '');
  $$('[data-m]', el).forEach((x) => x.onclick = () => { b.mode = x.dataset.m; b.later = false; b.split = false; try { localStorage.vsPayMode = b.mode; } catch { /* ignore */ } drawPay(); });
  $('[data-later]', el).onclick = () => { b.later = true; b.split = false; drawPay(); };
  $('#split', el).onchange = (e) => { b.split = e.target.checked; b.later = false; drawPay(); };
  if ($('#padd', el)) $('#padd', el).onclick = () => { const a = Math.round(Number($('#pa', el).value || 0) * 100); if (a <= 0) return toast('Enter the amount', { bad: true }); b.payments.push({ mode: $('#pm', el).value, amount_paise: a }); drawPay(); };
  $$('[data-px]', el).forEach((x) => x.onclick = () => { b.payments.splice(Number(x.dataset.px), 1); drawPay(); });
}
function saveBill() {
  const b = BILL; const btn = $('#save'); btn.disabled = true;
  guard(async () => {
    try {
      const o = await api('POST', B('/bills'), payloadOf(true)); b.sheet.body.innerHTML = '<div class="empty"><div class="iconbox" style="background:var(--ok-soft);color:var(--ok)">' + ic('circle-check') + '</div><h3>Bill #' + o.number + ' saved</h3><p class="money" style="font-size:28px;font-weight:700;color:var(--text)">' + rs(o.total_paise ?? b.total) + '</p>'
        + (o.approval_status === 'pending' ? banner('warn', 'The discount was sent to the owner for approval.') : '') + (o.due_paise ? banner('warn', rs(o.due_paise) + ' is pending. It shows in the Inbox until paid.') : '') + '<div class="stack"><button class="block" id="again">' + ic('receipt') + 'New bill</button><button class="soft block" id="done">Done</button></div></div>';
      $('#again').onclick = () => { b.sheet.close(); openBill(null); }; $('#done').onclick = () => b.sheet.close();
      CACHE.menu = null; refreshInbox(); if (CUR === 'counter') reload();
    } catch (e) { btn.disabled = false; throw e; }
  });
}

/* ================= Calendar ================= */
VIEWS.calendar = async (m, p) => {
  const d = p.d || today(); const cal = await api('GET', B('/calendar?date=' + d));
  const groups = new Map();
  for (const a of cal.appointments) { const g = groups.get(a.id) || { id: a.id, status: a.status, start: a.start_at, customer_id: a.customer_id, name: a.customer_name, services: [], staff: new Set(), staff_ids: new Set() }; g.services.push(a.item_name + (a.variant_name ? ' – ' + a.variant_name : '')); if (a.staff_name) g.staff.add(a.staff_name); if (a.staff_id) g.staff_ids.add(a.staff_id); groups.set(a.id, g); }
  const all = [...groups.values()].sort((a, b) => new Date(a.start) - new Date(b.start));
  const sel = p.s || 'all'; const shown = sel === 'all' ? all : all.filter((g) => g.staff_ids.has(sel));
  const apptCard = (g) => '<div class="slot ' + g.status + '"><div class="time">' + fmtTime(g.start) + '</div><div class="grow" style="flex:1 1 160px"><div class="t" style="font-weight:600">' + h(g.name || 'Walk-in') + '</div><div class="small muted">' + h(g.services.join(', ')) + (g.staff.size ? ' · ' + h([...g.staff].join(', ')) : '') + '</div></div>'
    + (g.status === 'confirmed' ? '<div class="bar acts"><button class="sm" data-arr="' + g.id + '">' + ic('check', 'sm') + 'Arrived</button><button class="sm soft" data-n="' + g.id + '" aria-label="Mark no-show">No-show</button><button class="ibtn sm" data-c="' + g.id + '" aria-label="Cancel appointment" style="min-height:36px;width:36px">' + ic('x', 'sm') + '</button></div>' : g.status === 'arrived' ? '<button class="sm" data-bill="' + g.id + '">' + ic('receipt', 'sm') + 'Bill</button>' : status(g.status === 'no_show' ? 'bad' : g.status === 'cancelled' ? 'warn' : 'ok', g.status.replace('_', '-'))) + '</div>';
  m.innerHTML = '<div class="daynav"><button class="ibtn" id="prev" aria-label="Previous day">' + ic('chevron-left') + '</button><div class="t"><label class="datebtn">' + ic('calendar-days', 'sm') + '<span>' + h(fmtDate(d)) + '</span><input id="cd" type="date" value="' + d + '" aria-label="Choose a date"></label></div><button class="ibtn" id="next" aria-label="Next day">' + ic('chevron-right') + '</button>' + (d !== today() ? '<button class="soft sm" id="tod">Today</button>' : '') + '<button id="nb" class="sm">' + ic('plus', 'sm') + 'Book</button></div>'
    + '<p class="small muted" style="margin:-4px 0 12px;text-align:center">' + h(fmtDate(d)) + ' · ' + (cal.hours ? 'Open ' + h(cal.hours.open) + ' – ' + h(cal.hours.close) : 'Closed this day') + ' · ' + all.length + ' appointment' + (all.length === 1 ? '' : 's') + '</p>'
    + (cal.requests.length ? banner('warn', '<b>' + cal.requests.length + ' booking request' + (cal.requests.length > 1 ? 's' : '') + ' need a time.</b> Choose a time and confirm.') + '<div class="stack">' + cal.requests.map((r) => card('<div class="row"><div class="grow"><div class="t" style="font-weight:600">' + h(r.customer_name || 'Customer') + '</div><div class="small muted">' + h(r.services || '') + ' · wants ' + h(slotText(r.requested_slot)) + '</div></div><button class="sm" data-rq="' + r.id + '">Confirm time</button></div>', 'flat')).join('') + '</div>' : '')
    + (cal.staff.length > 1 ? '<div class="chips"><button class="chip' + (sel === 'all' ? ' on' : '') + '" data-s="all">Everyone</button>' + cal.staff.map((s) => '<button class="chip' + (sel === s.id ? ' on' : '') + '" data-s="' + s.id + '">' + h(s.name) + '</button>').join('') + '</div>' : '')
    + (shown.length ? shown.map(apptCard).join('') : card(empty('calendar-days', cal.hours ? 'No appointments' : 'The salon is closed', cal.hours ? 'Nothing booked for this day yet.' : 'Pick another day.', cal.hours ? '<button id="nb2">' + ic('calendar-plus') + 'Book an appointment</button>' : '')));
  const nav = (n) => go('calendar?d=' + n + (sel !== 'all' ? '&s=' + sel : ''));
  $('#prev').onclick = () => nav(addDays(d, -1)); $('#next').onclick = () => nav(addDays(d, 1)); if ($('#tod')) $('#tod').onclick = () => nav(today()); $('#cd').onchange = (e) => e.target.value && nav(e.target.value);
  $('#nb').onclick = () => bookSheet(); if ($('#nb2')) $('#nb2').onclick = () => bookSheet();
  $$('[data-s]', m).forEach((b) => b.onclick = () => go('calendar?d=' + d + '&s=' + b.dataset.s));
  wireAppts(m, () => VIEWS.calendar(m, p));
  $$('[data-n]', m).forEach((b) => b.onclick = () => guard(async () => { await api('POST', B('/bookings/' + b.dataset.n + '/status'), { status: 'no_show' }); toast('Marked as no-show'); VIEWS.calendar(m, p); }));
  $$('[data-c]', m).forEach((b) => b.onclick = () => guard(async () => { const why = await ask({ title: 'Cancel this appointment?', text: 'The customer is not told automatically.', label: 'Reason', placeholder: 'e.g. customer called', ok: 'Cancel appointment', danger: true }); if (!why) return; await api('POST', B('/bookings/' + b.dataset.c + '/status'), { status: 'cancelled', reason: why }); toast('Appointment cancelled'); VIEWS.calendar(m, p); }));
  $$('[data-rq]', m).forEach((b) => b.onclick = () => guard(async () => confirmRequest(cal.requests.find((r) => r.id === b.dataset.rq), d, () => VIEWS.calendar(m, p))));
};
const slotText = (s) => { if (!s) return 'a time'; const bits = []; if (s.date) bits.push(fmtDate(s.date)); if (s.time) bits.push(s.time); else if (s.time_of_day) bits.push(s.time_of_day); return bits.join(', ') || 'a time'; };
async function confirmRequest(r, d, after) {
  let sug = []; try { sug = await api('GET', B('/bookings/' + r.id + '/suggest')); } catch { /* optional */ }
  const dflt = r.requested_slot?.date ? r.requested_slot.date + 'T' + (r.requested_slot.time || '11:00') : localInput(nextHalfHour());
  const s = sheet('Confirm ' + (r.customer_name || 'request'), '<p class="muted">' + h(r.services || '') + '. Wants ' + h(slotText(r.requested_slot)) + '.</p>' + (sug.length ? '<p class="cap">Free times nearby</p><div class="chips">' + sug.map((x) => '<button class="chip" data-t="' + h(x.start_at) + '">' + h(fmtDT(x.start_at)) + '</button>').join('') + '</div>' : '') + '<div class="field"><label for="rt">Time</label><input id="rt" type="datetime-local" value="' + dflt + '"></div><div class="bar end"><button class="block" id="rok">' + ic('check') + 'Confirm appointment</button></div>');
  $$('[data-t]', s.el).forEach((b) => b.onclick = () => { $('#rt', s.el).value = localInput(new Date(b.dataset.t)); $$('[data-t]', s.el).forEach((x) => x.classList.toggle('on', x === b)); });
  $('#rok', s.el).onclick = () => guard(async () => { await api('POST', B('/bookings/' + r.id + '/confirm'), { start_at: fromLocal($('#rt', s.el).value) }); s.close(); toast('Confirmed. The customer is notified on WhatsApp.'); after(); });
}

/* ================= Inbox ================= */
VIEWS.inbox = async (m) => {
  const ib = await api('GET', B('/inbox')); INBOX_N = ib.count; paintBadges();
  const sec = (icon, t, rows, f) => rows?.length ? card('<div class="page-title" style="margin:0 0 6px"><span class="iconbox">' + ic(icon) + '</span><h3 style="flex:1">' + t + '</h3><span class="badge pri">' + rows.length + '</span></div><div class="list">' + rows.map(f).join('') + '</div>') : '';
  const html = sec('calendar-plus', 'Booking requests', ib.booking_requests, (r) => '<div class="row-item"><div class="grow"><div class="t">' + h(r.name || r.customer_name || 'Customer') + '</div><div class="s">' + h(r.services || '') + ' · ' + h(slotText(r.requested_slot)) + '</div></div><a class="btn sm" href="#calendar">Choose time</a></div>')
    + sec('phone', 'Enquiries to call back', ib.leads, (l) => '<div class="row-item"><div class="grow"><div class="t">' + (l.stale ? status('bad', 'Late') + ' ' : '') + h(l.name || 'Enquiry') + '</div><div class="s">' + h(l.phone || '') + ' · ' + h(l.source) + '</div></div><button class="sm" data-lc="' + l.id + '">Called</button><button class="sm soft" data-ll="' + l.id + '">Lost</button></div>')
    + sec('calendar-check', 'Tomorrow, not confirmed yet', ib.tomorrow_unconfirmed, (r) => '<div class="row-item"><div class="grow"><div class="t">' + h(r.customer_name || r.name || 'Customer') + '</div><div class="s">' + fmtTime(r.start_at) + '</div></div></div>')
    + sec('triangle-alert', 'No-shows to follow up', ib.no_shows, (r) => '<div class="row-item"><div class="grow t">' + h(r.customer_name || '') + '</div></div>')
    + sec('message-circle', 'Complaints', ib.complaints, (k) => '<div class="row-item" style="align-items:flex-start"><div class="grow"><div class="t">' + h(k.customer_name || '') + '</div><div class="s">' + h(k.description) + '</div></div><button class="sm" data-rk="' + k.id + '">Resolve</button></div>')
    + sec('wallet', 'Payments pending', ib.pending_payments, (o) => '<div class="row-item"><div class="grow"><div class="t">' + h(o.customer_name || 'Walk-in') + '</div><div class="s">Bill #' + o.number + '</div></div><div class="v">' + rs(o.due_paise) + '</div></div>')
    + sec('credit-card', 'Cards expiring in 7 days', ib.expiring, (e) => '<div class="row-item"><div class="grow"><div class="t">' + h(e.customer_name) + '</div><div class="s">' + h(e.name) + '</div></div></div>')
    + sec('clock', 'Waiting for the owner', ib.bills_awaiting_owner, (o) => '<div class="row-item"><div class="grow"><div class="t">Bill #' + o.number + '</div><div class="s">Discount ' + rs(o.manual_discount_paise) + ' · ' + h(o.manual_discount_reason || '') + '</div></div></div>');
  m.innerHTML = (html || card(empty('circle-check', 'All caught up', 'Nothing needs follow-up right now. New requests, enquiries and complaints will show up here.')));
  $$('[data-lc]', m).forEach((b) => b.onclick = () => guard(async () => { await api('PATCH', B('/leads/' + b.dataset.lc), { status: 'contacted' }); toast('Marked as called'); VIEWS.inbox(m); }));
  $$('[data-ll]', m).forEach((b) => b.onclick = () => guard(async () => { const r = await ask({ title: 'Why was this enquiry lost?', label: 'Reason', placeholder: 'e.g. too expensive', ok: 'Mark as lost' }); if (r) { await api('PATCH', B('/leads/' + b.dataset.ll), { status: 'lost', lost_reason: r }); VIEWS.inbox(m); } }));
  $$('[data-rk]', m).forEach((b) => b.onclick = () => guard(async () => { const r = await ask({ title: 'Resolve this complaint', label: 'What was done?', placeholder: 'e.g. redid the service, offered a discount', type: 'textarea', ok: 'Resolve' }); if (r) { await api('PATCH', B('/complaints/' + b.dataset.rk), { status: 'resolved', resolution_note: r }); toast('Complaint resolved'); VIEWS.inbox(m); } }));
};

/* ================= Close the day ================= */
VIEWS.closing = async (m) => {
  const c = await api('GET', B('/closing')); const e = c.expected;
  const exp = e.by_mode.cash || 0;
  m.innerHTML = '<p class="muted" style="margin-top:0">' + h(fmtDate(e.date)) + '. Count the cash in the drawer and compare it with the bills.</p>'
    + '<div class="stats s3">' + stat('Bills today', e.bills) + stat('Cash expected', rs(e.by_mode.cash || 0), '', 'hero') + stat('UPI', rs(e.by_mode.upi || 0)) + stat('Card', rs(e.by_mode.card || 0)) + stat('Pending', rs(e.pending_paise || 0)) + '</div>'
    + (e.pending_paise ? banner('warn', rs(e.pending_paise) + ' of today\'s bills is still pending. Collect it before closing if you can.') : '')
    + (c.closing ? banner(c.closing.difference_paise ? 'warn' : 'ok', '<b>The day is closed.</b> Counted ' + rs(c.closing.counted_cash_paise) + (c.closing.difference_paise ? ', difference ' + rs(c.closing.difference_paise) + '. ' + h(c.closing.note || '') : ', everything matches.')) + (isOwner() ? '<button class="soft" id="reopen">' + ic('rotate-ccw') + 'Reopen the day</button>' : '')
      : card('<h3>Count the cash</h3><div class="field"><label for="cc">Cash in the drawer (₹)</label><input id="cc" type="number" inputmode="decimal" min="0" placeholder="0" style="font-size:24px;min-height:60px"></div><p id="cdiff" class="small muted">Enter the amount to see the difference.</p><div class="field" id="cnf" hidden><label for="cn">Why is it different?</label><input id="cn" placeholder="e.g. paid for tea, change given"></div><button class="block" id="cgo">' + ic('door-closed') + 'Close the day</button><p class="small muted" style="margin-top:8px">The owner gets a summary on WhatsApp.</p>'));
  const cc = $('#cc'); if (cc) cc.oninput = () => { const v = Math.round(Number(cc.value || 0) * 100), diff = v - exp; $('#cdiff').innerHTML = cc.value === '' ? 'Enter the amount to see the difference.' : diff === 0 ? status('ok', 'Matches the bills') : status('warn', (diff > 0 ? 'Extra ' : 'Short ') + rs(Math.abs(diff))); $('#cnf').hidden = diff === 0; };
  if ($('#cgo')) $('#cgo').onclick = () => guard(async () => { if ($('#cc').value === '') return toast('Enter the cash you counted', { bad: true }); await api('POST', B('/closing'), { counted_cash_paise: Math.round(Number($('#cc').value) * 100), note: $('#cn').value || null }); toast('Day closed. The owner has the summary.'); VIEWS.closing(m); });
  if ($('#reopen')) $('#reopen').onclick = () => guard(async () => { const r = await ask({ title: 'Reopen the day', label: 'Reason', ok: 'Reopen' }); if (r) { await api('POST', B('/closing/reopen'), { date: e.date, reason: r }); VIEWS.closing(m); } });
};

/* ================= Customers ================= */
VIEWS.customers = async (m) => {
  const [cm, list] = await Promise.all([can('dashboard.read') ? api('GET', B('/dashboard/customers')).catch(() => null) : null, api('GET', B('/customers?sort=recent&limit=40'))]);
  m.innerHTML = (cm ? '<div class="stats">' + stat('Customers', cm.total) + stat('Visited in 90 days', cm.active_90) + stat('Members', cm.members) + stat('Not seen for ' + cm.inactive_thresholds[0] + ' days', cm.inactive_1) + '</div>' : '')
    + '<div class="searchbox">' + ic('search') + '<label class="sr" for="q">Search customers</label><input id="q" type="search" placeholder="Search by name or phone" autocomplete="off"></div><div class="bar" style="margin-top:12px"><button id="newc" class="sm">' + ic('user-plus', 'sm') + 'New customer</button>' + (can('customers.write') ? '<button id="imp" class="soft sm">' + ic('upload', 'sm') + 'Import from file</button>' : '') + '</div>'
    + '<div id="cl"></div>';
  const draw = (rows) => { $('#cl').innerHTML = card(rows.length ? '<div class="list">' + rows.map((c) => '<button data-id="' + c.id + '">' + avatar(c.name) + '<div class="grow"><div class="t">' + h(c.name) + '</div><div class="s">' + h(c.phone || 'No phone') + (c.last_visit_at ? '</div><div class="s">Last visit ' + h(fmtDate(c.last_visit_at)) : '') + '</div></div>' + (c.badges || []).slice(0, 2).map(cbadge).join('') + (c.total_spent_paise ? '<div class="v">' + rs(c.total_spent_paise) + '</div>' : '') + '</button>').join('') + '</div>' : empty('users', 'No customers yet', 'Add your first customer, or import your contact list.', '<button id="newc2">' + ic('user-plus') + 'Add customer</button>')); $$('[data-id]', m).forEach((b) => b.onclick = () => openCustomer(b.dataset.id)); if ($('#newc2')) $('#newc2').onclick = () => newCustomerSheet(); };
  draw(list); let t;
  $('#q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => guard(async () => { const q = e.target.value.trim(); draw(q.length < 2 ? list : await api('GET', B('/customers?q=' + encodeURIComponent(q)))); }), 200); };
  $('#newc').onclick = () => newCustomerSheet();
  if ($('#imp')) $('#imp').onclick = () => importSheet();
};
function importSheet() {
  const s = sheet('Import customers', '<p class="muted">Upload a CSV, Excel or phone contacts (.vcf) file. Duplicates are skipped.</p><div class="field"><label for="imf">File</label><input id="imf" type="file" accept=".csv,.xlsx,.vcf"></div><button class="block" id="imgo">' + ic('upload') + 'Import</button><div id="imo"></div>');
  $('#imgo', s.el).onclick = () => guard(async () => { const f = $('#imf', s.el).files[0]; if (!f) return toast('Choose a file first', { bad: true }); const x = /\.xlsx$/i.test(f.name); const r = await api('POST', B('/customers/import'), { format: /\.vcf$/i.test(f.name) ? 'vcf' : x ? 'xlsx' : 'csv', content: x ? await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(f); }) : await f.text() }); $('#imo', s.el).innerHTML = banner('ok', 'Done. ' + h(JSON.stringify(r))); });
}
