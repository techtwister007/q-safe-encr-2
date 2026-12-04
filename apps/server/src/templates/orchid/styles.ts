import { base } from './base.ts';

/**
 * Orchid: lavender page with soft light streaks, frosted white cards, violet gradient actions, photo-led cards,
 * circular day and expert pickers. Tokens only; `--primary-2` is the light end of the gradient.
 */
const look = String.raw`
/* ═════════ Orchid look ═════════ */
:root{--r-card:22px;--r-btn:18px;--r-input:16px;--r-img:18px;--r-sheet:28px;--nav-h:72px;
  --primary-2:var(--primary);
  --grad:linear-gradient(120deg,var(--primary-2),var(--primary));
  --grad-deep:linear-gradient(120deg,var(--primary-deep),var(--primary-strong));
  --sh-card:0 16px 34px -20px rgb(var(--shadow-rgb)/.42),0 1px 2px rgb(var(--shadow-rgb)/.05);
  --sh-float:0 24px 44px -22px rgb(var(--shadow-rgb)/.5);
  --glass:rgb(255 255 255/.86)}
body{background:var(--background)}
.app::before{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;background:
  radial-gradient(760px 420px at 88% -8%,rgb(255 255 255/.8),transparent 62%),
  linear-gradient(112deg,transparent 0 20%,rgb(255 255 255/.34) 20% 31%,transparent 31% 55%,rgb(255 255 255/.26) 55% 62%,transparent 62%),
  linear-gradient(180deg,color-mix(in srgb,var(--primary) 9%,var(--background)),var(--background) 60%)}
h1,h2,h3{font-weight:700;letter-spacing:-.015em}
.card{background:var(--glass);border:1px solid rgb(255 255 255/.85);border-radius:var(--r-card);box-shadow:var(--sh-card);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.btn{background:var(--grad);border-radius:var(--r-btn);min-height:56px;font-weight:700;box-shadow:0 18px 30px -16px color-mix(in srgb,var(--primary) 75%,transparent)}
.btn:hover{background:var(--grad);filter:brightness(.96)}
.btn .circle{background:#fff;color:var(--primary-ink)}
.btn.soft{background:var(--primary-soft);color:var(--primary-ink)}.btn.ghost{background:rgb(255 255 255/.6);border-color:rgb(255 255 255/.9)}
.btn.sm{background:var(--grad-deep);border-radius:14px}.btn.sm.soft{background:var(--primary-soft)}.btn.sm.ghost{background:transparent}
.pill{background:var(--grad-deep);color:var(--on-primary-deep)}.pill.soft{background:var(--primary-soft);color:var(--primary-ink)}
.iconbtn{background:var(--glass);box-shadow:var(--sh-card)}.iconbtn.flat{background:transparent;box-shadow:none}
.input{background:var(--glass);border-color:rgb(255 255 255/.9);box-shadow:0 8px 22px -18px rgb(var(--shadow-rgb)/.5);border-radius:var(--r-input)}
.input:focus{border-color:var(--primary)}
.seg{background:rgb(255 255 255/.55);border-radius:18px}.seg>*{border-radius:14px}.seg>.on,.seg>[aria-selected=true]{background:var(--grad-deep);color:var(--on-primary-deep);box-shadow:0 10px 20px -12px rgb(var(--shadow-rgb)/.6)}
.tile{background:var(--primary-soft)}
.sec-head h2{font-size:18px;font-weight:800}.sec-head a{color:var(--primary-ink);font-weight:600}
.badge{background:var(--primary-soft)}

/* category chips: white pill with a round icon avatar; active = violet */
.chips{padding:6px 20px 14px}
.chips .chip,.chip{padding:5px 18px 5px 5px;min-height:46px;gap:10px;background:var(--glass);border:0;box-shadow:0 10px 22px -16px rgb(var(--shadow-rgb)/.55);font-weight:600;font-size:14px;color:var(--text)}
.chip .cico{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--primary-soft);color:var(--primary-ink)}
.chip .cico .ic{width:18px;height:18px}
.chips .chip.on,.chip.on,.chip[aria-current=true]{background:var(--grad-deep);color:var(--on-primary-deep);border:0}
.chip.on .cico,.chip[aria-current=true] .cico{background:rgb(255 255 255/.22);color:var(--on-primary-deep)}
.chip:not(:has(.cico)){padding:0 18px}

/* top row and search */
.otop{display:flex;align-items:center;gap:12px;padding:calc(env(safe-area-inset-top) + 18px) 0 6px}
.otop .hi{flex:1;min-width:0}.otop .hi small{display:block;font-size:13px;color:var(--muted);font-weight:500}.otop .hi b{display:block;font-size:22px;font-weight:800;letter-spacing:-.02em;line-height:1.2}
.iconbtn.bell{position:relative;width:46px;height:46px}.iconbtn.bell .dot{background:var(--accent);top:11px;right:12px;box-shadow:0 0 0 2px #fff}
.osearch{display:flex;gap:10px;margin:14px 0 4px}.osearch .field{position:relative;flex:1;margin:0}
.osearch .field>.ic{position:absolute;left:16px;top:50%;transform:translateY(-50%);color:var(--muted);z-index:1}.osearch .input{padding-left:46px;border-radius:999px;min-height:52px}
.osearch .go{width:52px;height:52px;border-radius:50%;background:var(--glass);color:var(--primary-ink);display:grid;place-items:center;border:0;box-shadow:0 10px 22px -16px rgb(var(--shadow-rgb)/.55);cursor:pointer;flex:none}

/* offer banner: photo under a violet wash */
.obanner{position:relative;overflow:hidden;border-radius:26px;min-height:176px;padding:22px;color:#fff;display:flex;flex-direction:column;justify-content:center;gap:2px;
  background:linear-gradient(100deg,rgb(76 37 160/.97) 0,rgb(104 58 205/.88) 40%,rgb(124 77 219/0) 80%),var(--img,linear-gradient(135deg,var(--primary-2),var(--primary))) right center/cover;box-shadow:var(--sh-float)}
.obanner small{font-size:14px;font-weight:600;opacity:.95}.obanner .big{font-size:36px;line-height:1.05;font-weight:800;letter-spacing:-.03em;margin:2px 0}.obanner .when{font-size:12.5px;opacity:.92;margin-bottom:12px}
.obanner .go{display:inline-flex;align-items:center;gap:10px;align-self:flex-start;min-height:44px;padding:5px 6px 5px 18px;border-radius:999px;background:#fff;color:var(--primary-ink);font-weight:700;font-size:14px}
.obanner .go .circle{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--grad-deep);color:#fff}
.obanner .code{position:absolute;right:16px;top:14px;font-size:11.5px;font-weight:700;letter-spacing:.08em;padding:5px 12px;border-radius:999px;background:rgb(255 255 255/.2);backdrop-filter:blur(6px)}

/* expert cards */
.experts{display:flex;gap:12px;overflow-x:auto;padding:6px 20px 14px;margin:0 -20px;scroll-padding-inline:20px;scrollbar-width:none;scroll-snap-type:x proximity}.experts::-webkit-scrollbar{display:none}
.expert{position:relative;flex:none;width:104px;scroll-snap-align:start;display:flex;flex-direction:column;align-items:center;gap:2px;padding:14px 8px 12px;border-radius:22px;background:var(--glass);border:2px solid transparent;box-shadow:var(--sh-card);color:var(--text);text-align:center;transition:border-color .2s,transform .15s var(--ease)}
.expert:active{transform:scale(.97)}.expert[aria-current=true]{border-color:var(--primary);background:#fff}
.expert .avatar{width:56px;height:56px;margin-bottom:6px}.expert .nm{font-weight:700;font-size:14px;line-height:1.2;max-width:100%}.expert .sub{font-size:12px;color:var(--muted);line-height:1.3}
.expert .chk{position:absolute;top:-6px;right:-4px;width:24px;height:24px;border-radius:50%;background:var(--grad-deep);color:#fff;display:none;place-items:center;border:2px solid #fff}
.expert[aria-current=true] .chk{display:grid}.expert .chk .ic{width:13px;height:13px;stroke-width:3}
.expert .rt{display:inline-flex;align-items:center;gap:3px;font-size:12px;font-weight:700}.expert .rt .ic{width:13px;height:13px;fill:#f5b301;color:#f5b301}

/* stylist cards on the home page */
.pro{flex:none;width:230px;display:flex;align-items:center;gap:12px;padding:12px;border-radius:22px;background:var(--glass);box-shadow:var(--sh-card);scroll-snap-align:start}
.pro .avatar{width:54px;height:54px}.pro .nm{font-weight:700;font-size:14.5px;line-height:1.2}.pro .role{font-size:12.5px;font-weight:600;color:var(--primary-ink)}.pro .meta{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted);margin-top:2px}
.pro .rt{display:inline-flex;align-items:center;gap:3px;font-weight:700;color:var(--text)}.pro .rt .ic{width:13px;height:13px;fill:#f5b301;color:#f5b301}

/* service photo cards (two columns) */
.sgrid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.scard{position:relative;display:flex;flex-direction:column;gap:8px;padding:8px 8px 12px;border-radius:22px;background:var(--glass);border:1px solid rgb(255 255 255/.85);box-shadow:var(--sh-card)}
.scard .media{aspect-ratio:4/3;border-radius:16px}.scard .nm{font-weight:700;font-size:14px;line-height:1.3;padding:0 4px;color:var(--text)}.scard .nm::after{content:"";position:absolute;inset:0;border-radius:22px}
.scard .meta{display:flex;align-items:center;gap:6px;padding:0 4px;font-size:12px;color:var(--muted)}.scard .meta .ic{width:14px;height:14px}
.scard .foot{display:flex;align-items:center;justify-content:space-between;padding:0 4px;gap:6px}.scard .price{font-size:15px;font-weight:800;color:var(--primary-ink)}
.addbtn{position:relative;z-index:2;display:grid;place-items:center;width:40px;height:40px;border-radius:50%;background:var(--grad-deep);color:#fff;border:0;cursor:pointer;box-shadow:0 10px 18px -10px rgb(var(--shadow-rgb)/.7);transition:transform .15s var(--ease)}
.addbtn::before{content:"";position:absolute;inset:-6px}.addbtn:active{transform:scale(.9)}.addbtn .ic{width:20px;height:20px;stroke-width:2.5}.addbtn .ic.on{display:none}.addbtn[aria-pressed=true]{background:#fff;color:var(--primary-ink);box-shadow:inset 0 0 0 2px var(--primary)}.addbtn[aria-pressed=true] .ic.off{display:none}.addbtn[aria-pressed=true] .ic.on{display:block}
.cartbar{position:fixed;left:14px;right:14px;bottom:calc(var(--nav-h) + env(safe-area-inset-bottom) + 12px);z-index:28;max-width:calc(var(--col) - 28px);margin:0 auto;display:flex;align-items:center;gap:12px;padding:10px 10px 10px 18px;border-radius:22px;background:var(--grad-deep);color:#fff;box-shadow:var(--sh-float);animation:rise .3s var(--ease) both}
.cartbar[hidden]{display:none}html.has-cartbar .app{padding-bottom:calc(var(--nav-h) + env(safe-area-inset-bottom) + 96px)}.cartbar .sum{flex:1;line-height:1.25;min-width:0}.cartbar .sum b{display:block;font-size:15px}.cartbar .sum span{font-size:12.5px;opacity:.92}
.cartbar a.go{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 18px;border-radius:16px;background:#fff;color:var(--primary-ink);font-weight:700;font-size:14.5px}

/* salon card on the home page */
.salon{display:flex;align-items:center;gap:14px;padding:10px;color:var(--text)}.salonimg{width:96px;height:96px;border-radius:18px;flex:none}
.salonbody{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px}.salonbody .nm{font-weight:800;font-size:15.5px;line-height:1.25}.salon .addr{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted);flex-wrap:wrap}.salon .addr .ic{width:15px;height:15px;flex:none}
.salon .rt{display:inline-flex;align-items:center;gap:3px;font-weight:700;color:var(--text)}.salon .rt .ic{fill:#f5b301;color:#f5b301}
a.pro{color:var(--text)}

/* services page header */
.otitle{display:flex;align-items:center;gap:12px;padding:calc(env(safe-area-inset-top) + 14px) 0 8px}.otitle h1{flex:1;text-align:center;font-size:19px;font-weight:800}.otitle .sp{width:46px}
.cat-title{font-weight:800;font-size:16px;color:var(--text)}
.tabsline{display:flex;gap:6px;border-bottom:1.5px solid rgb(var(--shadow-rgb)/.12);margin:6px 0 16px;overflow-x:auto;scrollbar-width:none}.tabsline::-webkit-scrollbar{display:none}
.tabsline a{position:relative;flex:none;padding:12px 14px;font-weight:600;font-size:14.5px;color:var(--muted);min-height:44px}.tabsline a[aria-current=true]{color:var(--primary-ink);font-weight:800}.tabsline a[aria-current=true]::after{content:"";position:absolute;left:10px;right:10px;bottom:-1.5px;height:3px;border-radius:3px;background:var(--grad-deep)}

/* detail hero + sheet */
.hero-img{border-radius:0 0 34px 34px}.hero-img .back{display:flex;gap:10px;right:16px}.hero-img .back .iconbtn:first-child{margin-right:auto}
.detail-body{background:var(--background);border-radius:32px 32px 0 0;margin-top:-32px;box-shadow:none}
.facts .fact{background:none}.fact b{font-weight:700}
.opt{background:var(--glass);border-color:rgb(255 255 255/.9);border-radius:16px;box-shadow:0 8px 20px -16px rgb(var(--shadow-rgb)/.5)}.opt:has(input:checked){background:var(--primary-soft);border-color:var(--primary)}
.member-note{background:var(--primary-soft)}

/* stepper */
.ostep{display:flex;align-items:flex-start;margin:4px 0 22px;padding:0 4px}
.ostep .st{position:relative;flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;font-size:11.5px;font-weight:600;color:var(--muted);text-align:center}
.ostep .st::before{content:"";position:absolute;top:10px;right:50%;width:100%;height:2px;background:rgb(var(--shadow-rgb)/.18)}.ostep .st:first-child::before{display:none}
.ostep .st i{position:relative;z-index:1;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--background);border:2px solid rgb(var(--shadow-rgb)/.25);color:#fff}
.ostep .st.done i,.ostep .st.now i{background:var(--grad-deep);border-color:transparent}.ostep .st.done::before,.ostep .st.now::before{background:var(--primary)}.ostep .st.now i::after{content:"";width:8px;height:8px;border-radius:50%;background:#fff}
.ostep .st.done,.ostep .st.now{color:var(--text)}.ostep .st i .ic{width:13px;height:13px;stroke-width:3}
.steps,.steps-label{display:none}

/* calendar: round days */
.cal{padding:14px 10px 12px}.cal-head{background:none;padding:0 4px;margin-bottom:12px;border-radius:0}.cal-head b{font-size:16px;font-weight:800}
.cal-head a,.cal-head span.nv{background:transparent;color:var(--text);width:40px;height:40px}.cal-head span.nv{opacity:.3}
.cal-grid .wd{font-size:11px;letter-spacing:.06em;text-transform:uppercase;font-weight:700;color:var(--muted)}
.day{width:42px;height:42px;min-height:42px;margin:4px auto;border-radius:50%;background:#fff;box-shadow:0 6px 14px -10px rgb(var(--shadow-rgb)/.6);font-weight:600;gap:0}
.day .dot{position:absolute;bottom:5px;width:4px;height:4px}.day.off{background:transparent;box-shadow:none;color:var(--muted);font-weight:500}
.day.today{box-shadow:inset 0 0 0 2px var(--primary)}.day.sel{background:var(--grad-deep);box-shadow:0 12px 20px -10px rgb(var(--shadow-rgb)/.8)}
.slot{background:#fff;border-color:transparent;box-shadow:0 8px 18px -14px rgb(var(--shadow-rgb)/.6);border-radius:16px}.slot:has(input:checked){background:var(--grad-deep);transform:scale(1.03)}
.legend{padding-left:12px}

/* tab bar: five tabs, white sheet */
.bottom-nav{padding:0}.bottom-nav .tabs{grid-template-columns:repeat(5,1fr);max-width:none;border-radius:28px 28px 0 0;height:calc(var(--nav-h) + env(safe-area-inset-bottom));padding-bottom:env(safe-area-inset-bottom);background:rgb(255 255 255/.96);backdrop-filter:blur(14px);box-shadow:0 -14px 34px -22px rgb(var(--shadow-rgb)/.55)}
.bottom-nav .ind{display:none}.bottom-nav a{font-size:11px;font-weight:600;gap:4px}.bottom-nav a[aria-current=page]{color:var(--primary-ink);font-weight:800}
.bottom-nav a[aria-current=page] .ic{fill:color-mix(in srgb,var(--primary) 22%,transparent);stroke-width:2.2}
.bottom-nav a[aria-current=page]::after{content:"";position:absolute;top:0;width:26px;height:3px;border-radius:0 0 4px 4px;background:var(--grad-deep)}
.cta-bar{background:rgb(255 255 255/.92);border-top:0;box-shadow:0 -16px 34px -24px rgb(var(--shadow-rgb)/.6)}
.cta-bar .sum b{color:var(--primary-ink);font-weight:800}

/* booking ticket */
.ticket{position:relative;background:#fff;border-radius:28px;box-shadow:var(--sh-float);padding:22px 22px 18px;margin-top:-40px}
.ticket .brand{display:flex;align-items:center;gap:12px;margin-bottom:14px}.ticket .brand .tile{width:44px;height:44px}.ticket .brand b{font-size:15px;line-height:1.25}.ticket .brand small{display:block;color:var(--muted);font-size:12.5px;font-weight:500}
.ticket .cut{position:relative;height:0;border-top:2px dashed rgb(var(--shadow-rgb)/.22);margin:16px -22px}
.ticket .cut::before,.ticket .cut::after{content:"";position:absolute;top:-13px;width:24px;height:24px;border-radius:50%;background:var(--background)}.ticket .cut::before{left:-12px}.ticket .cut::after{right:-12px}
.ticket .barcode{display:block;width:100%;height:64px;margin:14px 0 4px;color:var(--text)}.ticket .code{text-align:center;font-size:12px;letter-spacing:.3em;color:var(--muted);font-weight:600}
.done-hero{background:var(--grad-deep);padding-bottom:78px}.done-hero .check-ring{background:#fff}.done-hero .check-ring svg{stroke:var(--primary)}
.mycard{background:var(--grad-deep)}.banner{background:var(--grad-deep)}
.splash{background:var(--splash-bg,linear-gradient(160deg,var(--primary-2),var(--primary)))}.splash .nm{color:var(--splash-ink,#fff)}.splash .dots i{background:var(--splash-ink,#fff)}
.welcome{background:#150d2e}.welcome h1 em{color:#d6c4ff}.welcome .btn{background:var(--grad)}
.welcome .bg::after{background:linear-gradient(180deg,rgb(20 10 50/.4) 0,rgb(20 10 50/.15) 30%,rgb(26 12 66/.86) 78%,rgb(26 12 66/.96) 100%)}
.svc-head{background:var(--grad-deep)}.svc-sheet{background:var(--background)}
.topbar{background:rgb(255 255 255/.7)}.topbar nav a:hover,.topbar nav a[aria-current=page]{background:var(--primary-soft)}.topbar .acts .btn{background:var(--grad-deep)}
.menu{background:var(--glass);border-radius:22px}.rowcard{background:var(--glass);border-radius:22px}.svc-list{background:var(--glass)}.pick{background:var(--glass)}.pick:has(input:checked){background:#fff}
.search .go{background:var(--grad-deep)}

@media (min-width:1024px){
  .otop,.osearch.m,.cartbar{display:none}
  .sgrid{grid-template-columns:repeat(3,1fr);gap:20px}.pro{width:auto}
  .obanner{min-height:220px;padding:34px 38px}.obanner .big{font-size:48px}.obanner small{font-size:16px}
  .dhero h1 em{color:var(--primary-ink)}.dsvc{background:var(--glass)}.dstaff{background:var(--glass)}
  .experts{margin:0;padding-left:0;flex-wrap:wrap;overflow:visible}
  .ostep{max-width:560px}
  .cta-bar{background:none;box-shadow:none}
}
`;
export const css = base + look;
