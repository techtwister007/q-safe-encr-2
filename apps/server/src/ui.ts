import { Hono } from 'hono';
import { LOOK_JS } from './ui-look.ts';
import { WA_JS } from './ui-wa.ts';

/**
 * Minimal staff app (functional, intentionally plain: visual design comes later).
 * One page, vanilla JS, talks only to /api/v1 — the same API AI agents use.
 */
const CSS = `*{box-sizing:border-box}body{margin:0;font:15px/1.4 system-ui,sans-serif;background:#f6f6f6;color:#111}
header{display:flex;gap:6px;align-items:center;padding:8px;background:#222;color:#fff;flex-wrap:wrap}header a,header button{color:#fff;background:none;border:1px solid #fff4;padding:6px 10px;border-radius:6px;text-decoration:none;cursor:pointer}
header a.on{background:#fff;color:#222}main{padding:12px;max-width:1200px;margin:auto}.cols{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:800px){.cols{grid-template-columns:1fr}}
.box{background:#fff;border:1px solid #ddd;border-radius:8px;padding:12px;margin-bottom:12px}h2,h3{margin:.2em 0 .5em}input,select,textarea,button{font:inherit;padding:8px;border:1px solid #bbb;border-radius:6px}
button{background:#222;color:#fff;border:0;cursor:pointer}button.sec{background:#eee;color:#111}button.warn{background:#b42318}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:4px 0}
.list>div{padding:8px;border-bottom:1px solid #eee;cursor:pointer}.list>div:hover{background:#f3f3f3}.badge{display:inline-block;font-size:12px;padding:1px 6px;border-radius:10px;background:#eee;margin:1px}
.badge.warn{background:#fde68a}.badge.bad{background:#fecaca}.badge.good{background:#bbf7d0}table{width:100%;border-collapse:collapse}td,th{padding:4px 6px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}
.err{color:#b42318}.muted{color:#666}.kpi{display:inline-block;min-width:130px;margin:4px;padding:8px;background:#fafafa;border:1px solid #eee;border-radius:6px}.kpi b{display:block;font-size:1.3em}
pre{white-space:pre-wrap;background:#fafafa;padding:8px;border-radius:6px;max-height:400px;overflow:auto}#toast{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);background:#222;color:#fff;padding:10px 16px;border-radius:8px;display:none}`;

