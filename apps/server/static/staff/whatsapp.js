/* WhatsApp screens of the staff app: WhatsApp inbox, calls to make, WhatsApp settings, simulator, salon intake form,
   and the operations queue for the Control Centre. They register on VIEWS like the other screen files (see core.js).
   Functional first: the class names box/row/cols/sec/kpi are mapped onto the design system in staff.css. */
// ───────── WhatsApp inbox ─────────
let WA_CONV = null, WA_FILTER = 'all';
const ago = (t) => { if (!t) return ''; const s = (Date.now() - new Date(t).getTime())/1000; return s<60?'now':s<3600?Math.floor(s/60)+'m':s<86400?Math.floor(s/3600)+'h':Math.floor(s/86400)+'d'; };
VIEWS.chats = async (m) => {
  const filters = [['all','All'],['needs_reply','Needs reply'],['unassigned','Unassigned'],['mine','Mine'],['bot','Bot handling'],['leads','Leads'],['complaints','Complaints']];
  const list = await api('GET', B('/wa/conversations?filter='+WA_FILTER+($('#wsq')?.value?'&search='+encodeURIComponent($('#wsq').value):'')));
  const props = can('bookings.write') ? await api('GET', B('/wa/ai/proposals')).catch(()=>[]) : [];
  m.innerHTML = (props.length ? '<div class="box"><h3>AI-proposed bookings to confirm</h3>'+props.map(p=>'<div class="row"><span>'+h(p.customer||p.phone)+': '+h(p.services)+', '+h(new Date(p.start_at).toLocaleString('en-IN'))+'</span><button data-pc="'+p.id+'">Confirm</button><button class="sec" data-pd="'+p.id+'">Decline</button></div>').join('')+'</div>' : '')
    + '<div class="cols"><div class="box"><div class="row">'+filters.map(f=>'<button class="'+(f[0]===WA_FILTER?'':'sec')+'" data-wf="'+f[0]+'">'+f[1]+'</button>').join('')+'</div><p><input id="wsq" placeholder="Search name, number or text" style="width:100%"></p><div class="list">'
    + (list.map(c=>'<div data-wc="'+c.id+'"><b>'+h(c.name||c.phone)+'</b> '+(c.unread?'<span class="badge warn">'+c.unread+'</span>':'')+(c.labels.includes('handover')?'<span class="badge bad">needs a person</span>':'')+(c.bot_active?'<span class="badge good">bot</span>':'')+(c.window_open?'':'<span class="badge">window closed</span>')
      +'<br><span class="muted">'+h((c.last_message?.direction==='in'?'':'↪ ')+(c.last_message?.body||'').slice(0,80))+' · '+ago(c.last_message?.at)+'</span></div>').join('') || '<p class="muted">No chats</p>')
    + '</div></div><div class="box" id="wthread"><p class="muted">Pick a chat</p></div></div>';
  m.querySelectorAll('[data-wf]').forEach(b=>b.onclick=()=>{ WA_FILTER=b.dataset.wf; guard(()=>VIEWS.chats(m)); });
  $('#wsq').onchange = ()=>guard(()=>VIEWS.chats(m));
  m.querySelectorAll('[data-wc]').forEach(d=>d.onclick=()=>{ WA_CONV=d.dataset.wc; guard(()=>waThread($('#wthread'))); });
  m.querySelectorAll('[data-pc]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('POST', B('/wa/ai/proposals/'+b.dataset.pc), {decision:'confirm'}); toast('Confirmed: the customer is told'); VIEWS.chats(m); }));
  m.querySelectorAll('[data-pd]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('POST', B('/wa/ai/proposals/'+b.dataset.pd), {decision:'decline', note: prompt('Why? (the customer sees this)')||undefined}); VIEWS.chats(m); }));
  if (WA_CONV) await waThread($('#wthread'));
};
async function waThread(el){
  const t = await api('GET', B('/wa/conversations/'+WA_CONV));
  const c = t.conversation, cu = t.customer;
  const replies = await api('GET', B('/wa/saved-replies')).catch(()=>[]);
  const msg = (x) => '<div style="margin:6px 0;'+(x.direction==='in'?'':'text-align:right')+'"><span class="badge'+(x.direction==='note'?' warn':'')+'">'+h(x.direction==='in'?'customer':x.source==='phone'?'sent from phone':x.source==='ai'?'AI':x.source)+'</span> '
    + '<span style="display:inline-block;max-width:80%;padding:6px 8px;border-radius:8px;background:'+(x.direction==='in'?'#fff;border:1px solid #ddd':x.direction==='note'?'#fef3c7':'#dcf8c6')+'">'+h(x.body)+(x.buttons?'<br>'+x.buttons.map(b=>'<span class="badge">'+h(b.title)+'</span>').join(''):'')+'</span>'
    + '<br><span class="muted" style="font-size:12px">'+h(new Date(x.created_at).toLocaleString('en-IN'))+(x.direction==='out'?' · '+h(x.status)+(x.read_at?' ✓✓':x.delivered_at?' ✓':'')+(x.cost_paise?' · '+rs(x.cost_paise):''):'')+'</span></div>';
  el.innerHTML = '<h3>'+h(c.name||c.phone)+' <span class="muted">'+h(c.phone)+'</span></h3>'
    + '<div class="row"><span class="badge '+(t.window.open?'good':'')+'">'+(t.window.open?'Free replies for '+Math.floor(t.window.minutes_left/60)+'h '+(t.window.minutes_left%60)+'m':'24h window closed: template only')+'</span>'
    + '<span class="badge">'+(t.bot.active?'Bot active':'Bot paused')+'</span>'+(t.someone_replying?'<span class="badge bad">'+h(t.someone_replying)+' is replying</span>':'')+'</div>'
    + '<div class="row">'+(t.bot.active?'<button class="sec" id="wto">Take over</button>':'<button class="sec" id="whb">Hand back to bot</button>')+'<button class="sec" id="wnote">Add note</button><button class="sec" id="wlab">Label</button>'+(can('flags.write_owner')?'<button class="sec" id="wpriv">'+(c.private?'Not private':'Mark private')+'</button>':'')+'</div>'
    + (cu ? '<div class="box"><b>'+h(cu.name)+'</b> · '+cu.visits+' visits · '+rs(cu.total_spent_paise)+' spent'+(cu.last_service?' · last: '+h(cu.last_service):'')
      + '<br>'+(cu.badges||[]).map(b=>'<span class="badge">'+h(b.label)+'</span>').join('')+' <span class="badge">consent: '+h(cu.consent)+'</span>'
      + '<br><span class="muted">Points '+(cu.balances?.points||0)+' · prepaid '+rs(cu.balances?.prepaid_paise||0)+(cu.upcoming?.length?' · next: '+h(new Date(cu.upcoming[0].start_at).toLocaleString('en-IN')):'')+'</span>'
      + '<div class="row"><button class="sec" data-sl="card">Send card</button><button class="sec" data-sl="prices">Send price list</button><button class="sec" data-sl="booking">Send booking link</button></div></div>' : '<p class="muted">Not a customer yet'+(c.lead_id?' (lead)':'')+'</p>')
    + '<div style="max-height:420px;overflow:auto" id="wmsgs">'+t.messages.map(msg).join('')+'</div>'
    + (t.can_reply ? (t.window.open
        ? '<div class="row"><select id="wsr"><option value="">Saved replies…</option>'+replies.map(r=>'<option value="'+r.id+'">'+h(r.title)+'</option>').join('')+'</select></div><div class="row"><textarea id="wtxt" rows="2" style="flex:1" placeholder="Reply (free inside the window)"></textarea><button id="wsend">Send</button></div>'
        : '<div class="row"><select id="wtpl">'+t.templates_when_closed.map(x=>'<option>'+h(x.key)+'</option>').join('')+'</select><button id="wsendt">Send template</button></div>')
      : '<p class="muted">'+h(t.read_only_reason||'You cannot reply here')+'</p>');
  const box = $('#wmsgs'); if (box) box.scrollTop = box.scrollHeight;
  const reload = ()=>guard(()=>waThread(el));
  if ($('#wto')) $('#wto').onclick = ()=>guard(async()=>{ await api('POST', B('/wa/conversations/'+c.id+'/takeover')); reload(); });
  if ($('#whb')) $('#whb').onclick = ()=>guard(async()=>{ await api('POST', B('/wa/conversations/'+c.id+'/handback')); reload(); });
  $('#wnote').onclick = ()=>guard(async()=>{ const n = prompt('Internal note'); if (n) { await api('POST', B('/wa/conversations/'+c.id+'/notes'), {text:n}); reload(); } });
  $('#wlab').onclick = ()=>guard(async()=>{ const n = prompt('Label to add'); if (n) { await api('PATCH', B('/wa/conversations/'+c.id), {labels_add:[n]}); reload(); } });
  if ($('#wpriv')) $('#wpriv').onclick = ()=>guard(async()=>{ await api('PATCH', B('/wa/conversations/'+c.id), {private: !c.private}); reload(); });
  el.querySelectorAll('[data-sl]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('POST', B('/customers/'+cu.id+'/send-link'), {kind:b.dataset.sl}); toast('Queued'); }));
  if ($('#wsr')) $('#wsr').onchange = ()=>{ const r = replies.find(x=>x.id===$('#wsr').value); if (r) $('#wtxt').value = r.body; };
  if ($('#wtxt')) $('#wtxt').oninput = ()=>{ api('POST', B('/wa/conversations/'+c.id+'/lock')).catch(e=>toast(e.message, true)); };
  if ($('#wsend')) $('#wsend').onclick = ()=>guard(async()=>{ await api('POST', B('/wa/conversations/'+c.id+'/reply'), {text:$('#wtxt').value}); toast('Sent'); reload(); });
  if ($('#wsendt')) $('#wsendt').onclick = ()=>guard(async()=>{ await api('POST', B('/wa/conversations/'+c.id+'/reply'), {template_key:$('#wtpl').value}); toast('Template queued'); reload(); });
}

// ───────── WhatsApp settings ─────────
// ───────── To call (reception) ─────────
VIEWS.calls = async (m) => {
  const [list, st] = await Promise.all([api('GET', B('/wa/calls')), api('GET', B('/wa/calls/stats'))]);
  const rs = (p) => p ? '₹'+Math.round(p/100).toLocaleString('en-IN') : '';
  const when = (t) => { const d = new Date(t); return d <= new Date() ? 'now' : d.toLocaleString('en-IN', {weekday:'short', hour:'numeric', minute:'2-digit'}); };
  const at = (k) => { const d = new Date(); if (k==='1h') d.setHours(d.getHours()+1); else if (k==='eve') { d.setHours(18,0,0,0); if (d <= new Date()) d.setDate(d.getDate()+1); } else { d.setDate(d.getDate()+1); d.setHours(11,0,0,0); } return d.toISOString(); };
  m.innerHTML = '<div class="box"><h2>To call</h2><p>'+st.due_now+' due now · '+st.open+' open · last 30 days: '+st.done+' called, '+st.booked+' booked</p>'
    + '<div class="row"><input id="cph" placeholder="Phone"><input id="cnm" placeholder="Name (optional)"><input id="cnt" placeholder="Note, e.g. asked bridal price"><button id="cadd">Add to call list</button></div></div>'
    + (list.map(t=>'<div class="box"><div class="row"><b>'+h(t.name||t.phone)+'</b> <a class="btn" href="'+h(t.tel)+'">📞 '+h(t.phone)+'</a> '
      + '<span class="badge '+(t.priority===1?'bad':t.priority===2?'warn':'')+'">'+(t.due_now?'due now':'due '+h(when(t.due_at)))+'</span>'
      + t.reason_labels.map(r=>'<span class="badge">'+h(r)+'</span>').join('')+(t.lead_value?'<span class="badge good">~'+rs(t.lead_value)+'</span>':'')+(t.attempts?'<span class="muted"> · tried '+t.attempts+'×</span>':'')+'</div>'
      + (t.detail?'<p class="muted">'+h(t.detail)+'</p>':'')+(t.last_message?'<p>Last message: “'+h(String(t.last_message).slice(0,140))+'” <span class="muted">'+ago(t.last_message_at)+'</span></p>':'')+(t.note?'<p class="muted">'+h(t.note)+'</p>':'')
      + '<div class="row"><button data-co="booked" data-id="'+t.id+'">Booked</button><button class="sec" data-co="no_answer" data-id="'+t.id+'">No answer</button>'
      + '<select data-cb="'+t.id+'"><option value="">Call back…</option><option value="1h">In 1 hour</option><option value="eve">This evening</option><option value="tom">Tomorrow 11 am</option></select>'
      + '<select data-ni="'+t.id+'"><option value="">Not interested…</option><option>Price too high</option><option>Booked elsewhere</option><option>Just checking</option><option>Later</option><option>Other</option></select>'
      + '<button class="sec" data-co="wrong_number" data-id="'+t.id+'">Wrong number</button></div></div>').join('') || '<div class="box"><p class="muted">Nobody to call right now.</p></div>');
  const done = async (id, body) => { await api('POST', B('/wa/calls/'+id+'/outcome'), body); toast(body.outcome==='no_answer'?'Sent them a WhatsApp: back on the list tomorrow':'Saved'); VIEWS.calls(m); };
  m.querySelectorAll('[data-co]').forEach(b=>b.onclick=()=>guard(()=>done(b.dataset.id, {outcome:b.dataset.co})));
  m.querySelectorAll('[data-cb]').forEach(s=>s.onchange=()=>s.value&&guard(()=>done(s.dataset.cb, {outcome:'callback', callback_at: at(s.value)})));
  m.querySelectorAll('[data-ni]').forEach(s=>s.onchange=()=>s.value&&guard(()=>done(s.dataset.ni, {outcome:'not_interested', reason: s.value})));
  $('#cadd').onclick = ()=>guard(async()=>{ await api('POST', B('/wa/calls'), {phone:$('#cph').value, name:$('#cnm').value||null, note:$('#cnt').value||null}); toast('Added'); VIEWS.calls(m); });
};

VIEWS.wa = async (m) => {
  const [fl, nums, tpl, flow, faq, usage, cl] = await Promise.all([api('GET', B('/flags')), api('GET', '/wa/numbers?business_id='+BIZ.id), api('GET', B('/wa/templates/status')).catch(()=>[]), api('GET', B('/wa/flow')), api('GET', B('/wa/faq')), api('GET', B('/wa/ai/usage')).catch(()=>null), api('GET', B('/wa/chat-links')).catch(()=>null)]);
  const keys = Object.keys(fl).filter(k=>/^(whatsapp\.|journeys\.|stylists\.|referral\.|reviews\.routing|messaging\.whatsapp_mode)/.test(k));
  const val = (k) => fl[k]?.value;
  m.innerHTML = '<div class="box"><h2>WhatsApp</h2><p>Mode <b>'+(val('messaging.whatsapp_mode')==='own'?'B (own number)':'A (VectorScale shared number)')+'</b></p>'
    + '<table><tr><th>Number</th><th>Mode</th><th>Provider</th><th>Status</th><th>Quality</th></tr>'+nums.map(n=>'<tr><td>'+h(n.display_phone)+'</td><td>'+n.mode+'</td><td>'+h(n.provider)+'</td><td>'+h(n.status)+'</td><td>'+h(n.quality)+'</td></tr>'+(n.provider==='chatsync'&&n.business_id?'<tr><td colspan="5" class="muted">ChatSync webhook URL (Bot Settings → Webhook: Incoming Message, Message Status Change): <code>'+h(location.origin+'/api/v1/wa/webhooks/'+n.id+'/')+'&lt;secret&gt;</code>. The secret is the value of the server variable '+h(n.webhook_secret_ref||'(not set: ask VectorScale)')+'.</td></tr>':'')).join('')+'</table>'
    + (cl ? '<h3>Chat links (each tagged with where the customer found you)</h3><table>'+cl.links.filter(x=>x.url).map(x=>'<tr><td>'+h(x.label)+'</td><td><input readonly style="width:100%" value="'+h(x.url)+'" onclick="this.select()"></td></tr>').join('')+'</table><p class="muted">'+h(cl.note)+'</p>' : '')
    + (usage?'<p class="muted">AI spend this month: '+rs(usage.used_paise)+' of '+rs(usage.cap_paise)+'</p>':'')+'</div>'
    + '<div class="box"><h3>Switches</h3><p class="muted">Every layered feature can be switched off for this salon.</p><table>'+keys.map(k=>'<tr><td><code>'+h(k)+'</code><br><span class="muted">'+h(fl[k].description||'')+'</span></td><td>'+(typeof val(k)==='boolean'?'<input type="checkbox" data-wk="'+h(k)+'" '+(val(k)?'checked':'')+'>':'<code>'+h(JSON.stringify(val(k)))+'</code> <button class="sec" data-we="'+h(k)+'">Change</button>')+'</td><td class="muted">'+h(fl[k].source)+'</td></tr>').join('')+'</table></div>'
    + '<div class="box"><h3>Chatbot flow</h3><p>Published: v'+(flow.published.version??'default')+(flow.draft?' · draft v'+flow.draft.version+' waiting':'')+' · types: '+h((flow.pack.types||[]).join(', '))+'</p><div class="row">'+(flow.draft?'<button id="wpub">Publish draft</button>':'')+'</div><details><summary>Edit draft (JSON)</summary><textarea id="wflow" rows="12" style="width:100%">'+h(JSON.stringify((flow.draft||flow.published).definition, null, 1))+'</textarea><button id="wsavef">Save draft</button></details></div>'
    + '<div class="box"><h3>FAQ the bot answers</h3>'+faq.map(f=>'<div class="row"><b>'+h(f.question)+'</b> <span class="muted">'+h(f.keywords.join(', '))+'</span> → '+h(f.answer)+' <button class="sec" data-fd="'+f.id+'">Delete</button></div>').join('')
    + '<div class="row"><input id="fq" placeholder="Question"><input id="fk" placeholder="keywords, comma separated"><input id="fa" placeholder="Answer" style="flex:1"><button id="fadd">Add</button></div></div>'
    + '<div class="box"><h3>Templates on this number</h3><table><tr><th>Name</th><th>Category</th><th>Status</th><th>Reason</th></tr>'+tpl.map(t=>'<tr><td>'+h(t.name)+'</td><td>'+h(t.category)+'</td><td>'+h(t.status)+'</td><td>'+h(t.rejected_reason||'')+'</td></tr>').join('')+'</table><button class="sec" id="wsub">Submit missing templates</button></div>';
  const set = (k, v) => api('PUT','/flags/'+encodeURIComponent(k), {scope:{type:'business', key:BIZ.id}, value:v});
  m.querySelectorAll('[data-wk]').forEach(c=>c.onchange=()=>guard(async()=>{ await set(c.dataset.wk, c.checked); toast('Saved'); }));
  m.querySelectorAll('[data-we]').forEach(b=>b.onclick=()=>guard(async()=>{ const v = prompt('New value (JSON) for '+b.dataset.we+'; empty resets', JSON.stringify(val(b.dataset.we))); if (v===null) return; await set(b.dataset.we, v===''?null:JSON.parse(v)); VIEWS.wa(m); }));
  if ($('#wpub')) $('#wpub').onclick = ()=>guard(async()=>{ const r = await api('POST', B('/wa/flow/publish')); toast(r.approval_required?'Sent for approval':'Published'); VIEWS.wa(m); });
  $('#wsavef').onclick = ()=>guard(async()=>{ await api('PUT', B('/wa/flow/draft'), {definition: JSON.parse($('#wflow').value)}); toast('Draft saved: test it in the Simulator'); VIEWS.wa(m); });
  $('#fadd').onclick = ()=>guard(async()=>{ await api('POST', B('/wa/faq'), {question:$('#fq').value, keywords:$('#fk').value.split(',').map(x=>x.trim()).filter(Boolean), answer:$('#fa').value}); VIEWS.wa(m); });
  m.querySelectorAll('[data-fd]').forEach(b=>b.onclick=()=>guard(async()=>{ await api('DELETE', B('/wa/faq/'+b.dataset.fd)); VIEWS.wa(m); }));
  $('#wsub').onclick = ()=>guard(async()=>{ const r = await api('POST', B('/wa/templates/submit'), {}); toast('Submitted '+r.submitted); VIEWS.wa(m); });
};

// ───────── Simulator: chat with the bot locally (fake WhatsApp + fake or real AI) ─────────
VIEWS.sim = async (m) => {
  const phone = localStorage.vsSimPhone || '+919999900001';
  m.innerHTML = '<div class="box" style="max-width:520px"><h2>WhatsApp simulator</h2><p class="muted">You are a customer messaging this salon. Uses the fake WhatsApp provider; nothing is sent to real phones.</p>'
    + '<div class="row"><input id="sphone" value="'+h(phone)+'"><label><input type="checkbox" id="sdraft"> use draft flow</label></div>'
    + '<div id="schat" style="height:420px;overflow:auto;background:#e5ddd5;padding:8px;border-radius:8px"></div>'
    + '<div class="row"><input id="stext" style="flex:1" placeholder="Type a message, e.g. hi, kal shaam 5 baje haircut?"><button id="ssend">Send</button></div></div>';
  const chat = $('#schat');
  const bubble = (who, body, buttons) => { chat.insertAdjacentHTML('beforeend', '<div style="margin:6px 0;text-align:'+(who==='me'?'right':'left')+'"><span style="display:inline-block;max-width:85%;white-space:pre-wrap;padding:6px 8px;border-radius:8px;background:'+(who==='me'?'#dcf8c6':'#fff')+'">'+h(body)+'</span>'
    + (buttons&&buttons.length?'<br>'+buttons.map(b=>'<button class="sec" style="margin:2px" data-sb="'+h(b.id)+'" data-st="'+h(b.title)+'">'+h(b.title)+'</button>').join(''):'')+'</div>'); chat.scrollTop = chat.scrollHeight;
    chat.querySelectorAll('[data-sb]').forEach(b=>b.onclick=()=>send({button_id:b.dataset.sb, button_title:b.dataset.st}, b.dataset.st)); };
  const send = (payload, label) => guard(async()=>{ const p = $('#sphone').value; localStorage.vsSimPhone = p; bubble('me', label);
    const r = await api('POST', B('/wa/simulate'), Object.assign({phone:p}, payload));
    for (const x of r.replies) bubble('bot', (x.template_name?'[template '+x.template_name+'] ':'')+(x.body||''), x.buttons); });
  $('#ssend').onclick = ()=>{ const t = $('#stext').value; if (!t) return; $('#stext').value=''; send({text:t}, t); };
  $('#stext').onkeydown = (e)=>{ if (e.key==='Enter') $('#ssend').click(); };
  $('#sdraft').onchange = ()=>guard(async()=>{ await api('POST', B('/wa/simulate/use-draft'), {phone:$('#sphone').value, on:$('#sdraft').checked}); toast($('#sdraft').checked?'Testing the draft flow':'Back to the published flow'); });
};

// ───────── Salon intake form (docs/SALON_ONBOARDING.md) ─────────
VIEWS.intake = async (m) => {
  const r = await api('GET', B('/intake')), onb = await api('GET', B('/onboarding'));
  const a = r.answers, secs = {A:'Business',B:'Services and prices',C:'Team',D:'Offers and policies',E:'Existing customers',F:'WhatsApp',G:'Reviews, brand and website',H:'Agreements',I:'Physical setup'};
  const input = (f) => { const v = a[f.key]; const id = 'in_'+f.key;
    if (f.type==='auto') return '<span class="muted">'+h(f.help||'checked automatically')+'</span>';
    if (f.type==='yesno') return '<select id="'+id+'"><option value=""></option><option '+(v===true||v==='yes'?'selected':'')+' value="yes">Yes</option><option '+(v===false||v==='no'?'selected':'')+' value="no">No</option></select>';
    if (f.type==='choice') return '<select id="'+id+'"><option value=""></option>'+f.options.map(o=>'<option '+(v===o?'selected':'')+'>'+h(o)+'</option>').join('')+'</select>';
    if (f.type==='multi') return f.options.map(o=>'<label style="margin-right:8px"><input type="checkbox" data-mk="'+f.key+'" value="'+h(o)+'" '+((v||[]).includes(o)?'checked':'')+'> '+h(o)+'</label>').join('');
    if (f.type==='hours' || f.type==='faqs') return '<textarea id="'+id+'" rows="3" style="width:100%" placeholder="'+(f.type==='hours'?'JSON: {&quot;mon&quot;:{&quot;open&quot;:&quot;10:00&quot;,&quot;close&quot;:&quot;20:30&quot;},&quot;tue&quot;:null,…}':'JSON: [{&quot;q&quot;:&quot;Parking?&quot;,&quot;a&quot;:&quot;Free in the basement&quot;}]')+'">'+h(v?JSON.stringify(v):'')+'</textarea>';
    if (f.type==='textarea') return '<textarea id="'+id+'" rows="2" style="width:100%">'+h(v||'')+'</textarea>';
    return '<input id="'+id+'" value="'+h(v??'')+'" style="width:100%">'; };
  m.innerHTML = '<div class="box"><h2>Salon intake</h2><p>Onboarding '+onb.percent+'% · <b>'+r.missing.length+'</b> ★ items missing</p>'+(r.missing.length?'<p class="muted">'+r.missing.map(x=>x.section+': '+h(x.label)).join(' · ')+'</p>':'')+'</div>'
    + Object.entries(secs).map(([s,t])=>'<div class="box"><h3>'+s+'. '+t+'</h3><table>'+r.fields.filter(f=>f.section===s).map(f=>'<tr><td style="width:40%">'+(f.required?'★ ':'')+h(f.label)+'</td><td>'+input(f)+'</td></tr>').join('')+'</table></div>').join('')
    + '<div class="box"><button id="isave">Save</button> <button class="sec" id="iapply">Save and apply to the salon</button><h3>Checklist</h3>'+onb.steps.map(s=>'<div>'+(s.done?'✅':'⬜')+' '+h(s.label)+'</div>').join('')+'</div>';
  const collect = () => { const out = {}; for (const f of r.fields) { if (f.type==='auto') continue;
      if (f.type==='multi') { const v = [...m.querySelectorAll('[data-mk="'+f.key+'"]:checked')].map(c=>c.value); if (v.length) out[f.key]=v; continue; }
      const el = $('#in_'+f.key); if (!el || el.value==='') continue;
      if (f.type==='hours' || f.type==='faqs') out[f.key] = JSON.parse(el.value); else if (f.type==='rupees' || f.type==='percent' || f.type==='number') out[f.key] = Number(el.value); else out[f.key] = el.value; }
    return out; };
  $('#isave').onclick = ()=>guard(async()=>{ await api('PUT', B('/intake'), {answers: collect()}); toast('Saved'); VIEWS.intake(m); });
  $('#iapply').onclick = ()=>guard(async()=>{ const x = await api('PUT', B('/intake'), {answers: collect(), apply:true}); toast(x.approval_required?'Sent for approval (mode switch)':'Applied: '+(x.applied||[]).length+' items'); VIEWS.intake(m); });
};

// ───────── Control Centre: operations queue and WhatsApp overview ─────────
VIEWS.ops = async (m) => {
  const [qq, ov] = await Promise.all([api('GET', '/agencies/'+AG.id+'/ops-queue'), api('GET', '/agencies/'+AG.id+'/wa/overview')]);
  m.innerHTML = '<div class="box"><h2>Operations queue</h2><table><tr><th>P</th><th>Client</th><th>What</th><th>Fix with</th></tr>'+qq.map(i=>'<tr><td>'+i.priority+'</td><td>'+h(i.business||'')+'</td><td>'+h(i.summary)+'</td><td class="muted">'+h(i.tools.join(', '))+'</td></tr>').join('')+'</table></div>'
    + '<div class="box"><h2>WhatsApp across clients</h2><span class="kpi">Sent<b>'+ov.totals.sent+'</b></span><span class="kpi">Cost<b>'+rs(ov.totals.cost_paise)+'</b></span><span class="kpi">Waiting for a person<b>'+ov.totals.unanswered+'</b></span>'
    + '<table><tr><th>Client</th><th>Mode</th><th>Provider</th><th>Quality</th><th>Sent</th><th>Failed</th><th>Cost</th><th>Alerts</th></tr>'+ov.rows.map(r=>'<tr><td>'+h(r.name)+'</td><td>'+r.mode+'</td><td>'+h(r.provider||'')+'</td><td>'+h(r.quality||'')+'</td><td>'+r.sent+'</td><td>'+r.failed+'</td><td>'+rs(r.cost_paise)+'</td><td>'+r.alerts.map(a=>'<span class="badge warn">'+h(a)+'</span>').join('')+'</td></tr>').join('')+'</table>'
    + '<h3>Best journeys (visits per 100 sends)</h3><table>'+ov.best_journeys.map(b=>'<tr><td>'+h(b.type)+'</td><td>'+b.sent+' sent</td><td>'+b.visits_per_100+'</td></tr>').join('')+'</table></div>';
};
