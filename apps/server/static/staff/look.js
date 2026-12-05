/* "Customer app" editor: template, colours (live preview), loading screen (Lottie / logo), welcome screen. Changes go to the draft; Publish makes them live. */
'use strict';
const LOOK_TABS = [['colours', 'Colours', 'palette'], ['loading', 'Loading screen', 'sparkles'], ['welcome', 'Welcome', 'house'], ['preview', 'Preview', 'eye']];
let LOOK_MSG = null;
VIEWS.look = async (m, p) => {
  const [tpls, s, biz, media] = await Promise.all([api('GET', '/ui-templates'), api('GET', B('/site')), api('GET', B('')), api('GET', B('/media')).catch(() => [])]);
  const slug = biz.slug || (biz.business && biz.business.slug) || BIZ.slug;
  const cur = tpls.find((t) => t.site_template === s.template.key) || null;
  const content = s.draft.content || {}, splash = content.splash || {}, welcome = content.welcome || {};
  const colors = Object.assign({}, cur ? cur.default_palette : {}, s.resolved.theme.colors || {});
  const overrides = (s.draft.overrides && s.draft.overrides.theme && s.draft.overrides.theme.colors) || {};
  const urlOf = (id) => { const x = media.find((y) => y.id === id); return x ? x.url : null; };
  const wide = matchMedia('(min-width:1100px)').matches;
  const tab = LOOK_TABS.some((t) => t[0] === p.t) && !(wide && p.t === 'preview') ? p.t : 'colours';
  const work = Object.assign({}, colors);
  const reopen = (t) => go('look?t=' + (t || tab));
  const refresh = (t) => { if (location.hash.slice(1) === 'look?t=' + (t || tab)) VIEWS.look(m, { t: t || tab }); else reopen(t); };

  /* template cards */
  const tplCards = '<div class="tplgrid">' + tpls.map((t) => { const on = cur && cur.key === t.key; return '<div class="tpl' + (on ? ' on' : '') + '"><div class="thumb"><img src="' + h(t.thumbnails.mobile) + '" alt="" onerror="this.remove()"></div><div class="row" style="margin:8px 0 2px"><b class="grow">' + h(t.name) + '</b>' + (on ? status('ok', 'In use') : '') + '</div><p class="small muted" style="margin:0 0 8px">' + h(t.description.split('.')[0]) + '.</p>' + (on ? '' : '<button class="soft sm block" data-apply-tpl="' + h(t.site_template) + '">Use this look</button>') + '</div>'; }).join('') + '</div>';

  const panelColours = () => !cur ? banner('warn', 'This website uses an older template without colour settings. Pick a customer app look above.')
    : '<div class="chips">' + cur.presets.map((x) => '<button class="chip" data-preset="' + h(x.key) + '"><span class="swatch" style="width:16px;height:16px;background:' + h(x.colors.primary) + '"></span>' + h(x.name) + '</button>').join('') + '</div>'
    + '<div class="list">' + cur.tokens.map((t) => '<div class="row-item tok"><label class="swatchbtn" style="background:' + h(work[t.key] || '#000') + '"><input type="color" data-tok="' + t.key + '" value="' + h(work[t.key] || '#000000') + '" aria-label="' + h(t.label) + '"></label><div class="grow"><div class="t">' + h(t.label) + '</div><div class="s">' + h(t.hint) + '</div></div><input data-hex="' + t.key + '" value="' + h(work[t.key] || '') + '" maxlength="7" aria-label="' + h(t.label) + ' hex code" style="width:104px;font-family:monospace"><button class="ghost sm" data-reset-tok="' + t.key + '"' + (overrides[t.key] ? '' : ' disabled') + '>Reset</button></div>').join('') + '</div>'
    + '<div id="pal" style="margin:10px 0" aria-live="polite"></div><div class="bar"><button id="savecol">' + ic('check') + 'Save colours</button><button class="soft" id="autofix">' + ic('wand-sparkles') + 'Fix readability</button><button class="ghost" id="resetall">Back to template colours</button></div>';
  const panelLoading = () => card('<h3>Loading screen</h3><p class="muted">Shown for a moment when customers open the app. Upload the salon\'s animated logo (Lottie .json, up to 500 KB, no expressions or outside images). Without one, the logo or the salon name fades in softly.</p>'
    + '<div class="field"><label for="sp-lot">Animation (.json)</label><input type="file" id="sp-lot" accept="application/json,.json"></div>' + (splash.lottie_media_id ? '<button class="soft sm" id="sp-lot-x">Remove animation</button>' : '')
    + '<div class="field" style="margin-top:12px"><label for="sp-logo">Logo image</label><input type="file" id="sp-logo" accept="image/*"></div>' + (splash.logo_media_id ? '<button class="soft sm" id="sp-logo-x">Remove logo</button>' : '')
    + '<div class="field" style="margin-top:12px"><label for="sp-bg">Background colour</label><div class="row" style="margin:0"><input type="color" id="sp-bg" value="' + h(splash.background || colors.background || '#fdf2f2') + '"><button class="ghost sm" id="sp-bg-x">Use the look\'s default</button></div></div><h4 style="margin:14px 0 8px">How it looks</h4><div id="sp-prev" class="spprev"></div>', 'flat');
  const panelWelcome = () => card('<h3>Welcome screen</h3><div class="field"><label for="w-head">Headline</label><input id="w-head" value="' + h(welcome.headline || '') + '" placeholder="Look good, feel beautiful"></div><div class="field"><label for="w-hl">Highlighted word</label><input id="w-hl" value="' + h(welcome.highlight || '') + '" placeholder="beautiful"></div><div class="field"><label for="w-sub">Line below</label><input id="w-sub" value="' + h(welcome.subline || '') + '" placeholder="Hair, skin and bridal care in your area"></div><div class="field"><label for="w-img">Cover photo</label><input id="w-img" type="file" accept="image/*"><span class="hint">A portrait photo with darker areas works best.</span></div>' + (content.hero_image ? '<p class="small muted">A photo is set. Choose a file to replace it.</p>' : '') + '<button id="savew">' + ic('check') + 'Save welcome screen</button>', 'flat');
  const panelPreview = () => '<div class="pvwrap"><div class="pvphone"><iframe id="pv-m" title="Phone preview" loading="lazy"></iframe></div><div class="pvdesk" id="pvdeskbox"><iframe id="pv-d" title="Desktop preview" loading="lazy"></iframe></div></div>';
  const previewCard = () => card('<div class="row" style="margin:0 0 8px"><h3 class="grow">Live preview</h3><label class="sr" for="pv-path">Screen</label><select id="pv-path" style="width:auto;min-height:40px"><option value="/">Home</option><option value="/welcome">Welcome</option><option value="/services">Services</option><option value="/offers">Offers</option><option value="/login">Login</option></select></div>' + panelPreview() + '<p class="small muted">Shows your draft. Colour changes appear as you edit.</p>');

  m.innerHTML = (LOOK_MSG ? banner('ok', h(LOOK_MSG)) : '')
    + banner(s.has_unpublished_changes ? 'warn' : 'info', s.has_unpublished_changes ? '<b>You have unpublished changes.</b> Customers do not see them until you publish.' : 'Your customers see the published version (v' + s.published_version + ').')
    + card('<h3>Choose a look</h3>' + tplCards)
    + '<div class="' + (wide ? 'lookcols' : '') + '"><div>' + '<div class="tabs-h" role="tablist">' + LOOK_TABS.filter((t) => !(wide && t[0] === 'preview')).map((t) => '<button class="' + (t[0] === tab ? 'on' : '') + '" role="tab" aria-selected="' + (t[0] === tab) + '" data-t="' + t[0] + '">' + ic(t[2], 'sm') + t[1] + '</button>').join('') + '</div>'
    + (tab === 'colours' ? card('<h3>Colours</h3><p class="muted small" style="margin-top:0">Tap a colour circle or type a hex code. We check that text stays readable.</p>' + panelColours(), 'flat') : tab === 'loading' ? panelLoading() : tab === 'welcome' ? panelWelcome() : previewCard()) + '</div>' + (wide ? '<div class="stickypv">' + previewCard() + '</div>' : '') + '</div>'
    + '<div class="sticky-bar"><button class="ghost sm" id="disc"' + (s.has_unpublished_changes ? '' : ' disabled') + '>Discard changes</button><span class="grow"></span><button id="pub">' + ic('globe') + 'Publish</button></div>';
  LOOK_MSG = null;
  $$('[data-t]', m).forEach((b) => b.onclick = () => reopen(b.dataset.t));
  $$('[data-apply-tpl]', m).forEach((b) => b.onclick = () => guard(async () => { await api('POST', B('/site/template'), { template_key: b.dataset.applyTpl }); LOOK_MSG = 'Look changed in your draft. Publish when you are happy.'; refresh(); }));
  $('#pub').onclick = () => guard(async () => { await api('POST', B('/site/publish'), {}); LOOK_MSG = 'Published. Your customers now see this.'; refresh(); });
  $('#disc').onclick = () => guard(async () => { if (!(await confirmSheet('Discard your changes?', 'Unpublished edits to colours, loading screen and welcome screen will be lost.', 'Discard', true))) return; await api('POST', B('/site/discard')); refresh(); });

  const b64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
  const upload = async (file) => api('POST', B('/media'), { filename: file.name, mime: file.type || (file.name.endsWith('.json') ? 'application/json' : 'image/png'), data: await b64(file) });
  const frames = () => [$('#pv-m'), $('#pv-d')].filter(Boolean);
  const send = () => frames().forEach((f) => f.contentWindow && f.contentWindow.postMessage({ type: 'vs-theme', colors: work }, location.origin));
  if ($('#pv-m')) {
    const load = () => { const pth = $('#pv-path').value; frames().forEach((f) => { f.src = '/' + slug + (pth === '/' ? '' : pth) + '?preview=1&embed=1'; }); };
    window.onmessage = (e) => { if (e.origin === location.origin && e.data && e.data.type === 'vs-ready') send(); };
    $('#pv-path').onchange = load; load();
    const fit = () => { const box = $('#pvdeskbox'); if (!box) return; const w = box.clientWidth; box.style.height = Math.round(w * 800 / 1280) + 'px'; const f = $('#pv-d'); f.style.transform = 'scale(' + (w / 1280) + ')'; }; fit(); new ResizeObserver(fit).observe($('#pvdeskbox'));
  }
  if (tab === 'colours' && cur) {
    let rt; const report = () => { clearTimeout(rt); rt = setTimeout(async () => { try { const r = await api('POST', B('/site/palette/check'), { colors: work }); const el = $('#pal'); if (el) el.innerHTML = r.ok ? status('ok', 'All colours are easy to read') : banner('bad', '<b>Some colours are hard to read.</b><ul style="margin:6px 0 0;padding-left:18px">' + r.issues.map((i) => '<li>' + h(i.message) + '</li>').join('') + '</ul>'); } catch { /* optional */ } }, 250); };
    const paint = () => { $$('[data-tok]', m).forEach((i) => { i.value = work[i.dataset.tok]; i.parentElement.style.background = work[i.dataset.tok]; $('[data-hex="' + i.dataset.tok + '"]', m).value = work[i.dataset.tok]; }); send(); report(); };
    $$('[data-tok]', m).forEach((i) => i.oninput = () => { work[i.dataset.tok] = i.value; paint(); });
    $$('[data-hex]', m).forEach((i) => i.onchange = () => { if (/^#[0-9a-fA-F]{6}$/.test(i.value)) { work[i.dataset.hex] = i.value; paint(); } else { toast('Use a hex code like #C0525A', { bad: true }); i.value = work[i.dataset.hex]; } });
    $$('[data-preset]', m).forEach((b) => b.onclick = () => { Object.assign(work, cur.presets.find((x) => x.key === b.dataset.preset).colors); paint(); });
    $$('[data-reset-tok]', m).forEach((b) => b.onclick = () => guard(async () => { const o = {}; o[b.dataset.resetTok] = null; await api('PATCH', B('/site/draft'), { overrides: { theme: { colors: o } } }); refresh(); }));
    $('#resetall').onclick = () => guard(async () => { const o = {}; Object.keys(cur.default_palette).forEach((k) => o[k] = null); await api('PATCH', B('/site/draft'), { overrides: { theme: { colors: o } } }); LOOK_MSG = 'Back to the look\'s own colours.'; refresh(); });
    $('#savecol').onclick = () => guard(async () => { const o = {}; Object.keys(work).forEach((k) => { o[k] = work[k].toLowerCase() === (cur.default_palette[k] || '').toLowerCase() ? null : work[k]; }); await api('PATCH', B('/site/draft'), { overrides: { theme: { colors: o } } }); LOOK_MSG = 'Colours saved to your draft. Publish to show customers.'; refresh(); });
    $('#autofix').onclick = () => guard(async () => { const r = await api('POST', B('/site/palette/check'), { colors: work }); Object.assign(work, r.fixed); paint(); toast(r.ok ? 'Nothing to fix' : 'Colours adjusted. Save to keep them.'); });
    paint();
  }
  if (tab === 'loading') {
    const saveSplash = (patch, msg) => guard(async () => { await api('PATCH', B('/site/draft'), { content: { splash: patch } }); LOOK_MSG = msg || 'Loading screen saved to your draft.'; refresh(); });
    $('#sp-lot').onchange = (e) => { const f = e.target.files[0]; if (f) guard(async () => { const r = await upload(f); saveSplash({ lottie_media_id: r.id }, 'Animation uploaded.'); }); };
    $('#sp-logo').onchange = (e) => { const f = e.target.files[0]; if (f) guard(async () => { const r = await upload(f); saveSplash({ logo_media_id: r.id }, 'Logo uploaded.'); }); };
    if ($('#sp-lot-x')) $('#sp-lot-x').onclick = () => saveSplash({ lottie_media_id: null }, 'Animation removed.'); if ($('#sp-logo-x')) $('#sp-logo-x').onclick = () => saveSplash({ logo_media_id: null }, 'Logo removed.');
    $('#sp-bg').onchange = (e) => saveSplash({ background: e.target.value }); $('#sp-bg-x').onclick = () => saveSplash({ background: null });
    const box = $('#sp-prev'), lu = urlOf(splash.lottie_media_id), gu = urlOf(splash.logo_media_id); box.style.background = splash.background || colors.background;
    if (lu) { box.innerHTML = '<div id="sp-lottie" style="width:160px;height:160px"></div>'; const run = () => window.lottie.loadAnimation({ container: $('#sp-lottie'), renderer: 'svg', loop: true, autoplay: true, path: lu }); if (window.lottie) run(); else { const sc = document.createElement('script'); sc.src = '/static/vendor/lottie_light.min.js'; sc.onload = run; document.head.appendChild(sc); } }
    else if (gu) box.innerHTML = '<img src="' + h(gu) + '" alt="Logo" style="max-height:140px;max-width:70%">'; else box.innerHTML = '<b style="font-size:26px;color:' + h(colors.text) + '">' + h(biz.name || BIZ.name) + '</b>';
  }
  if (tab === 'welcome') $('#savew').onclick = () => guard(async () => { const f = $('#w-img').files[0]; const c = { welcome: { headline: $('#w-head').value || null, highlight: $('#w-hl').value || null, subline: $('#w-sub').value || null } }; if (f) { const r = await upload(f); c.hero_image = r.url; } await api('PATCH', B('/site/draft'), { content: c }); LOOK_MSG = 'Welcome screen saved to your draft.'; refresh(); });
};