const JS = String.raw`
const $ = (s, el=document) => el.querySelector(s);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rs = (p) => p == null ? '' : '₹' + (p/100).toLocaleString('en-IN', {maximumFractionDigits: 2});
const today = () => new Date(Date.now() + 5.5*3600e3).toISOString().slice(0,10);
let ME = null, BIZ = null, AG = null, BILL = null;
function toast(m, bad){ const t=$('#toast'); t.textContent=m; t.style.background=bad?'#b42318':'#222'; t.style.display='block'; clearTimeout(t._t); t._t=setTimeout(()=>t.style.display='none', 3500); }
async function api(method, path, body, opts={}){
  const r = await fetch('/api/v1'+path, {method, headers:{'content-type':'application/json'}, body: body===undefined?undefined:JSON.stringify(body), credentials:'same-origin'});
  const j = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) { if (r.status===401 && !opts.quiet) return showLogin(); const e = new Error(j?.error?.message || r.statusText); e.status=r.status; e.body=j; throw e; }
  return j;
}
const B = (p='') => '/businesses/'+BIZ.id+p;
const can = (perm) => !BIZ || BIZ.permissions?.includes('*') || BIZ.permissions?.includes(perm);
async function guard(fn){ try { await fn(); } catch(e){ if (e.status===409 && e.body?.error?.details?.existing_id) return toast(e.message, true); toast(e.message || String(e), true); } }

async function boot(){
  try { ME = await api('GET','/me', undefined, {quiet:true}); } catch { return showLogin(); }
  if (!ME) return;
  const bid = localStorage.vsBiz; BIZ = ME.businesses.find(b=>b.id===bid) || ME.businesses[0] || null; AG = ME.agencies[0] || null;
  nav();
  const tab = location.hash.slice(1) || (BIZ ? (BIZ.role==='owner' ? 'owner' : 'counter') : 'agency');
  show(tab);
}
function showLogin(){
  document.body.innerHTML = '<main style="max-width:360px"><div class="box"><h2>VectorScale</h2><form id="lf"><p><input name="email" placeholder="Email" style="width:100%" autocomplete="username"></p><p><input name="password" type="password" placeholder="Password" style="width:100%" autocomplete="current-password"></p><button>Log in</button> <span class="err" id="le"></span></form></div></main><div id="toast"></div>';
  $('#lf').onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target); try { await api('POST','/auth/login',{email:f.get('email'), password:f.get('password')}); location.hash=''; location.reload(); } catch(err){ $('#le').textContent = err.message; } };
}
function nav(){
  const tabs = [['counter','Counter',BIZ],['calendar','Calendar',BIZ],['inbox','Inbox',BIZ],['chats','WhatsApp',BIZ&&can('inbox.read')],['calls','To call',BIZ&&can('inbox.read')],['closing','Close day',BIZ&&can('closing.write')],['owner','Owner',BIZ&&can('dashboard.read')],['growth','Growth',BIZ&&can('campaigns.read')],['setup','Setup',BIZ&&can('catalogue.write')],['site','Website',BIZ&&can('site.write')],['look','Customer app',BIZ&&can('site.write')],['wa','WA settings',BIZ&&can('flags.write_owner')],['sim','Simulator',BIZ&&can('outbox.read')],['intake','Intake',BIZ&&can('business.settings')],['agency','Control Centre',AG],['ops','Ops queue',AG]].filter(t=>t[2]);
  document.body.innerHTML = '<header>' + (ME.businesses.length>1 ? '<select id="bizsel">'+ME.businesses.map(b=>'<option value="'+b.id+'"'+(BIZ&&b.id===BIZ.id?' selected':'')+'>'+h(b.name)+'</option>').join('')+'</select>' : '<b>'+h(BIZ?.name||'VectorScale')+'</b>')
    + tabs.map(t=>'<a href="#'+t[0]+'" data-t="'+t[0]+'">'+t[1]+'</a>').join('') + '<span style="flex:1"></span>'+(BIZ?'<button id="pinsw">Switch user</button>':'')+'<span>'+h(ME.actor.name)+'</span><button id="lo">Log out</button></header><main id="m"></main><div id="toast"></div>';
  $('#lo').onclick = async()=>{ await api('POST','/auth/logout',{}); location.reload(); };
  if ($('#bizsel')) $('#bizsel').onchange = (e)=>{ localStorage.vsBiz = e.target.value; location.reload(); };
  if ($('#pinsw')) $('#pinsw').onclick = pinSwitch;
  window.onhashchange = () => show(location.hash.slice(1));
}
function show(tab){ document.querySelectorAll('header a').forEach(a=>a.classList.toggle('on', a.dataset.t===tab)); const v = VIEWS[tab]; if (v) guard(()=>v($('#m'))); }

async function pinSwitch(){
  const ms = await api('GET', B('/pin-members'));
  $('#m').innerHTML = '<div class="box"><h2>Who is using the counter?</h2><div class="row">'+ms.map(m=>'<button class="sec" data-id="'+m.id+'">'+h(m.name)+'</button>').join('')+'</div><p><input id="pin" type="password" inputmode="numeric" maxlength="6" placeholder="PIN"></p></div>';
  let sel=null; $('#m').querySelectorAll('[data-id]').forEach(b=>b.onclick=()=>{ sel=b.dataset.id; $('#pin').focus(); });
  $('#pin').oninput = async (e)=>{ if (sel && e.target.value.length>=4) { try { await api('POST','/auth/pin',{business_id:BIZ.id, member_id:sel, pin:e.target.value}); location.reload(); } catch(err){ if (e.target.value.length>=6) { toast(err.message,true); e.target.value=''; } } } };
}

// ───────── Counter: search → customer sheet → bill drawer ─────────
const VIEWS = {};
VIEWS.counter = async (m) => {
  m.innerHTML = '<div class="cols"><div><div class="box"><div class="row"><input id="q" placeholder="Name or last 4 digits" style="flex:1" autofocus><button id="newc" class="sec">+ New</button><button id="walk" class="sec">Walk-in bill</button></div><div id="res" class="list"></div></div><div id="sheet"></div></div><div id="bill"></div></div>';
  let t; $('#q').oninput = (e)=>{ clearTimeout(t); t=setTimeout(()=>guard(async()=>{ const q=e.target.value.trim(); if(!q) return $('#res').innerHTML=''; const r = await api('GET', B('/customers?q='+encodeURIComponent(q))); $('#res').innerHTML = r.map(c=>'<div data-id="'+c.id+'"><b>'+h(c.name)+'</b> <span class="muted">'+h(c.phone||'')+'</span> '+(c.badges||[]).map(badge).join('')+'</div>').join('') || '<div class="muted">No match. Press + New.</div>'; $('#res').querySelectorAll('[data-id]').forEach(d=>d.onclick=()=>openCustomer(d.dataset.id)); }),200); };
  $('#newc').onclick = newCustomer; $('#walk').onclick = ()=>openBill(null);
  renderBill();
};
function badge(b){ return '<span class="badge '+(b.tone||'')+'" title="'+h(b.detail||'')+'">'+h(b.label)+'</span>'; }
function newCustomer(){
  $('#sheet').innerHTML = '<div class="box"><h3>New customer</h3><form id="nc"><div class="row"><input name="name" placeholder="Name" required><input name="phone" placeholder="Mobile"></div><div class="row"><label>Birthday <input name="birthday" type="date"></label><label><input type="checkbox" name="consent"> OK to send offers on WhatsApp</label></div><button>Save</button></form></div>';
  $('#nc').onsubmit = (e)=>{ e.preventDefault(); guard(async()=>{ const f=new FormData(e.target); const body={name:f.get('name'), phone:f.get('phone')||null, birthday:f.get('birthday')||null, consent: f.get('consent')?'opted_in':'unknown'};
    try { const c = await api('POST', B('/customers'), body); openCustomer(c.id); }
    catch(err){ if (err.status===409 && err.body.error.details?.existing_id) { if (confirm(err.message+'\nOpen existing? (Cancel = create a new family member with this number)')) openCustomer(err.body.error.details.existing_id); else { const c = await api('POST', B('/customers'), {...body, force:true}); openCustomer(c.id); } } else throw err; } }); };
}
async function openCustomer(id){
  const c = await api('GET', B('/customers/'+id));
  const bal = c.balances;
  $('#sheet').innerHTML = '<div class="box"><div class="row"><h3 style="margin:0">'+h(c.name)+'</h3><span class="muted">'+h(c.phone||'')+'</span>'+c.badges.map(badge).join('')+'</div>'
    + '<div><span class="kpi">Visits<b>'+c.visits_count+'</b></span><span class="kpi">Spent<b>'+rs(c.total_spent_paise)+'</b></span>'+(bal.prepaid_paise?'<span class="kpi">Prepaid<b>'+rs(bal.prepaid_paise)+'</b></span>':'')+(bal.points?'<span class="kpi">Points<b>'+bal.points+'</b><small>worth '+rs(bal.points_value_paise||0)+(bal.points_expiring_30d?' · '+bal.points_expiring_30d+' expire soon':'')+'</small></span>':'')+(bal.stamps?'<span class="kpi">Stamps<b>'+bal.stamps+'</b></span>':'')+'</div>'
    + (bal.entitlements||[]).map(e=>'<div class="badge good">'+h(e.name)+(e.prepaid_paise?' '+rs(e.prepaid_paise):'')+((e.sessions||[]).map(s=>' · '+h(s.name)+' '+s.left).join(''))+'</div>').join('')
    + '<div class="row"><button id="cb">Bill</button><button class="sec" id="ck">Book</button><button class="sec" data-l="review">Send review link</button><button class="sec" data-l="card">Send card</button>'+(c.whatsapp_consent!=='opted_in'?'<button class="sec" id="optin">Opt-in WhatsApp</button>':'')+'</div>'
    + (c.family?.length?'<p class="muted">Family: '+c.family.map(f=>h(f.name)).join(', ')+'</p>':'')
    + (c.upcoming?.length?'<p>Upcoming: '+c.upcoming.map(u=>h(new Date(u.start_at||u.created_at).toLocaleString('en-IN'))).join(', ')+'</p>':'')
    + '<h4>History</h4><table>'+(c.history||[]).map(o=>'<tr><td>#'+o.number+'</td><td>'+h(new Date(o.created_at).toLocaleDateString('en-IN'))+'</td><td>'+h(o.items||'')+'</td><td>'+rs(o.total_paise)+(o.due_paise?' <span class="badge bad">due '+rs(o.due_paise)+'</span>':'')+'</td></tr>').join('')+'</table>'
    + (c.notes?'<p class="muted">Note: '+h(c.notes)+'</p>':'')+'</div>';
  $('#cb').onclick = ()=>openBill(c);
  $('#ck').onclick = ()=>quickBook(c);
  $('#sheet').querySelectorAll('[data-l]').forEach(b=>b.onclick=()=>guard(async()=>{ const r = await api('POST', B('/customers/'+id+'/send-link'), {kind:b.dataset.l}); toast(r.queued?'Queued on WhatsApp':'Not sent: '+r.reason); }));
  if ($('#optin')) $('#optin').onclick = ()=>guard(async()=>{ await api('POST', B('/customers/'+id+'/consent'), {status:'opted_in', source:'counter'}); openCustomer(id); });
}
async function quickBook(c){
  const menu = await api('GET', B('/menu')), staff = await api('GET', B('/staff'));
  $('#sheet').innerHTML += '<div class="box"><h3>Book '+h(c.name)+'</h3><div class="row"><select id="bi">'+itemOptions(menu)+'</select><select id="bs"><option value="">Any stylist</option>'+staff.map(s=>'<option value="'+s.id+'">'+h(s.name)+'</option>').join('')+'</select><input id="bt" type="datetime-local"><button id="bgo">Save</button></div></div>';
  $('#bgo').onclick = ()=>guard(async()=>{ const [item_id, variant_id] = $('#bi').value.split(':'); const r = await api('POST', B('/bookings'), {customer_id:c.id, start_at:new Date($('#bt').value).toISOString(), lines:[{item_id, variant_id:variant_id||null, staff_id:$('#bs').value||null}]}); toast('Booked'+(r.warnings?.length?' — '+r.warnings.join('; '):'')); openCustomer(c.id); });
}
function itemOptions(menu){ return menu.categories.map(cat=>'<optgroup label="'+h(cat.name)+'">'+cat.items.flatMap(i=> i.variants?.length ? i.variants.map(v=>'<option value="'+i.id+':'+v.id+'">'+h(i.name)+' – '+h(v.name)+' '+rs(v.price_paise)+'</option>') : ['<option value="'+i.id+':">'+h(i.name)+' '+rs(i.price_paise)+(i.price_type==='from'?'+':'')+'</option>']).join('')+'</optgroup>').join(''); }

async function openBill(c, booking){
  BILL = { customer: c, lines: [], payments: [], discount: null, offer_code: '', redeem_points: 0, booking_id: booking?.id || null };
  if (booking) BILL.lines = (await api('GET', B('/bookings/'+booking.id+'/bill-draft'))).lines;
  BILL.menu = await api('GET', B('/menu')); BILL.staff = await api('GET', B('/staff')); BILL.products = await api('GET', B('/products')); BILL.frequent = await api('GET', B('/items/frequent'));
  renderBill();
}
async function renderBill(){
  const el = $('#bill'); if (!el) return; if (!BILL) { el.innerHTML = ''; return; }
  const staffSel = (v) => '<option value="">—</option>'+BILL.staff.map(s=>'<option value="'+s.id+'"'+(s.id===v?' selected':'')+'>'+h(s.name)+'</option>').join('');
  el.innerHTML = '<div class="box"><h3>Bill '+(BILL.customer?'for '+h(BILL.customer.name):'(walk-in)')+'</h3>'
    + '<div class="row">'+BILL.frequent.map(i=>'<button class="sec" data-q="'+i.id+'">'+h(i.name)+'</button>').join('')+'</div>'
    + '<div class="row"><select id="add">'+itemOptions(BILL.menu)+'<optgroup label="Cards">'+BILL.products.map(p=>'<option value="p:'+p.id+'">'+h(p.name)+' '+rs(p.price_paise)+'</option>').join('')+'</optgroup></select><button id="addb" class="sec">Add</button></div>'
    + '<table>'+BILL.lines.map((l,i)=>'<tr><td>'+h(l.label||l.name||'')+'</td><td>'+(l.product_id?'':'<select data-st="'+i+'">'+staffSel(l.staff_id)+'</select>')+'</td><td>'+(l.price_type==='from'?'<input data-pr="'+i+'" style="width:90px" placeholder="₹" value="'+(l.price_paise?l.price_paise/100:'')+'">':'')+'</td><td><button class="sec" data-rm="'+i+'">✕</button></td></tr>').join('')+'</table>'
    + '<div class="row"><input id="oc" placeholder="Offer code" value="'+h(BILL.offer_code)+'" style="width:110px"><select id="dk"><option value="">No discount</option><option value="percent">% off</option><option value="flat">₹ off</option></select><input id="dv" style="width:70px" placeholder="value"><input id="dr" placeholder="reason" style="width:120px"><input id="rp" placeholder="redeem pts" style="width:100px" value="'+(BILL.redeem_points||'')+'"></div>'
    + '<div id="pv"></div><div class="row"><select id="pm"><option>cash</option><option>upi</option><option>card</option><option>prepaid</option><option>other</option></select><input id="pa" placeholder="Amount ₹" style="width:110px"><button class="sec" id="padd">+ Payment</button><span id="pays"></span></div>'
    + '<div class="row"><button id="save">Save bill</button><button class="sec" id="clr">Clear</button></div></div>';
  const addLine = (val) => { if (val.startsWith('p:')) { const p = BILL.products.find(x=>x.id===val.slice(2)); BILL.lines.push({product_id:p.id, label:p.name}); } else { const [item_id, variant_id] = val.split(':'); const it = BILL.menu.categories.flatMap(c=>c.items).find(i=>i.id===item_id); const v = it.variants?.find(v=>v.id===variant_id); BILL.lines.push({item_id, variant_id: variant_id||null, staff_id: BILL.customer?.last_staff_id||null, label: it.name+(v?' – '+v.name:''), price_type: it.price_type}); } renderBill(); };
  $('#addb').onclick = ()=>addLine($('#add').value);
  el.querySelectorAll('[data-q]').forEach(b=>b.onclick=()=>{ const it = BILL.menu.categories.flatMap(c=>c.items).find(i=>i.id===b.dataset.q); if (it.variants?.length) { $('#add').value = it.id+':'+it.variants[0].id; toast('Choose the option, then Add'); } else addLine(it.id+':'); });
  el.querySelectorAll('[data-st]').forEach(s=>s.onchange=()=>{ BILL.lines[s.dataset.st].staff_id = s.value||null; preview(); });
  el.querySelectorAll('[data-pr]').forEach(s=>s.onchange=()=>{ BILL.lines[s.dataset.pr].price_paise = Math.round(Number(s.value)*100); preview(); });
  el.querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{ BILL.lines.splice(Number(b.dataset.rm),1); renderBill(); });
  ['#oc','#dk','#dv','#dr','#rp'].forEach(s=>$(s).onchange=()=>{ BILL.offer_code=$('#oc').value; BILL.discount=$('#dk').value?{kind:$('#dk').value, value:Number($('#dv').value||0), reason:$('#dr').value||undefined}:null; BILL.redeem_points=Number($('#rp').value||0); preview(); });
  $('#padd').onclick = ()=>{ BILL.payments.push({mode:$('#pm').value, amount_paise: Math.round(Number($('#pa').value||0)*100)}); $('#pa').value=''; paysText(); };
  $('#clr').onclick = ()=>{ BILL=null; renderBill(); };
  $('#save').onclick = ()=>guard(async()=>{ const o = await api('POST', B('/bills'), payload(true)); toast('Bill #'+o.number+' saved'+(o.approval_status==='pending'?' — discount sent to owner for approval':'')+(o.due_paise?' — pending '+rs(o.due_paise):'')); const c = BILL.customer; BILL=null; renderBill(); if (c) openCustomer(c.id); });
  paysText(); preview();
}
function payload(withPay){ return { customer_id: BILL.customer?.id||null, booking_id: BILL.booking_id, lines: BILL.lines.map(l=>({item_id:l.item_id, variant_id:l.variant_id, product_id:l.product_id, staff_id:l.staff_id||null, price_paise:l.price_paise||null, addon_ids:l.addon_ids})), offer_code: BILL.offer_code||null, discount: BILL.discount, redeem_points: BILL.redeem_points||undefined, payments: withPay ? BILL.payments : undefined }; }
function paysText(){ $('#pays').innerHTML = BILL.payments.map((p,i)=>'<span class="badge">'+h(p.mode)+' '+rs(p.amount_paise)+'</span>').join(''); }
async function preview(){ if (!BILL?.lines.length) return $('#pv').innerHTML=''; try { const p = await api('POST', B('/bills/preview'), payload(false)); BILL.total = p.total_paise;
  $('#pv').innerHTML = '<table>'+p.lines.map(l=>'<tr><td>'+h(l.name)+'</td><td>'+rs(l.gross_paise)+'</td><td>'+(l.member_discount_paise?'member −'+rs(l.member_discount_paise):'')+(l.package_value_paise?' package':'')+(l.benefit_free?' free benefit':'')+'</td><td>'+rs(l.net_paise)+'</td></tr>').join('')+'</table><p><b>Total '+rs(p.total_paise)+'</b> '+(p.tax_paise?'(GST '+rs(p.tax_paise)+')':'')+(p.points_earned?' · earns '+p.points_earned+' pts':'')+(p.approval_required?' <span class="badge warn">needs owner approval</span>':'')+'</p>';
  if (!BILL.payments.length) $('#pa').value = p.total_paise/100; } catch(e){ $('#pv').innerHTML = '<p class="err">'+h(e.message)+'</p>'; } }

// ───────── Calendar, inbox, closing ─────────
VIEWS.calendar = async (m) => {
  const d = (location.hash.split('?d=')[1]) || today();
  const cal = await api('GET', B('/calendar?date='+d));
  m.innerHTML = '<div class="box"><div class="row"><input type="date" id="cd" value="'+d+'"><span class="muted">'+(cal.hours?cal.hours.open+'–'+cal.hours.close:'Closed')+'</span></div></div>'
    + (cal.requests.length?'<div class="box"><h3>Requests</h3>'+cal.requests.map(r=>'<div class="row"><b>'+h(r.customer_name)+'</b> '+h(JSON.stringify(r.requested_slot))+' <input type="datetime-local" data-t="'+r.id+'"><button data-c="'+r.id+'">Confirm</button></div>').join('')+'</div>':'')
    + '<div class="cols">'+cal.by_staff.filter(s=>s.items.length||s.staff_id).map(s=>'<div class="box"><h3>'+h(s.staff_name)+'</h3>'+s.items.map(a=>'<div class="row"><b>'+h(new Date(a.start_at).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}))+'</b> '+h(a.customer_name||'')+' · '+h(a.item_name||'')+' <span class="badge">'+h(a.status)+'</span>'+(a.status==='confirmed'?'<button class="sec" data-a="'+a.booking_id+'">Arrived</button><button class="sec" data-n="'+a.booking_id+'">No-show</button>':'')+(a.status==='arrived'?'<button data-b="'+a.booking_id+'">Bill</button>':'')+'</div>').join('')+'</div>').join('')+'</div>';
  $('#cd').onchange = (e)=>{ location.hash = 'calendar?d='+e.target.value; };
  m.querySelectorAll('[data-c]').forEach(b=>b.onclick=()=>guard(async()=>{ const t = m.querySelector('[data-t="'+b.dataset.c+'"]').value; await api('POST', B('/bookings/'+b.dataset.c+'/confirm'), {start_at:new Date(t).toISOString()}); VIEWS.calendar(m); }));
  m.querySelectorAll('[data-a]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('POST', B('/bookings/'+b.dataset.a+'/status'), {status:'arrived'}); VIEWS.calendar(m); }));
  m.querySelectorAll('[data-n]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('POST', B('/bookings/'+b.dataset.n+'/status'), {status:'no_show'}); VIEWS.calendar(m); }));
  m.querySelectorAll('[data-b]').forEach(b=>b.onclick=()=>guard(async()=>{ const bk = await api('GET', B('/bookings/'+b.dataset.b)); location.hash='counter'; await VIEWS.counter($('#m')); const c = bk.customer_id ? await api('GET', B('/customers/'+bk.customer_id)) : null; if (c) openCustomer(c.id); openBill(c, bk); }));
};
VIEWS.inbox = async (m) => {
  const ib = await api('GET', B('/inbox'));
  const sec = (t, rows, f) => rows?.length ? '<div class="box"><h3>'+t+' ('+rows.length+')</h3>'+rows.map(f).join('')+'</div>' : '';
  m.innerHTML = '<h2>Inbox ('+ib.count+')</h2>'
    + sec('Booking requests', ib.booking_requests, r=>'<div class="row">'+h(r.name||r.customer_name)+' · '+h(r.services||'')+' · '+h(JSON.stringify(r.requested_slot))+' <a href="#calendar">open calendar</a></div>')
    + sec('Enquiries', ib.leads, l=>'<div class="row">'+(l.stale?'<span class="badge bad">late</span>':'')+h(l.name||'')+' '+h(l.phone||'')+' · '+h(l.source)+' <button class="sec" data-lc="'+l.id+'">Contacted</button><button class="sec" data-ll="'+l.id+'">Lost</button></div>')
    + sec('Tomorrow not confirmed', ib.tomorrow_unconfirmed, r=>'<div>'+h(r.customer_name||'')+' '+h(new Date(r.start_at).toLocaleTimeString('en-IN'))+'</div>')
    + sec('No-shows to follow up', ib.no_shows, r=>'<div>'+h(r.customer_name||'')+'</div>')
    + sec('Complaints', ib.complaints, k=>'<div class="row">'+h(k.customer_name||'')+': '+h(k.description)+' <input placeholder="resolution" data-rn="'+k.id+'"><button data-rk="'+k.id+'">Resolve</button></div>')
    + sec('Pending payments', ib.pending_payments, o=>'<div>#'+o.number+' '+h(o.customer_name||'')+' '+rs(o.due_paise)+'</div>')
    + sec('Cards expiring in 7 days', ib.expiring, e=>'<div>'+h(e.customer_name)+' · '+h(e.name)+'</div>')
    + sec('Bills awaiting owner', ib.bills_awaiting_owner, o=>'<div>#'+o.number+' '+rs(o.manual_discount_paise)+' discount ('+h(o.manual_discount_reason||'')+')</div>');
  m.querySelectorAll('[data-lc]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('PATCH', B('/leads/'+b.dataset.lc), {status:'contacted'}); VIEWS.inbox(m); }));
  m.querySelectorAll('[data-ll]').forEach(b=>b.onclick=()=>guard(async()=>{ const r = prompt('Why lost?'); if (r) { await api('PATCH', B('/leads/'+b.dataset.ll), {status:'lost', lost_reason:r}); VIEWS.inbox(m); } }));
  m.querySelectorAll('[data-rk]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('PATCH', B('/complaints/'+b.dataset.rk), {status:'resolved', resolution_note: m.querySelector('[data-rn="'+b.dataset.rk+'"]').value}); VIEWS.inbox(m); }));
};
VIEWS.closing = async (m) => {
  const c = await api('GET', B('/closing'));
  const e = c.expected;
  m.innerHTML = '<div class="box"><h2>Close the day '+h(e.date)+'</h2><div><span class="kpi">Cash expected<b>'+rs(e.by_mode.cash)+'</b></span><span class="kpi">UPI<b>'+rs(e.by_mode.upi)+'</b></span><span class="kpi">Card<b>'+rs(e.by_mode.card)+'</b></span><span class="kpi">Bills<b>'+e.bills+'</b></span><span class="kpi">Pending<b>'+rs(e.pending_paise)+'</b></span></div>'
    + (c.closing ? '<p>Closed. Counted '+rs(c.closing.counted_cash_paise)+', difference '+rs(c.closing.difference_paise)+' '+h(c.closing.note||'')+'</p>' : '<div class="row"><input id="cc" placeholder="Cash counted ₹"><input id="cn" placeholder="Note (if different)"><button id="cgo">Close day</button></div>')+'</div>';
  if ($('#cgo')) $('#cgo').onclick = ()=>guard(async()=>{ await api('POST', B('/closing'), {counted_cash_paise: Math.round(Number($('#cc').value)*100), note: $('#cn').value||null}); toast('Day closed — owner gets the summary'); VIEWS.closing(m); });
};

// ───────── Owner ─────────
VIEWS.owner = async (m) => {
  const t = await api('GET', B('/dashboard/today'));
  const ap = await api('GET', '/approvals?business_id='+BIZ.id+'&status=pending');
  const from = today().slice(0,8)+'01';
  const ins = await api('GET', B('/dashboard/insights?from='+from+'&to='+today()));
  const cm = await api('GET', B('/dashboard/customers'));
  m.innerHTML = '<div class="box"><h2>Today</h2><span class="kpi">Sales<b>'+rs(t.sales)+'</b>'+(t.vs_usual_percent!=null?(t.vs_usual_percent>=0?'+':'')+t.vs_usual_percent+'% vs usual':'')+'</span><span class="kpi">Collected<b>'+rs(t.collected_paise)+'</b></span><span class="kpi">Bills<b>'+t.bills+'</b></span><span class="kpi">New customers<b>'+t.new_customers+'</b></span><span class="kpi">Avg bill<b>'+rs(t.avg_bill_paise)+'</b></span><span class="kpi">Pending<b>'+rs(t.due)+'</b></span>'
    + '<table><tr><th>Stylist</th><th>Services</th><th>Revenue</th><th>Commission</th></tr>'+t.by_staff.map(s=>'<tr><td>'+h(s.name)+'</td><td>'+s.services+'</td><td>'+rs(s.revenue_paise)+'</td><td>'+rs(s.commission_paise)+'</td></tr>').join('')+'</table>'
    + (t.closing?'<p>Closing: difference '+rs(t.closing.difference_paise)+' '+h(t.closing.note||'')+'</p>':'<p class="muted">Day not closed yet</p>')+'</div>'
    + '<div class="box"><h2>Approvals ('+ap.length+')</h2>'+ap.map(a=>'<div class="row">'+h(a.summary)+' <span class="muted">by '+h(a.requested_by?.name)+'</span>'+(a.can_decide?'<button data-ok="'+a.id+'">Approve</button><button class="warn" data-no="'+a.id+'">Reject</button>':'')+'</div>').join('')+'</div>'
    + '<div class="box"><h2>This month</h2><span class="kpi">Sales<b>'+rs(ins.sales)+'</b></span><span class="kpi">Service revenue<b>'+rs(ins.service_revenue_paise)+'</b></span><span class="kpi">Cards sold<b>'+rs(ins.cards_sold_paise)+'</b></span><span class="kpi">Repeat rate<b>'+ins.repeat_rate_percent+'%</b></span><span class="kpi">Prepaid owed<b>'+rs(ins.prepaid.prepaid_outstanding_paise)+'</b></span>'
    + '<h4>Discounts</h4>'+ins.discounts.map(d=>'<div>'+h(d.reason)+': '+d.n+' bills, '+rs(d.amount)+'</div>').join('')+'</div>'
    + '<div class="box"><h2>Customers</h2><span class="kpi">Total<b>'+cm.total+'</b></span><span class="kpi">Active 90d<b>'+cm.active_90+'</b></span><span class="kpi">Members<b>'+cm.members+'</b></span><span class="kpi">Inactive '+cm.inactive_thresholds[0]+'d<b>'+cm.inactive_1+'</b></span></div>';
  m.querySelectorAll('[data-ok]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('POST','/approvals/'+b.dataset.ok+'/decide',{decision:'approve'}); VIEWS.owner(m); }));
  m.querySelectorAll('[data-no]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('POST','/approvals/'+b.dataset.no+'/decide',{decision:'reject', note: prompt('Reason?')||undefined}); VIEWS.owner(m); }));
};
VIEWS.growth = async (m) => {
  const from = new Date(Date.now()-30*864e5).toISOString().slice(0,10);
  const g = await api('GET', B('/dashboard/growth?from='+from+'&to='+today()));
  const camps = await api('GET', B('/campaigns'));
  const reps = await api('GET', B('/reports')).catch(()=>[]);
  m.innerHTML = '<div class="box"><h2>Last 30 days</h2>'+(g.reputation?'<span class="kpi">Google<b>'+g.reputation.rating+'★ ('+g.reputation.reviews+')</b>'+(g.reputation.new_reviews!=null?'+'+g.reputation.new_reviews+' reviews':'')+'</span>':'')+'<span class="kpi">Came back after reminders<b>'+g.returned_after_reminders.customers+'</b>'+rs(g.returned_after_reminders.revenue_paise)+'</span><span class="kpi">Messages sent<b>'+g.messages_sent_total+'</b></span><span class="kpi">Card taps<b>'+g.taps.reduce((a,t)=>a+t.opens,0)+'</b></span><span class="kpi">Leads<b>'+g.leads.reduce((a,l)=>a+l.n,0)+'</b></span></div>'
    + '<div class="box"><h2>Campaigns</h2><div class="row"><input id="cnm" placeholder="Name"><select id="cseg"><option value="all_opted_in">Everyone opted in</option><option value="inactive">Not visited 60 days</option><option value="due_for_revisit">Due for revisit</option><option value="top_spenders">Top spenders</option><option value="members_expiring">Cards expiring</option><option value="birthdays_week">Birthdays this week</option></select><input id="cmsg" placeholder="Message" style="flex:1"><button id="cprev" class="sec">Preview</button><button id="cgo">Create & send</button></div><div id="cpv"></div>'
    + '<table>'+camps.map(c=>'<tr><td>'+h(c.name)+'</td><td>'+h(c.status)+'</td><td>'+h(JSON.stringify(c.stats))+'</td><td>'+(c.status==='draft'?'<button data-sub="'+c.id+'">Send</button>':'')+'</td></tr>').join('')+'</table></div>'
    + '<div class="box"><h2>Monthly reports</h2><div class="row"><input id="rmon" type="month" value="'+new Date(new Date().getFullYear(), new Date().getMonth()-1, 15).toISOString().slice(0,7)+'"><button id="rgen" class="sec">Generate draft</button></div><table>'+reps.map(r=>'<tr><td>'+h(r.period)+'</td><td>'+h(r.status)+'</td><td><a target="_blank" href="/api/v1'+B('/reports/'+r.period+'/pdf')+'">PDF</a></td><td>'+(r.status!=='sent'?'<button data-rsend="'+h(r.period)+'">Send to owner</button>':'')+'</td></tr>').join('')+'</table></div>';
  $('#rgen').onclick = ()=>guard(async()=>{ await api('POST', B('/reports'), {month:$('#rmon').value}); VIEWS.growth(m); });
  m.querySelectorAll('[data-rsend]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('POST', B('/reports/'+b.dataset.rsend+'/send'), {note: prompt('Note for the owner (optional)')||undefined}); toast('Report queued for the owner'); VIEWS.growth(m); }));
  $('#cprev').onclick = ()=>guard(async()=>{ const p = await api('POST', B('/segments/preview'), {key:$('#cseg').value}); $('#cpv').textContent = p.reachable+' of '+p.total+' customers can receive it'; });
  $('#cgo').onclick = ()=>guard(async()=>{ const c = await api('POST', B('/campaigns'), {name:$('#cnm').value||'Campaign', segment:{key:$('#cseg').value}, data:{message:$('#cmsg').value}}); const r = await api('POST', B('/campaigns/'+c.id+'/submit')); toast(r.approval_required?'Sent to owner for approval':'Queued: '+JSON.stringify(r.stats)); VIEWS.growth(m); });
  m.querySelectorAll('[data-sub]').forEach(b=>b.onclick=()=>guard(async()=>{ const r = await api('POST', B('/campaigns/'+b.dataset.sub+'/submit')); toast(r.approval_required?'Sent to owner for approval':'Queued'); VIEWS.growth(m); }));
};

// ───────── Setup (menu, staff, cards, team, settings) ─────────
VIEWS.setup = async (m) => {
  const menu = await api('GET', B('/menu?include_inactive=true')), staff = await api('GET', B('/staff')), prods = await api('GET', B('/products')), flags = await api('GET', B('/flags')), ob = await api('GET', B('/onboarding'));
  m.innerHTML = '<div class="box"><h2>Onboarding '+ob.percent+'%</h2>'+ob.steps.map(s=>'<span class="badge '+(s.done?'good':'')+'">'+h(s.label)+'</span>').join('')+'</div>'
    + '<div class="cols"><div class="box"><h2>Services</h2>'+menu.categories.map(c=>'<h4>'+h(c.name)+'</h4>'+c.items.map(i=>'<div>'+h(i.name)+' '+(i.variants.length?i.variants.map(v=>h(v.name)+' '+rs(v.price_paise)).join(' / '):rs(i.price_paise))+'</div>').join('')).join('')
    + '<h4>Add service</h4><div class="row"><select id="ic">'+menu.categories.map(c=>'<option value="'+c.id+'">'+h(c.name)+'</option>').join('')+'</select><input id="in" placeholder="Name"><input id="ip" placeholder="₹" style="width:80px"><input id="iv" placeholder="Options e.g. Short:500,Long:900"><button id="iadd">Add</button></div>'
    + '<div class="row"><input id="bp" placeholder="% price change" style="width:130px"><button class="sec" id="bpp">Preview</button><button id="bpa">Apply to all</button></div><pre id="bpo" style="display:none"></pre></div>'
    + '<div class="box"><h2>Stylists</h2>'+staff.map(s=>'<div>'+h(s.name)+' · '+(s.commission_bps/100)+'%</div>').join('')+'<div class="row"><input id="sn" placeholder="Name"><input id="sc" placeholder="Commission %" style="width:120px"><button id="sadd">Add</button></div>'
    + '<h2>Cards</h2>'+prods.map(p=>'<div>'+h(p.type)+': '+h(p.name)+' '+rs(p.price_paise)+'</div>').join('')
    + '<h2>Import customers</h2><input type="file" id="imf" accept=".csv,.xlsx,.vcf"><button id="imgo" class="sec">Import</button><pre id="imo" style="display:none"></pre></div></div>'
    + '<div class="box"><h2>Settings</h2><table>'+Object.entries(flags).map(([k,v])=>'<tr><td>'+h(k)+'</td><td><code>'+h(JSON.stringify(v.value))+'</code></td><td class="muted">'+h(v.source)+'</td><td><button class="sec" data-fk="'+h(k)+'">Change</button></td></tr>').join('')+'</table></div>';
  $('#iadd').onclick = ()=>guard(async()=>{ const opts = $('#iv').value.trim(); const variants = opts ? opts.split(',').map(x=>{ const [n,p]=x.split(':'); return {name:n.trim(), price_paise:Math.round(Number(p)*100)}; }) : undefined; await api('POST', B('/items'), {category_id:$('#ic').value, name:$('#in').value, price_paise:Math.round(Number($('#ip').value||variants?.[0]?.price_paise/100||0)*100), variants}); VIEWS.setup(m); });
  $('#sadd').onclick = ()=>guard(async()=>{ await api('POST', B('/staff'), {name:$('#sn').value, commission_bps: Math.round(Number($('#sc').value||0)*100)}); VIEWS.setup(m); });
  $('#bpp').onclick = ()=>guard(async()=>{ const r = await fetch('/api/v1'+B('/catalogue/bulk-price')+'?dry_run=true',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({percent:Number($('#bp').value)})}).then(r=>r.json()); $('#bpo').style.display='block'; $('#bpo').textContent = JSON.stringify(r.result ?? r, null, 1); });
  $('#bpa').onclick = ()=>guard(async()=>{ if (!confirm('Change all prices by '+$('#bp').value+'%?')) return; const r = await api('POST', B('/catalogue/bulk-price'), {percent:Number($('#bp').value)}); toast(r.approval_required?'Sent for approval':'Prices updated'); VIEWS.setup(m); });
  $('#imgo').onclick = ()=>guard(async()=>{ const f = $('#imf').files[0]; if (!f) return; const r = await api('POST', B('/customers/import'), {format: /\.vcf$/i.test(f.name)?'vcf':/\.xlsx$/i.test(f.name)?'xlsx':'csv', content: /\.xlsx$/i.test(f.name) ? await new Promise(r=>{const fr=new FileReader(); fr.onload=()=>r(fr.result); fr.readAsDataURL(f);}) : await f.text()}); $('#imo').style.display='block'; $('#imo').textContent = JSON.stringify(r, null, 1); });
  m.querySelectorAll('[data-fk]').forEach(b=>b.onclick=()=>guard(async()=>{ const v = prompt('New value (JSON) for '+b.dataset.fk+'; empty = reset'); if (v===null) return; await api('PUT','/flags/'+encodeURIComponent(b.dataset.fk), {scope:{type:'business', key:BIZ.id}, value: v===''?null:JSON.parse(v)}); VIEWS.setup(m); }));
};

// ───────── Website editor & links ─────────
VIEWS.site = async (m) => {
  const s = await api('GET', B('/site')), links = await api('GET', B('/links')), tpls = await api('GET', '/site-templates?vertical='+BIZ.vertical);
  m.innerHTML = '<div class="box"><h2>Website</h2><p>Template <select id="tp">'+tpls.map(t=>'<option'+(t.key===s.template.key?' selected':'')+'>'+h(t.key)+'</option>').join('')+'</select> · published v'+s.published_version+(s.has_unpublished_changes?' · <b>unpublished changes</b>':'')+' · <a target="_blank" href="/'+h(BIZ.slug)+'?preview=1">Preview</a> · <a target="_blank" href="/'+h(BIZ.slug)+'">Live</a></p>'
    + '<h3>Sections</h3>'+s.resolved.sections.map(x=>'<label class="row"><input type="checkbox" data-sec="'+x.id+'"'+(x.enabled?' checked':'')+'> '+h(x.type)+' — <input data-title="'+x.id+'" value="'+h(x.props.title||'')+'"></label>').join('')
    + '<h3>Colours</h3>'+Object.entries(s.resolved.theme.colors).map(([k,v])=>'<label>'+h(k)+' <input type="color" data-col="'+k+'" value="'+h(v)+'"></label> ').join('')
    + '<h3>Content</h3><textarea id="about" rows="3" style="width:100%" placeholder="About">'+h(s.draft.content.about||'')+'</textarea><input id="ann" style="width:100%" placeholder="Announcement" value="'+h(s.draft.content.announcement||'')+'">'
    + '<div class="row"><button id="sv">Save draft</button><button id="pub">Publish</button><button class="sec" id="disc">Discard</button>'+s.versions.map(v=>'<button class="sec" data-rb="'+v.version+'">v'+v.version+'</button>').join('')+'</div><p class="muted">Changed from template: '+h(s.resolved.overridden.join(', ')||'nothing')+'</p></div>'
    + '<div class="box"><h2>NFC / QR cards</h2><table>'+links.map(l=>'<tr><td>'+h(l.label||l.placement)+'</td><td><a href="'+h(l.url)+'" target="_blank">'+h(l.url)+'</a></td><td>'+l.opens+' taps · '+l.clicks+' clicks</td><td><a target="_blank" href="/api/v1'+B('/links/'+l.id+'/qr')+'">QR</a> · <a target="_blank" href="/api/v1'+B('/links/'+l.id+'/qr?format=pdf')+'">PDF</a></td></tr>').join('')+'</table><div class="row"><input id="lp" placeholder="Placement (counter, mirror…)"><button id="ladd">Create card link</button> <a class="sec" target="_blank" href="/api/v1'+B('/links/print.pdf')+'">Print all (PDF + NFC guide)</a></div></div>';
  $('#tp').onchange = ()=>guard(async()=>{ await api('POST', B('/site/template'), {template_key:$('#tp').value}); VIEWS.site(m); });
  $('#sv').onclick = ()=>guard(async()=>{ const sections={}; m.querySelectorAll('[data-sec]').forEach(c=>{ sections[c.dataset.sec] = {enabled:c.checked, props:{title: m.querySelector('[data-title="'+c.dataset.sec+'"]').value}}; }); const colors={}; m.querySelectorAll('[data-col]').forEach(c=>colors[c.dataset.col]=c.value);
    await api('PATCH', B('/site/draft'), {overrides:{sections, theme:{colors}}, content:{about:$('#about').value, announcement:$('#ann').value||null}}); toast('Draft saved'); VIEWS.site(m); });
  $('#pub').onclick = ()=>guard(async()=>{ await api('POST', B('/site/publish'), {}); toast('Published'); VIEWS.site(m); });
  $('#disc').onclick = ()=>guard(async()=>{ await api('POST', B('/site/discard')); VIEWS.site(m); });
  m.querySelectorAll('[data-rb]').forEach(b=>b.onclick=()=>guard(async()=>{ if (confirm('Go back to version '+b.dataset.rb+'?')) { await api('POST', B('/site/rollback'), {version:Number(b.dataset.rb)}); VIEWS.site(m); } }));
  $('#ladd').onclick = ()=>guard(async()=>{ await api('POST', B('/links'), {placement:$('#lp').value||'counter'}); VIEWS.site(m); });
};

// ───────── Control Centre ─────────
VIEWS.agency = async (m) => {
  const hs = await api('GET', '/agencies/'+AG.id+'/health'), net = await api('GET', '/agencies/'+AG.id+'/network'), ops = await api('GET', '/agencies/'+AG.id+'/bulk');
  m.innerHTML = '<div class="box"><h2>All clients</h2><span class="kpi">Businesses<b>'+net.businesses+'</b></span><span class="kpi">Sales 30d<b>'+rs(net.sales)+'</b></span><span class="kpi">Bills 30d<b>'+net.bills+'</b></span><span class="kpi">Messages sent<b>'+net.messages.sent+'</b></span><span class="kpi">Failed<b>'+net.messages.failed+'</b></span>'
    + '<table><tr><th><input type="checkbox" id="all"></th><th>Client</th><th>Plan</th><th>Health</th><th>7d sales</th><th>Onboarding</th><th>Alerts</th></tr>'+hs.map(r=>'<tr><td><input type="checkbox" data-b="'+r.id+'"></td><td><a href="#" data-open="'+r.id+'">'+h(r.name)+'</a><br><span class="muted">'+h(r.tags.join(', '))+'</span></td><td>'+h(r.plan)+'</td><td>'+r.health_score+'</td><td>'+rs(r.sales_7d)+'</td><td>'+r.onboarding_percent+'%</td><td>'+r.alerts.map(a=>'<span class="badge warn">'+h(a)+'</span>').join('')+'</td></tr>').join('')+'</table></div>'
    + '<div class="box"><h2>Change many at once</h2><p class="muted">Selected rows, or everything if none selected. Always preview first.</p><div class="row"><select id="bk"><option value="flag">Setting</option><option value="site_template">Template and colours</option><option value="site">Website (draft patch JSON)</option><option value="message_template">Message wording</option><option value="business">Plan/tags/status</option></select><input id="bkey" placeholder="key (setting / template key)"><input id="bval" placeholder="value JSON" style="flex:1"><label><input type="checkbox" id="bpub"> publish</label><button class="sec" id="bprev">Preview</button><button id="bapp">Apply</button></div><pre id="bout" style="display:none"></pre>'
    + '<h3>History</h3><table>'+ops.map(o=>'<tr><td>'+h(new Date(o.created_at).toLocaleString('en-IN'))+'</td><td>'+h(o.kind)+'</td><td><code>'+h(JSON.stringify(o.changes))+'</code></td><td>'+h(o.status)+'</td><td>'+(o.status==='applied'?'<button class="warn" data-rbk="'+o.id+'">Roll back</button>':'')+'</td></tr>').join('')+'</table></div>';
  $('#all').onchange = (e)=>m.querySelectorAll('[data-b]').forEach(c=>c.checked=e.target.checked);
  m.querySelectorAll('[data-open]').forEach(a=>a.onclick=(e)=>{ e.preventDefault(); localStorage.vsBiz=a.dataset.open; location.hash='owner'; location.reload(); });
  const req = () => { const ids=[...m.querySelectorAll('[data-b]:checked')].map(c=>c.dataset.b); const kind=$('#bk').value, key=$('#bkey').value, raw=$('#bval').value; const val = raw===''?null:JSON.parse(raw);
    const change = kind==='site_template'?Object.assign({kind},val):kind==='flag'?{kind,key,value:val}:kind==='site'?{kind,patch:val,publish:$('#bpub').checked}:kind==='message_template'?{kind,key,body:val}:{kind,patch:val};
    return {filter: ids.length?{business_ids:ids}:{}, change}; };
  $('#bprev').onclick = ()=>guard(async()=>{ const r = await api('POST','/agencies/'+AG.id+'/bulk/preview', req()); $('#bout').style.display='block'; $('#bout').textContent = JSON.stringify(r, null, 1); });
  $('#bapp').onclick = ()=>guard(async()=>{ if (!confirm('Apply to all selected businesses?')) return; const r = await api('POST','/agencies/'+AG.id+'/bulk/apply', req()); toast('Applied '+r.applied+', failed '+r.failed); VIEWS.agency(m); });
  m.querySelectorAll('[data-rbk]').forEach(b=>b.onclick=()=>guard(async()=>{ if (confirm('Roll back this change everywhere?')) { await api('POST','/agencies/'+AG.id+'/bulk/'+b.dataset.rbk+'/rollback'); VIEWS.agency(m); } }));
};
${WA_JS}
${LOOK_JS}
boot();
`;

export function uiPages() {
  const app = new Hono();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>VectorScale</title><style>${CSS}</style></head><body><div id="toast"></div><script type="module">${JS}</script></body></html>`;
  app.get('/app', (c) => c.html(html, 200, { 'cache-control': 'no-store' }));
  app.get('/', (c) => c.redirect('/app'));
  return app;
}
