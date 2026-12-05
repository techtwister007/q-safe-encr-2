/* Customer app behaviour, shared by every template. Plain JavaScript, no dependencies; markup opts in with data-* attributes. */
(function () {
  'use strict';
  var cfg = {};
  try { cfg = JSON.parse(document.getElementById('vs-cfg').textContent); } catch (e) { /* page without app config */ }
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var rupee = function (paise) { return '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }); };

  function toast(msg, ms) {
    var t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, ms || 3200);
  }
  window.vsToast = toast;

  function api(method, path, body) {
    var opts = { method: method, credentials: 'same-origin', headers: { 'content-type': 'application/json' } };
    if (body !== undefined) opts.body = JSON.stringify(body);
    return fetch('/api/v1/public/' + cfg.bid + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error((j.error && j.error.message) || 'Something went wrong'); e.status = r.status; e.code = j.error && j.error.details && j.error.details.code; throw e; }
        return j;
      });
    }, function () { var e = new Error('No connection. Check your network and try again.'); e.network = true; throw e; });
  }
  window.vsApi = api;

  function busy(btn, on) { if (!btn) return; btn.disabled = !!on; btn.setAttribute('aria-busy', on ? 'true' : 'false'); }
  function showError(box, msg, retry) {
    if (!box) return toast(msg);
    box.hidden = false; box.innerHTML = '';
    var s = document.createElement('span'); s.textContent = msg; box.appendChild(s);
    if (retry) { var b = document.createElement('button'); b.type = 'button'; b.className = 'pill soft'; b.style.marginLeft = '12px'; b.textContent = 'Try again'; b.onclick = retry; box.appendChild(b); }
  }
  function safeNext(n) { return n && /^\/[^\/\\]/.test(n) ? n : null; }

  /* ───── loading screen ───── */
  (function splash() {
    var el = $('#splash'); var root = document.documentElement;
    if (!el) return;
    if (!root.classList.contains('splash-on')) { el.remove(); return; }
    var start = window.__vsT0 || Date.now(), done = false;
    var lot = el.getAttribute('data-lottie');
    if (lot) {
      var s = document.createElement('script'); s.src = '/static/vendor/lottie_light.min.js'; s.async = true;
      s.onload = function () { try { window.lottie.loadAnimation({ container: $('.lottie', el), renderer: 'svg', loop: true, autoplay: true, path: lot, rendererSettings: { preserveAspectRatio: 'xMidYMid meet' } }); } catch (e) { fallback(); } };
      s.onerror = fallback; document.head.appendChild(s);
    }
    function fallback() { var m = $('.lottie', el); if (m) m.remove(); var fb = $('.static', el); if (fb) fb.hidden = false; }
    function finish() {
      if (done) return; done = true;
      var wait = Math.max(0, 600 - (Date.now() - start));
      setTimeout(function () { el.classList.add('done'); setTimeout(function () { root.classList.remove('splash-on'); el.remove(); }, 380); }, wait);
    }
    var ready = function () { (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(finish, finish); };
    if (document.readyState === 'complete') ready(); else window.addEventListener('load', ready);
    setTimeout(finish, Math.max(0, 2500 - (Date.now() - start)));
  })();

  /* ───── images fade in over a shimmer ───── */
  $$('.media img').forEach(function (img) {
    var ok = function () { img.classList.add('loaded'); img.parentNode.classList.remove('img-wait'); };
    if (img.complete && img.naturalWidth) ok(); else { img.parentNode.classList.add('img-wait'); img.addEventListener('load', ok); img.addEventListener('error', function () { img.remove(); }); }
  });

  /* ───── sheets ───── */
  function openSheet(id) { var s = document.getElementById(id), b = document.getElementById(id + '-bd'); if (!s) return; s.hidden = false; if (b) b.hidden = false; var f = $('button,a,input', s); if (f) f.focus(); }
  function closeSheets() { $$('.sheet').forEach(function (s) { s.hidden = true; }); $$('.backdrop').forEach(function (b) { b.hidden = true; }); }
  document.addEventListener('click', function (e) {
    var o = e.target.closest('[data-open-sheet]'); if (o) { e.preventDefault(); openSheet(o.getAttribute('data-open-sheet')); return; }
    if (e.target.closest('[data-close-sheet]') || e.target.classList.contains('backdrop')) closeSheets();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeSheets(); closeBook(); } });

  /* ───── desktop: booking flow in a side sheet ───── */
  var bsheet = $('#bsheet');
  function closeBook() { if (bsheet && bsheet.classList.contains('open')) { bsheet.classList.remove('open'); bsheet.hidden = true; $('iframe', bsheet).src = 'about:blank'; } }
  if (bsheet) {
    document.addEventListener('click', function (e) {
      var a = e.target.closest('a[data-book]');
      if (!a || !matchMedia('(min-width:1024px)').matches || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      var u = new URL(a.href, location.href); u.searchParams.set('embed', '1');
      $('iframe', bsheet).src = u.pathname + u.search; bsheet.hidden = false; bsheet.classList.add('open'); $('.close', bsheet).focus();
    });
    $$('[data-close-book]').forEach(function (b) { b.addEventListener('click', closeBook); });
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data) return;
    if (e.data.type === 'vs-close') closeBook();
    if (e.data.type === 'vs-theme' && cfg.embed) applyTheme(e.data.colors || {});
  });

  /* ───── live colour preview (Control Centre embeds the page and posts colours) ───── */
  function applyTheme(colors) {
    import('/static/palette.js').then(function (p) {
      var base = {}; var cs = getComputedStyle(document.documentElement);
      ['primary', 'accent', 'background', 'surface', 'text', 'muted'].forEach(function (k) { base[k] = (cs.getPropertyValue('--' + k) || '').trim(); });
      var c = Object.assign(base, colors); c = p.autoFixPalette(c); var d = p.deriveTokens(c); var r = document.documentElement.style;
      Object.keys(c).forEach(function (k) { r.setProperty('--' + k.replace(/_/g, '-'), c[k]); });
      Object.keys(d).forEach(function (k) { r.setProperty('--' + k, d[k]); });
      var rgb = p.parseHex(d.shadow); if (rgb) r.setProperty('--shadow-rgb', rgb.r + ' ' + rgb.g + ' ' + rgb.b);
    });
  }
  if (cfg.embed && window.parent !== window) window.parent.postMessage({ type: 'vs-ready' }, location.origin);

  /* ───── services: category chips and search filter the list in place ───── */
  var svcRoot = $('[data-services]');
  if (svcRoot) {
    var chips = $$('[data-cat]'), q = $('[data-search]'), cat = '';
    var apply = function () {
      var term = (q ? q.value : '').trim().toLowerCase(), shown = 0;
      $$('.svc', svcRoot).forEach(function (s) {
        var ok = (!cat || s.getAttribute('data-cat') === cat) && (!term || s.getAttribute('data-name').indexOf(term) >= 0);
        s.hidden = !ok; if (ok) shown++;
      });
      $$('.cat-block', svcRoot).forEach(function (b) { b.hidden = !$$('.svc:not([hidden])', b).length; });
      var em = $('[data-empty]'); if (em) em.hidden = shown > 0;
    };
    chips.forEach(function (c) { c.addEventListener('click', function (e) { e.preventDefault(); cat = c.getAttribute('data-cat'); chips.forEach(function (x) { var on = x === c; x.classList.toggle('on', on); if (on) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current'); }); apply(); }); });
    if (q) { q.addEventListener('input', apply); var f = q.form; if (f) f.addEventListener('submit', function (e) { e.preventDefault(); apply(); }); apply(); }
  }

  /* ───── service detail: price and Book link follow the choices ───── */
  var det = $('[data-detail]');
  if (det) {
    var upd = function () {
      var v = $('input[name=variant]:checked', det), total = Number(det.getAttribute('data-base')), dur = Number(det.getAttribute('data-duration'));
      var member = null, addons = [];
      if (v) { total = Number(v.getAttribute('data-price')); dur = Number(v.getAttribute('data-duration') || dur); if (v.getAttribute('data-member')) member = Number(v.getAttribute('data-member')); }
      else if (det.getAttribute('data-member')) member = Number(det.getAttribute('data-member'));
      $$('input[name=addon]:checked', det).forEach(function (a) { total += Number(a.getAttribute('data-price')); dur += Number(a.getAttribute('data-duration') || 0); addons.push(a.value); if (member !== null) member += Number(a.getAttribute('data-price')); });
      var shown = member !== null ? member : total;
      $$('[data-total]').forEach(function (t) { t.textContent = (det.getAttribute('data-from') === '1' && !v ? 'from ' : '') + rupee(shown); });
      $$('[data-orig]').forEach(function (t) { t.hidden = member === null; t.textContent = member === null ? '' : rupee(total); });
      $$('[data-dur]').forEach(function (t) { t.textContent = dur >= 60 ? Math.floor(dur / 60) + ' hr' + (dur % 60 ? ' ' + (dur % 60) + ' min' : '') : dur + ' min'; });
      var line = det.getAttribute('data-item') + (v || addons.length ? ':' + (v ? v.value : '') : '') + (addons.length ? ':' + addons.join('+') : '');
      var prefix = det.getAttribute('data-cart'), u = new URL(det.getAttribute('data-book'), location.href);
      u.searchParams.set('cart', prefix ? prefix + ',' + line : line); if (cfg.embed) u.searchParams.set('embed', '1');
      $$('[data-book-link]').forEach(function (a) { a.setAttribute('href', u.pathname + u.search); });
    };
    det.addEventListener('change', upd); upd();
  }

  /* ───── login with a WhatsApp code ───── */
  var lf = $('[data-login]');
  if (lf) {
    var step1 = $('[data-step=phone]', lf), step2 = $('[data-step=code]', lf), step3 = $('[data-step=profile]', lf), err = $('[data-error]', lf), dev = $('[data-dev]', lf);
    var phone = '', needName = false, mode = 'login';
    var show = function (s) { [step1, step2, step3].forEach(function (x) { if (x) x.hidden = x !== s; }); err.hidden = true; var i = $('input:not([type=hidden]):not([type=checkbox])', s); if (i) i.focus(); };
    $$('[data-mode]').forEach(function (t) { t.addEventListener('click', function () {
      mode = t.getAttribute('data-mode'); $$('[data-mode]').forEach(function (x) { var on = x === t; x.classList.toggle('on', on); x.setAttribute('aria-selected', on ? 'true' : 'false'); });
      var sp = $('[data-signup-fields]', lf); if (sp) sp.hidden = mode !== 'signup'; $('[data-title]').textContent = mode === 'signup' ? 'Create your account' : 'Welcome back';
    }); });
    var next = safeNext(new URLSearchParams(location.search).get('next')) || cfg.base + '/';
    var sendCode = function (btn) {
      var p = $('[name=phone]', lf).value.trim(); if (!p) { showError(err, 'Please enter your mobile number'); return; }
      phone = p; busy(btn, true);
      api('POST', '/auth/request-otp', { phone: p }).then(function (r) {
        $('[data-sent-to]', lf).textContent = '+91 ' + p.replace(/\D/g, '').slice(-10);
        if (r.dev_code && dev) { dev.hidden = false; dev.textContent = 'Dev code: ' + r.dev_code; } else if (dev) dev.hidden = true;
        show(step2);
      }).catch(function (e) { showError(err, e.message); }).then(function () { busy(btn, false); });
    };
    $('[data-send]', lf).addEventListener('click', function () { sendCode(this); });
    var resend = $('[data-resend]', lf); if (resend) resend.addEventListener('click', function () { sendCode(this); });
    var back = $('[data-back]', lf); if (back) back.addEventListener('click', function () { show(step1); });
    /* the sign-up tab and the first-time step both have a name and a birthday field: take whichever one was filled in */
    var val = function (n) { var v = ''; $$('[name=' + n + ']', lf).forEach(function (i) { if (!v && i.value.trim()) v = i.value.trim(); }); return v; };
    var verify = function (btn) {
      var code = $('[name=code]', lf).value.trim(); if (code.length < 6) { showError(err, 'Enter the 6-digit code'); return; }
      var body = { phone: phone, code: code };
      var nm = val('name'); if (nm) body.name = nm; var bd = val('birthday'); if (bd) body.birthday = bd; body.consent = $$('[name=consent]', lf).some(function (c) { return c.checked; });
      busy(btn, true);
      api('POST', '/auth/verify-otp', body).then(function (r) {
        if (r.needs_profile) { needName = true; show(step3); return; }
        location.href = next;
      }).catch(function (e) { showError(err, e.message); }).then(function () { busy(btn, false); });
    };
    $('[data-verify]', lf).addEventListener('click', function () { verify(this); });
    var fin = $('[data-finish]', lf); if (fin) fin.addEventListener('click', function () { if (!val('name')) { showError(err, 'Please tell us your name'); return; } verify(this); });
    lf.addEventListener('submit', function (e) { e.preventDefault(); var vis = [step1, step2, step3].filter(function (x) { return x && !x.hidden; })[0]; var b = vis && $('button.btn', vis); if (b) b.click(); });
    if (mode === 'signup') $('[data-signup-fields]').hidden = false;
  }

  /* ───── confirm a booking ───── */
  var cb = $('[data-confirm-booking]');
  if (cb) cb.addEventListener('click', function () {
    var err = $('[data-error]'); var body = JSON.parse(cb.getAttribute('data-payload'));
    var pm = $('input[name=payment]:checked'); if (pm) body.payment_method = pm.value;
    var send = function () {
      busy(cb, true); err.hidden = true;
      api('POST', '/bookings', body).then(function (b) { location.href = cfg.base + '/booking/' + b.id + '/confirmed' + (cfg.embed ? '?embed=1' : ''); })
        .catch(function (e) {
          busy(cb, false);
          if (e.status === 401) { location.href = cfg.base + '/login?next=' + encodeURIComponent(location.pathname + location.search); return; }
          if (e.code === 'slot_taken') { showError(err, e.message); var l = document.createElement('a'); l.href = cb.getAttribute('data-change'); l.textContent = 'Choose another time'; l.className = 'pill soft'; l.style.marginLeft = '12px'; err.appendChild(l); return; }
          showError(err, e.message, e.network ? send : null);
        });
    };
    send();
  });

  /* ───── time picker: chosen slot enables Continue; reschedule posts instead of navigating ───── */
  var tf = $('[data-time-form]');
  if (tf) {
    var go = $('[data-continue]', tf);
    var sync = function () { var on = !!$('input[name=start]:checked', tf); if (go) { go.disabled = !on; } };
    tf.addEventListener('change', sync); sync();
    var rid = tf.getAttribute('data-reschedule');
    if (rid) tf.addEventListener('submit', function (e) {
      e.preventDefault(); var s = $('input[name=start]:checked', tf); if (!s) return; var err = $('[data-error]');
      busy(go, true); err.hidden = true;
      api('POST', '/bookings/' + rid + '/reschedule', { start_at: s.value }).then(function () { location.href = cfg.base + '/appointments?moved=1'; })
        .catch(function (x) { busy(go, false); showError(err, x.message); });
    });
  }

  /* ───── appointments: cancel ───── */
  var cancelId = null;
  document.addEventListener('click', function (e) {
    var c = e.target.closest('[data-cancel]'); if (c) { cancelId = c.getAttribute('data-cancel'); var nm = $('[data-cancel-name]'); if (nm) nm.textContent = c.getAttribute('data-name'); openSheet('cancel-sheet'); return; }
    var y = e.target.closest('[data-cancel-yes]'); if (y && cancelId) {
      var err = $('[data-cancel-error]'); busy(y, true); err.hidden = true;
      api('POST', '/bookings/' + cancelId + '/cancel', {}).then(function () { location.href = cfg.base + '/appointments?cancelled=1'; })
        .catch(function (x) { busy(y, false); showError(err, x.message); });
    }
  });
  var qs = new URLSearchParams(location.search);
  if (qs.get('moved')) toast('Your appointment was moved'); if (qs.get('cancelled')) toast('Your appointment was cancelled'); if (qs.get('saved')) toast('Saved');

  /* ───── profile ───── */
  var consent = $('[data-consent]');
  if (consent) consent.addEventListener('change', function () {
    api('PATCH', '/me', { whatsapp_consent: consent.checked }).then(function () { toast(consent.checked ? 'WhatsApp offers are on' : 'WhatsApp offers are off'); })
      .catch(function (e) { consent.checked = !consent.checked; toast(e.message); });
  });
  var pe = $('[data-profile-form]');
  if (pe) pe.addEventListener('submit', function (e) {
    e.preventDefault(); var b = $('button[type=submit]', pe), err = $('[data-error]', pe); busy(b, true); err.hidden = true;
    var body = { name: $('[name=name]', pe).value.trim(), birthday: $('[name=birthday]', pe).value || null, anniversary: $('[name=anniversary]', pe).value || null };
    api('PATCH', '/me', body).then(function () { location.href = cfg.base + '/profile?saved=1'; }).catch(function (x) { busy(b, false); showError(err, x.message); });
  });
  var lo = $('[data-logout]');
  if (lo) lo.addEventListener('click', function () { api('POST', '/auth/logout', {}).then(function () { location.href = cfg.base + '/'; }).catch(function (e) { toast(e.message); }); });

  /* ───── feedback stars (keyboard friendly radios) ───── */
  /* ───── booking cart kept in the browser (templates with a "+" button on service cards) ───── */
  (function bookingCart() {
    var key = 'vs_cart_' + (cfg.bid || ''), bar = $('#cartbar'), cartable = $('[data-cartable]');
    var read = function () { try { return JSON.parse(sessionStorage.getItem(key) || '[]'); } catch (e) { return []; } };
    var write = function (c) { try { sessionStorage.setItem(key, JSON.stringify(c)); } catch (e) { /* private mode */ } };
    if ($('[data-clear-cart]')) { write([]); return; }
    var seed = cartable && cartable.getAttribute('data-cart-seed');
    if (seed && !read().length) write(seed.split(',').filter(Boolean).map(function (l) { return { line: l, id: l.split(':')[0], price: 0, name: '' }; }));
    var lines = function () { return read().map(function (x) { return x.line; }); };
    var paint = function () {
      var c = read(), has = {}; c.forEach(function (x) { has[x.id] = 1; });
      $$('[data-cart-add]').forEach(function (b) { b.setAttribute('aria-pressed', has[b.getAttribute('data-item')] ? 'true' : 'false'); });
      $$('[data-cart-options]').forEach(function (a) { var u = new URL(a.getAttribute('href'), location.href); if (c.length) u.searchParams.set('cart', lines().join(',')); else u.searchParams.delete('cart'); a.setAttribute('href', u.pathname + u.search); });
      if (!bar || !cartable) return;
      var total = c.reduce(function (a, x) { return a + (x.price || 0); }, 0);
      bar.hidden = !c.length; document.documentElement.classList.toggle('has-cartbar', c.length > 0);
      var n = $('[data-cart-count]', bar), t = $('[data-cart-total]', bar), g = $('[data-cart-go]', bar);
      if (n) n.textContent = c.length + (c.length === 1 ? ' service selected' : ' services selected');
      if (t) t.textContent = total ? 'From ' + rupee(total) : 'Ready to book';
      if (g) g.setAttribute('href', cfg.base + '/book/stylist?cart=' + encodeURIComponent(lines().join(',')) + (cfg.embed ? '&embed=1' : ''));
    };
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-cart-add]'); if (!b) return;
      e.preventDefault();
      var c = read(), id = b.getAttribute('data-item'), at = -1;
      c.forEach(function (x, i) { if (x.id === id) at = i; });
      if (at >= 0) c.splice(at, 1); else c.push({ line: id, id: id, price: Number(b.getAttribute('data-price')) || 0, name: b.getAttribute('data-name') || '' });
      write(c.slice(0, 6)); paint();
    });
    paint();
  })();

  /* ───── offline banner ───── */
  var off = $('#offline');
  if (off) { var upd2 = function () { off.hidden = navigator.onLine !== false; }; window.addEventListener('online', upd2); window.addEventListener('offline', upd2); upd2(); }

  /* ───── installable app: service worker ───── */
  if ('serviceWorker' in navigator && cfg.sw) navigator.serviceWorker.register(cfg.sw, { scope: cfg.base + '/' }).catch(function () {});
})();
