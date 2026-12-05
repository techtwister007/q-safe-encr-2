/* Builds the journey book page from <dir>/manifest.json: one HTML file that references the screenshots by relative path.
 *   node scripts/journey-book.cjs <screenshots dir> <out.html> */
const fs = require('node:fs');
const sharp = require('sharp');
const path = require('node:path');
const dir = process.argv[2], outDir = process.argv[3]; const out = path.join(outDir, 'index.html');
fs.mkdirSync(path.join(outDir, 'strip'), { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SIZE_LABEL = { phone: 'Phone 390', tablet: 'Tablet 768', tabletL: 'Tablet landscape 1024', desktop: 'Desktop 1440' };
let total = 0; const nav = [];
const ORDER = ['phone', 'tablet', 'tabletL', 'desktop'];
async function strips() {
  for (const c of manifest) for (const s of c.steps) {
    const parts = []; let x = 0;
    for (const k of ORDER) { const f = s.shots[k]; if (!f) continue; const b = await sharp(path.join(dir, f)).toBuffer(); const m = await sharp(b).metadata(); parts.push({ k, b, x, w: m.width, h: m.height }); x += m.width + 8; }
    const W = x - 8, H = Math.max(...parts.map((p) => p.h));
    await sharp({ create: { width: W, height: H, channels: 3, background: '#e9dede' } }).composite(parts.map((p) => ({ input: p.b, left: p.x, top: 0 }))).webp({ quality: 74 }).toFile(path.join(outDir, 'strip', s.id + '.webp'));
    s.strip = { W, H, parts: parts.map(({ k, x, w, h }) => ({ k, x, w, h })) };
  }
}

function render() {
  return manifest.filter((c) => c.steps.length).map((c) => {
  nav.push(`<a href="#${c.id}">${esc(c.title.replace(/^\d+[ab]?\.\s*/, ''))}</a>`);
  const steps = c.steps.map((s) => {
    total++;
    const shots = s.strip.parts.map((p) => `<figure data-size="${p.k}" style="--ar:${p.w}/${p.h}"><figcaption>${SIZE_LABEL[p.k]}</figcaption><button class="crop" data-src="strip/${s.id}.webp" aria-label="Enlarge ${esc(s.title)} on ${SIZE_LABEL[p.k]}"><img loading="lazy" decoding="async" src="strip/${s.id}.webp" alt="${esc(s.title)} on ${SIZE_LABEL[p.k]}" style="left:${(-p.x / p.w * 100).toFixed(4)}%;width:${(s.strip.W / p.w * 100).toFixed(4)}%;top:0"></button></figure>`).join('');
    return `<article class="step" id="s${s.id}"><header><span class="no">${Number(s.id)}</span><div><h3>${esc(s.title)}</h3><span class="who">${esc(s.who)}</span></div></header><p>${esc(s.caption)}</p><div class="shots">${shots}</div></article>`;
  }).join('');
  return `<section class="chapter" id="${c.id}"><header class="ch"><span class="chn">${esc((c.title.match(/^(\d+[ab]?)\./) || ['', 'A'])[1])}</span><div><h2>${esc(c.title.replace(/^\d+[ab]?\.\s*/, ''))}</h2><p class="who">${esc(c.who)}</p><p>${esc(c.intro)}</p></div></header>${steps}</section>`;
  }).join('');
}
(async () => {
await strips();
const chapters = render();
const html = `<title>Salon Journey Book</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
:root{--bg:#fbf7f6;--fg:#241c1f;--muted:#6a5d62;--line:#e8dcdb;--card:#ffffff;--accent:#a63a47;--accent-soft:#f6e1e3;--on-accent:#ffffff;--shot:#efe5e5;--sans:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;--head:"Space Grotesk",Inter,system-ui,sans-serif;--ui:#241c1f}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#171214;--fg:#f3e9ea;--muted:#b3a3a8;--line:#352a2e;--card:#211a1d;--accent:#e58a95;--accent-soft:#3a2328;--on-accent:#241c1f;--shot:#2a2125;--ui:#f3e9ea;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#171214;--fg:#f3e9ea;--muted:#b3a3a8;--line:#352a2e;--card:#211a1d;--accent:#e58a95;--accent-soft:#3a2328;--on-accent:#241c1f;--shot:#2a2125;--ui:#f3e9ea;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 var(--sans);padding-inline:max(16px,env(safe-area-inset-left,0px)) max(16px,env(safe-area-inset-right,0px))}
body::before{content:"";position:fixed;inset:0 0 auto;height:env(safe-area-inset-top,0px);background:var(--bg);z-index:30}
.wrap{max-width:1500px;margin:0 auto;padding-block:20px 80px}
.top{position:sticky;top:env(safe-area-inset-top,0px);z-index:20;background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--line);margin-inline:calc(-1*max(16px,env(safe-area-inset-left,0px)));padding:10px max(16px,env(safe-area-inset-left,0px))}
.top .in{max-width:1500px;margin:0 auto;display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center}
.top b{font:700 17px var(--head)}
.seg{display:inline-flex;flex-wrap:wrap;border:1px solid var(--line);border-radius:10px;padding:3px;background:var(--card)}
.seg button{font:600 14px var(--sans);min-height:36px;padding:0 14px;border:0;border-radius:8px;background:none;color:var(--muted);cursor:pointer}
.seg button[aria-pressed=true]{background:var(--accent);color:var(--on-accent)}
.toc{display:flex;gap:6px;overflow-x:auto;padding:2px 0;max-width:100%;scrollbar-width:thin}
.toc a{white-space:nowrap;font-size:13px;padding:6px 10px;border-radius:99px;border:1px solid var(--line);color:var(--fg);text-decoration:none;background:var(--card)}
.toc a:hover{border-color:var(--accent)}
h1{font:700 clamp(28px,5vw,44px)/1.1 var(--head);margin:28px 0 8px;text-wrap:balance}
.lead{max-width:70ch;color:var(--muted);margin:0 0 6px}
.chapter{margin-top:56px}
.ch{display:flex;gap:16px;align-items:flex-start;border-top:2px solid var(--fg);padding-top:14px;margin-bottom:18px}
.chn{font:700 clamp(32px,6vw,52px)/1 var(--head);color:var(--accent);min-width:1.4em}
.ch h2{font:700 clamp(22px,3.5vw,30px)/1.2 var(--head);margin:0}
.ch p{margin:4px 0 0;max-width:75ch;color:var(--muted)}
.ch .who{color:var(--accent);font-weight:600;font-size:13px;text-transform:uppercase;letter-spacing:.08em;margin-top:6px}
.step{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin:0 0 18px;min-width:0}
.step>header{display:flex;gap:12px;align-items:center}
.no{display:grid;place-items:center;min-width:34px;height:34px;padding:0 6px;border-radius:99px;background:var(--accent-soft);color:var(--accent);font:700 14px var(--head);font-variant-numeric:tabular-nums}
.step h3{margin:0;font:600 18px/1.25 var(--head)}
.who{font-size:13px;color:var(--muted)}
.step>p{margin:8px 0 14px;max-width:80ch}
.shots{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}
figure{margin:0;min-width:0}
figcaption{font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:600}
figure .crop{display:block;position:relative;width:100%;aspect-ratio:var(--ar);overflow:hidden;padding:0;border:1px solid var(--line);border-radius:10px;background:var(--shot);cursor:zoom-in}
figure .crop img{position:absolute;max-width:none;height:auto;display:block}
figure[data-size=phone]{flex:0 0 min(100%,390px)}
figure[data-size=tablet]{flex:0 1 min(100%,520px)}
figure[data-size=tabletL]{flex:0 1 min(100%,560px)}
figure[data-size=desktop]{flex:1 1 560px}
body[data-view=phone] figure:not([data-size=phone]),body[data-view=tablet] figure:not([data-size=tablet]):not([data-size=tabletL]),body[data-view=desktop] figure:not([data-size=desktop]){display:none}
body[data-view=tablet] figure[data-size=tablet],body[data-view=tablet] figure[data-size=tabletL]{flex:0 1 min(100%,640px)}
body[data-view=desktop] figure[data-size=desktop]{flex:1 1 100%}
.lb{position:fixed;inset:0;z-index:50;background:rgb(10 6 8/.88);display:grid;place-items:center;padding:16px;overflow:auto}
.lb .crop.big{border-radius:8px;border:0}
.lb button{position:fixed;top:max(12px,env(safe-area-inset-top,0px));right:12px;font:600 14px var(--sans);min-height:40px;padding:0 16px;border-radius:99px;border:0;background:var(--card);color:var(--fg);cursor:pointer}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
@media (max-width:560px){.step{padding:12px}.chn{min-width:0}}
</style>
<div class="top"><div class="in"><b>Salon journey book</b><div class="seg" role="group" aria-label="Screen size"><button data-v="all" aria-pressed="true">All sizes</button><button data-v="phone" aria-pressed="false">Phone</button><button data-v="tablet" aria-pressed="false">Tablet</button><button data-v="desktop" aria-pressed="false">Desktop</button></div><nav class="toc" aria-label="Chapters">${nav.join('')}</nav></div></div>
<main class="wrap">
<h1>One order, every screen, every person</h1>
<p class="lead">From setting up a salon to closing the day: ${total} steps in the order they happen, each shown on a phone, a tablet and a desktop. The customer chapters appear twice, once in Blush (soft pink) and once in Orchid (violet). Tap any screenshot to enlarge it.</p>
${chapters}
</main>
<script>
(function(){
  var b=document.body;b.setAttribute('data-view','all');
  var btns=[].slice.call(document.querySelectorAll('.seg button'));
  btns.forEach(function(x){x.addEventListener('click',function(){b.setAttribute('data-view',x.getAttribute('data-v'));btns.forEach(function(y){y.setAttribute('aria-pressed',y===x?'true':'false')});});});
  document.addEventListener('click',function(e){var bt=e.target.closest&&e.target.closest('.crop');if(!bt)return;var fg=bt.parentNode;var i=bt.querySelector('img');
    var lb=document.createElement('div');lb.className='lb';lb.setAttribute('role','dialog');lb.setAttribute('aria-label','Enlarged screenshot');
    var im=document.createElement('div');im.className='crop big';im.style.cssText=bt.style.cssText+';--ar:'+fg.style.getPropertyValue('--ar')+';width:min(100%,1500px);cursor:zoom-out;position:relative;overflow:hidden;aspect-ratio:'+fg.style.getPropertyValue('--ar');var ci=i.cloneNode(true);ci.style.cursor='zoom-out';im.appendChild(ci);var c=document.createElement('button');c.textContent='Close';
    lb.appendChild(im);lb.appendChild(c);document.body.appendChild(lb);
    var close=function(){lb.remove();document.removeEventListener('keydown',k)};var k=function(ev){if(ev.key==='Escape')close()};
    lb.addEventListener('click',close);document.addEventListener('keydown',k);c.focus();});
})();
</script>
`;
fs.writeFileSync(out, html);
console.log('book', total, 'steps ->', out);
})();
