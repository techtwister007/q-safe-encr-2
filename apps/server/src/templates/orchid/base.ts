// Structural base shared with Blush (components, layout, desktop grid). The Orchid look is in styles.ts, which loads after this.
export const base = String.raw`
@font-face{font-family:"Plus Jakarta Sans";font-weight:400;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-400.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Plus Jakarta Sans";font-weight:400;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-ext-400.woff2) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
@font-face{font-family:"Plus Jakarta Sans";font-weight:500;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-500.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Plus Jakarta Sans";font-weight:500;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-ext-500.woff2) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
@font-face{font-family:"Plus Jakarta Sans";font-weight:600;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-600.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Plus Jakarta Sans";font-weight:600;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-ext-600.woff2) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
@font-face{font-family:"Plus Jakarta Sans";font-weight:700;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-700.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Plus Jakarta Sans";font-weight:700;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-ext-700.woff2) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
@font-face{font-family:"Plus Jakarta Sans";font-weight:800;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-800.woff2) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Plus Jakarta Sans";font-weight:800;font-style:normal;font-display:swap;src:url(/static/fonts/jakarta-latin-ext-800.woff2) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}

:root{
  --r-card:16px;--r-btn:12px;--r-pill:999px;--r-img:16px;--r-sheet:24px;--r-input:12px;
  --sh-card:0 8px 28px -14px rgb(var(--shadow-rgb)/.16),0 1px 2px rgb(var(--shadow-rgb)/.04);
  --sh-float:0 20px 44px -20px rgb(var(--shadow-rgb)/.34);
  --nav-h:68px;--mv:14px;--ease:cubic-bezier(.22,.8,.3,1);
  --font:"Plus Jakarta Sans",Poppins,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --col:680px;
}
[hidden]{display:none!important}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;font-family:var(--font);font-size:15px;line-height:1.55;color:var(--text);background:linear-gradient(180deg,color-mix(in srgb,var(--primary) 13%,var(--background)) 0,var(--background) 420px) no-repeat,var(--background);-webkit-font-smoothing:antialiased;overflow-x:hidden}
h1,h2,h3,h4{font-family:var(--font);font-weight:600;line-height:1.25;margin:0;letter-spacing:-.01em;overflow-wrap:anywhere}
p{margin:0}a{color:var(--primary-ink);text-decoration:none}img{max-width:100%;display:block}button,input,select,textarea{font:inherit;color:inherit}
:focus-visible{outline:3px solid color-mix(in srgb,var(--focus) 55%,transparent);outline-offset:2px;border-radius:var(--r-btn)}
.ic{width:22px;height:22px;flex:none;vertical-align:middle}.ic.sm{width:18px;height:18px}.ic.lg{width:28px;height:28px}
.sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.muted{color:var(--muted)}.nowrap{white-space:nowrap}.clamp2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.clamp1{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stack{display:flex;flex-direction:column}.row{display:flex;align-items:center;gap:12px}.grow{flex:1;min-width:0}.between{justify-content:space-between}.gap8{gap:8px}.gap16{gap:16px}.gap24{gap:24px}
.m-only{display:block}.d-only{display:none}
.accent-word{color:var(--primary-ink)}

/* ───────── motion ───────── */
@keyframes rise{from{opacity:0;transform:translateY(var(--mv))}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes pop{from{opacity:0;transform:scale(calc(1 - var(--mv)/100))}to{opacity:1;transform:none}}
@keyframes slideup{from{transform:translateY(100%)}to{transform:none}}
@keyframes slidein{from{transform:translateX(100%)}to{transform:none}}
@keyframes breathe{0%,100%{transform:scale(1);opacity:.92}50%{transform:scale(calc(1 + var(--mv)/280));opacity:1}}
@keyframes shimmer{to{background-position:-200% 0}}
@keyframes draw{to{stroke-dashoffset:0}}
@keyframes confetti{0%{opacity:0;transform:translate(0,0) rotate(0) scale(.4)}12%{opacity:1}100%{opacity:0;transform:translate(var(--x),var(--y)) rotate(var(--r)) scale(1)}}
@keyframes vt-in{from{opacity:0;transform:translateY(calc(var(--mv)/2))}}
@keyframes vt-out{to{opacity:0}}
.rise{animation:rise .38s var(--ease) both;animation-delay:calc(var(--i,0)*45ms)}
.pop{animation:pop .3s var(--ease) both}
@view-transition{navigation:auto}
::view-transition-old(root){animation:vt-out .16s ease-out both}
::view-transition-new(root){animation:vt-in .26s var(--ease) both}
.bottom-nav{view-transition-name:bottom-nav}
.skeleton,.img-wait{background:linear-gradient(100deg,var(--primary-soft) 30%,color-mix(in srgb,var(--primary-soft) 40%,var(--surface)) 50%,var(--primary-soft) 70%);background-size:200% 100%;animation:shimmer 1.3s linear infinite}
@media (prefers-reduced-motion:reduce){:root{--mv:0px;scroll-behavior:auto}*,*::before,*::after{transition-duration:.01ms!important;animation-iteration-count:1!important;scroll-behavior:auto!important}.skeleton,.img-wait{animation:none}.confetti{display:none}}

/* ───────── buttons, inputs ───────── */
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:54px;padding:0 22px;border:0;border-radius:var(--r-btn);background:var(--primary);color:var(--on-primary);font-weight:700;font-size:18.7px;letter-spacing:.005em;cursor:pointer;text-align:center;transition:transform .15s var(--ease),background-color .15s,box-shadow .15s;box-shadow:0 12px 24px -12px rgb(var(--shadow-rgb)/.55)}
.btn:hover{background:color-mix(in srgb,var(--primary) 90%,#000)}.btn:active{transform:scale(.97)}
.btn[disabled],.btn.disabled{opacity:.45;pointer-events:none;box-shadow:none}
.btn .circle{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#fff;color:var(--primary-ink)}
.btn.auto{width:auto;display:inline-flex}
.btn.soft{background:var(--primary-soft);color:var(--primary-ink);box-shadow:none;font-size:16px;font-weight:600}.btn.soft:hover{background:color-mix(in srgb,var(--primary-soft) 70%,var(--primary))}
.btn.ghost{background:transparent;color:var(--primary-ink);box-shadow:none;border:1.5px solid var(--border);font-size:16px;font-weight:600}.btn.ghost:hover{background:var(--surface-alt)}
.btn.light{background:#fff;color:#1b1517;box-shadow:none}.btn.danger{font-size:16px}
.btn.danger{background:transparent;color:var(--text);border:1.5px solid var(--border);box-shadow:none}
.btn.sm{min-height:44px;font-size:14px;font-weight:600;padding:0 18px;width:auto;display:inline-flex;background:var(--primary-deep);color:var(--on-primary-deep)}.btn.sm.soft{background:var(--primary-soft);color:var(--primary-ink)}.btn.sm.ghost{background:transparent;color:var(--primary-ink)}
.pill{position:relative;display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:0 18px;border-radius:var(--r-pill);background:var(--primary-deep);color:var(--on-primary-deep);font-weight:600;font-size:13.5px;border:0;cursor:pointer;transition:transform .15s var(--ease),background-color .15s;white-space:nowrap}
.pill::before{content:"";position:absolute;inset:-6px -4px}.pill:active{transform:scale(.95)}.pill:hover{background:var(--primary-strong)}.pill.soft:hover{background:color-mix(in srgb,var(--primary-soft) 70%,var(--primary))}
.pill.soft{background:var(--primary-soft);color:var(--primary-ink)}
.iconbtn{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;border:0;background:var(--surface);color:var(--text);box-shadow:var(--sh-card);cursor:pointer;transition:transform .15s var(--ease)}.iconbtn:active{transform:scale(.93)}
.field{display:flex;flex-direction:column;gap:6px;margin-bottom:16px}
.field>label,.label{font-weight:500;font-size:13.5px;color:var(--text)}
.input{width:100%;min-height:52px;color:var(--text);padding:0 16px;border:1.5px solid var(--border);border-radius:var(--r-input);background:var(--surface);font-size:16px;transition:border-color .15s,box-shadow .15s}
.input::placeholder{color:var(--muted)}.input:focus{outline:none;border-color:var(--primary);box-shadow:0 0 0 4px color-mix(in srgb,var(--primary) 18%,transparent)}
textarea.input{padding:12px 16px;min-height:96px}
.hint{font-size:13px;color:var(--muted)}.error{font-size:13.5px;color:var(--text);background:color-mix(in srgb,var(--accent) 12%,var(--surface));border:1px solid color-mix(in srgb,var(--accent) 35%,transparent);padding:12px 14px;border-radius:var(--r-btn);display:flex;gap:10px;align-items:flex-start}
.error .ic{color:var(--accent-ink);margin-top:2px}
.check{display:flex;gap:12px;align-items:flex-start;font-size:13.5px;line-height:1.5;color:var(--text);cursor:pointer}
.check input{appearance:none;flex:none;width:24px;height:24px;margin:0;border:1.5px solid var(--muted);border-radius:8px;background:var(--surface);display:grid;place-items:center;cursor:pointer;transition:background-color .15s,border-color .15s}
.check input:checked{background:var(--primary);border-color:var(--primary)}
.check input:checked::after{content:"";width:10px;height:6px;border-left:2.5px solid var(--on-primary);border-bottom:2.5px solid var(--on-primary);transform:rotate(-45deg) translate(1px,-1px)}
.seg{display:flex;padding:4px;border-radius:14px;background:var(--primary-soft);gap:4px}
.seg>*{flex:1;display:grid;place-items:center;min-height:44px;border-radius:11px;font-weight:600;font-size:14.5px;color:var(--primary-ink);background:transparent;border:0;cursor:pointer;transition:background-color .2s,box-shadow .2s,color .2s}
.seg>.on,.seg>[aria-selected=true]{background:var(--surface);box-shadow:var(--sh-card);color:var(--text)}
.chips{scroll-padding-inline:20px;display:flex;gap:10px;overflow-x:auto;padding:4px 20px 8px;margin:0 -20px;scrollbar-width:none;scroll-snap-type:x proximity}.chips::-webkit-scrollbar{display:none}
.chip{display:inline-flex;align-items:center;gap:8px;flex:none;min-height:44px;padding:0 18px;border-radius:var(--r-pill);background:var(--surface);border:1.5px solid var(--border);color:var(--text);font-weight:500;font-size:14px;cursor:pointer;scroll-snap-align:start;transition:background-color .2s,border-color .2s,color .2s,transform .15s var(--ease);white-space:nowrap}
.chip:active{transform:scale(.96)}.chip.on,.chip[aria-pressed=true],.chip[aria-current=true]{background:var(--primary-deep);border-color:var(--primary-deep);color:var(--on-primary-deep)}
.tile{display:grid;place-items:center;width:48px;height:48px;border-radius:50%;background:var(--primary-soft);color:var(--primary-ink);flex:none}
.tile.sq{border-radius:14px}.tile.lg{width:64px;height:64px}
.badge{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:var(--r-pill);font-size:12.5px;font-weight:600;background:var(--primary-soft);color:var(--primary-ink)}
.badge.ok{background:color-mix(in srgb,#2e7d5b 14%,var(--surface));color:#1d5e41}.badge.warn{background:color-mix(in srgb,#b7791f 16%,var(--surface));color:#7a4d0b}.badge.off{background:var(--surface-alt);color:var(--text)}
.switch{position:relative;display:inline-block;width:52px;height:32px;flex:none}.switch input{appearance:none;position:absolute;inset:0;margin:0;width:100%;height:100%;border-radius:var(--r-pill);background:var(--border);cursor:pointer;transition:background-color .2s}
.switch input:checked{background:var(--primary)}.switch input::after{content:"";position:absolute;top:4px;left:4px;width:24px;height:24px;border-radius:50%;background:var(--surface);box-shadow:0 2px 6px rgb(0 0 0/.25);transition:transform .2s var(--ease)}.switch input:checked::after{transform:translateX(20px)}

/* ───────── cards & media ───────── */
.card{background:var(--surface);border-radius:20px;box-shadow:var(--sh-card);padding:18px}
.card.flat{box-shadow:none}.card.pad0{padding:0;overflow:hidden}
.media{position:relative;overflow:hidden;background:var(--primary-soft);border-radius:var(--r-img)}
.media.fill{position:absolute;inset:0;border-radius:0}.media.fill img{position:absolute;inset:0}
.media img{width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .35s}.media img.loaded{opacity:1}
.ph{position:absolute;inset:0;display:grid;place-items:center;color:var(--primary-ink);background:radial-gradient(120% 120% at 20% 10%,color-mix(in srgb,var(--primary) 26%,var(--surface)) 0,var(--primary-soft) 55%,color-mix(in srgb,var(--accent) 10%,var(--surface)) 100%)}
.ph .ic{width:34%;height:34%;max-width:56px;max-height:56px;opacity:.75}
.avatar{position:relative;width:56px;height:56px;border-radius:50%;overflow:hidden;flex:none;background:var(--primary-soft);display:grid;place-items:center;font-weight:600;color:var(--primary-ink);font-size:18px}
.avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.avatar.lg{width:72px;height:72px;font-size:22px}.avatar.xl{width:88px;height:88px;font-size:26px}
.thumb{width:68px;height:68px;border-radius:14px;flex:none}
.rating{display:inline-flex;align-items:center;gap:4px;font-weight:600;font-size:13.5px}.rating .ic{width:16px;height:16px;fill:currentColor;color:#d99100}
.price{font-weight:600;color:var(--primary-ink);white-space:nowrap}
.sec-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:28px 0 14px}.sec-head h2{font-size:19px}.sec-head a{font-weight:500;font-size:14px;min-height:44px;display:inline-flex;align-items:center}
.list{display:flex;flex-direction:column;gap:12px}
.rowcard{display:flex;align-items:center;gap:14px;padding:12px;background:var(--surface);border-radius:var(--r-card);box-shadow:var(--sh-card);}
.rowcard .t{font-weight:600;font-size:15px;line-height:1.3}.rowcard .s{font-size:13px;color:var(--muted)}
.divider{height:1px;background:var(--border);margin:14px 0;border:0}
.kv{display:flex;justify-content:space-between;gap:16px;padding:6px 0;font-size:14.5px}.kv .v{font-weight:500;text-align:right}.kv.total{font-weight:600;font-size:17px;padding-top:12px;margin-top:6px;border-top:1.5px dashed var(--border)}.kv .neg{color:var(--primary-ink)}
.empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:12px;padding:36px 20px}.empty .tile{width:72px;height:72px}.empty h3{font-size:17px}.empty p{color:var(--muted);max-width:30ch}

/* ───────── app shell (mobile) ───────── */
.app{min-height:100dvh;padding-bottom:calc(var(--nav-h) + env(safe-area-inset-bottom) + 20px)}
.app.nonav{padding-bottom:calc(env(safe-area-inset-bottom) + 20px)}
.app.sticky-cta{padding-bottom:calc(112px + env(safe-area-inset-bottom))}
.page{width:100%;max-width:var(--col);margin:0 auto;padding:0 20px}
.page.wide{max-width:none}
.appbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:12px;padding:calc(env(safe-area-inset-top) + 12px) 20px 12px;background:color-mix(in srgb,var(--background) 88%,transparent);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);max-width:var(--col);margin:0 auto}
.appbar h1{font-size:18px;flex:1;text-align:center}.appbar .sp{width:44px}
.bottom-nav{position:fixed;left:0;right:0;bottom:0;z-index:30;padding:0 10px calc(env(safe-area-inset-bottom) + 6px);pointer-events:none}
.bottom-nav .tabs{position:relative;display:grid;grid-template-columns:repeat(4,1fr);max-width:var(--col);height:var(--nav-h);margin:0 auto;background:var(--surface);border-radius:22px;box-shadow:0 -4px 24px -10px rgb(var(--shadow-rgb)/.22);pointer-events:auto}
.bottom-nav a{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:11.5px;font-weight:500;color:var(--muted);min-height:44px;transition:color .2s}
.bottom-nav a[aria-current=page]{color:var(--primary-ink);font-weight:600}.bottom-nav a .ic{width:22px;height:22px}
.bottom-nav .ind{position:absolute;top:0;height:3px;left:calc(var(--idx,0)*25% + 12.5% - 14px);width:28px;border-radius:0 0 4px 4px;background:var(--primary);transition:left .3s var(--ease);view-transition-name:nav-ind}
.cta-bar{position:fixed;left:0;right:0;bottom:0;z-index:25;padding:14px 20px calc(env(safe-area-inset-bottom) + 14px);background:color-mix(in srgb,var(--surface) 94%,transparent);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:0 -12px 30px -18px rgb(var(--shadow-rgb)/.35);border-top:1px solid var(--border)}
.cta-bar>div{max-width:calc(var(--col) - 40px);margin:0 auto;display:flex;align-items:center;gap:16px}
.cta-bar .sum{display:flex;flex-direction:column;line-height:1.2;white-space:nowrap}.cta-bar .sum b{font-size:18px;color:var(--primary-ink)}.cta-bar .sum span{font-size:12.5px;color:var(--muted)}

/* ───────── splash ───────── */
.splash{position:fixed;inset:0;z-index:100;display:none;flex-direction:column;align-items:center;justify-content:center;gap:22px;padding:24px;text-align:center;background:var(--splash-bg,linear-gradient(165deg,var(--primary-soft),var(--background) 70%));transition:opacity .35s ease-out,visibility .35s}
html.splash-on .splash{display:flex}.splash.done{opacity:0;visibility:hidden;pointer-events:none}
.splash .mark{width:min(58vw,220px);height:min(58vw,220px);display:grid;place-items:center;animation:breathe 2.4s ease-in-out infinite}
.splash .mark img{max-width:100%;max-height:100%;object-fit:contain}.splash .mark .lottie{width:100%;height:100%}
.splash .nm{font-family:var(--font);font-weight:600;font-size:clamp(26px,8vw,38px);line-height:1.15;color:var(--splash-ink,var(--text));max-width:14ch;overflow-wrap:anywhere}
.splash .dots{display:flex;gap:8px}.splash .dots i{width:8px;height:8px;border-radius:50%;background:var(--primary);opacity:.3;animation:breathe 1.2s ease-in-out infinite}.splash .dots i:nth-child(2){animation-delay:.15s}.splash .dots i:nth-child(3){animation-delay:.3s}

/* ───────── welcome ───────── */
.welcome{position:relative;min-height:100dvh;display:flex;flex-direction:column;justify-content:flex-end;color:#fff;background:#1b1517;overflow:hidden}
.welcome .bg{position:absolute;inset:0}.welcome .bg img{width:100%;height:100%;object-fit:cover}
.welcome .bg::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgb(20 12 14/.35) 0,rgb(20 12 14/.15) 30%,rgb(20 12 14/.82) 78%,rgb(20 12 14/.94) 100%)}
.welcome .brand{position:absolute;top:calc(env(safe-area-inset-top) + 20px);left:20px;right:20px;display:flex;align-items:center;gap:10px;font-weight:600;z-index:2}
.welcome .brand .lg{flex:none;font-size:13px;letter-spacing:-.02em;width:40px;height:40px;border-radius:50%;background:#fff;display:grid;place-items:center;overflow:hidden;color:#1b1517}.welcome .brand .lg img{width:100%;height:100%;object-fit:cover}
.welcome .inner{position:relative;z-index:2;padding:0 24px calc(env(safe-area-inset-bottom) + 28px);max-width:var(--col);margin:0 auto;width:100%}
.welcome h1{font-size:clamp(34px,10vw,46px);line-height:1.1;font-weight:600;margin-bottom:12px;letter-spacing:-.02em}
.welcome h1 em{font-style:normal;color:color-mix(in srgb,var(--primary) 70%,#fff)}
.welcome p.sub{color:rgb(255 255 255/.86);margin-bottom:28px;font-size:15.5px;max-width:42ch}
.welcome .link{display:flex;justify-content:center;align-items:center;min-height:52px;margin-top:6px;color:#fff;font-weight:500;text-decoration:underline;text-underline-offset:4px;text-decoration-color:rgb(255 255 255/.55)}
.welcome .btn{background:var(--primary);color:var(--on-primary);justify-content:space-between;padding:0 12px 0 26px}

/* ───────── home ───────── */
.hello{display:flex;align-items:center;gap:14px;padding:calc(env(safe-area-inset-top) + 22px) 0 6px}
.hello h1{font-size:21px;line-height:1.25}.hello .sub{font-size:13.5px;color:var(--muted)}
.hello .avatar{width:52px;height:52px}
.search{display:flex;gap:10px;margin-top:18px}.search .input{flex:1;padding-left:48px;border-color:transparent;box-shadow:var(--sh-card);background:var(--surface) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='22' height='22' viewBox='0 0 24 24' fill='none' stroke='%23998' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m20 20-3.5-3.5'/%3E%3C/svg%3E") no-repeat 16px center}
.search .go{width:52px;min-height:52px;border-radius:var(--r-btn);background:var(--primary);color:var(--on-primary);box-shadow:0 10px 20px -10px rgb(var(--shadow-rgb)/.6);display:grid;place-items:center;border:0;cursor:pointer;flex:none;transition:transform .15s var(--ease)}.search .go:active{transform:scale(.94)}
.hscroll{scroll-padding-inline:20px;display:flex;gap:14px;overflow-x:auto;padding:4px 20px 18px;margin:0 -20px;scroll-snap-type:x proximity;scrollbar-width:none}.hscroll::-webkit-scrollbar{display:none}
.pop-card{flex:none;width:150px;scroll-snap-align:start;display:flex;flex-direction:column;gap:8px;padding:14px;background:var(--surface);border-radius:18px;box-shadow:var(--sh-card)}.pop-card .tile{width:40px;height:40px}.pop-card .tile .ic{width:20px;height:20px}
.pop-card .n{font-weight:600;font-size:14px;line-height:1.3}.pop-card .f{display:flex;flex-direction:column;align-items:flex-start;gap:10px;margin-top:auto}
.banner{position:relative;overflow:hidden;border-radius:22px;padding:24px 22px 24px;color:var(--on-primary-deep);background:linear-gradient(105deg,var(--primary-deep) 0,var(--primary-deep) 38%,var(--primary) 100%);box-shadow:var(--sh-float);min-height:196px}
.banner .art{position:absolute;right:-24px;top:-10px;bottom:-10px;width:62%;max-width:300px;object-fit:cover;object-position:left center;pointer-events:none;opacity:.95;-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 45%);mask-image:linear-gradient(90deg,transparent 0,#000 45%)}
.banner>*:not(.art){position:relative;z-index:1}.banner h3{font-size:24px;line-height:1.15;margin:6px 0 6px;max-width:11ch}.banner .sub{font-size:14px;opacity:.95;max-width:20ch}
.banner .code{display:inline-flex;align-items:center;gap:8px;margin:12px 0 14px;padding:5px 12px;border-radius:var(--r-pill);background:color-mix(in srgb,var(--on-primary-deep) 18%,transparent);font-weight:600;font-size:12.5px;letter-spacing:.06em}
.banner .eyebrow{font-size:11.5px;font-weight:600;letter-spacing:.1em;text-transform:uppercase;opacity:.95}.banner .btn{background:#fff;color:var(--primary-ink);width:auto;min-height:44px;display:inline-flex;font-size:14.5px;font-weight:600;box-shadow:none;padding:0 18px}
.banner.dark-on{color:#fff}
.upcoming{display:flex;flex-direction:column;gap:14px}.upcoming .when{display:flex;gap:14px;align-items:center}
.datebox{display:flex;flex-direction:column;align-items:center;justify-content:center;width:62px;height:66px;border-radius:16px;background:var(--primary-soft);color:var(--primary-ink);flex:none;line-height:1.1}.datebox b{font-size:22px}.datebox span{font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.05em}
.teaser{display:flex;align-items:center;gap:14px;padding:16px;border-radius:var(--r-card);background:linear-gradient(120deg,var(--primary-soft),color-mix(in srgb,var(--accent) 8%,var(--surface)));border:1px solid color-mix(in srgb,var(--primary) 15%,transparent)}

/* ───────── services ───────── */
.title-block{padding:calc(env(safe-area-inset-top) + 24px) 0 4px}.title-block h1{font-size:24px}.title-block p{color:var(--muted);margin-top:4px;font-size:14px}
.svc-list{display:flex;flex-direction:column;margin-top:10px;background:var(--surface);border-radius:20px;box-shadow:var(--sh-card);padding:4px 16px}
.svc{display:flex;align-items:center;gap:14px;padding:14px 0;border-bottom:1px solid var(--border);transition:background-color .2s}.svc:last-child{border-bottom:0}
.svc .thumb{position:relative;overflow:hidden}.svc .info{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.svc{position:relative}.svc .info a.nm::after{content:"";position:absolute;inset:0}.svc .side{position:relative;z-index:1}.svc .info a.nm{font-weight:600;font-size:15px;line-height:1.3;color:var(--text)}.svc .info .sb{font-size:12.5px;color:var(--muted)}
.svc .side{display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex:none}
.cat-title{font-size:15px;font-weight:600;margin:22px 0 0;color:var(--text);text-transform:none}
.svc[hidden],.cat-block[hidden]{display:none}

/* ───────── service detail ───────── */
.hero-img{position:relative;height:min(62vw,340px);border-radius:0 0 28px 28px;overflow:hidden;max-width:var(--col);margin:0 auto}
.hero-img>.media,.dhero .visual>.media{position:absolute;inset:0;border-radius:0}.hero-img .back{position:absolute;top:calc(env(safe-area-inset-top) + 14px);left:16px;z-index:2}
.page.detail-wrap{padding:0}.detail-body{padding:0 20px}.bottom-nav .tabs.none .ind{display:none}
.detail-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;margin:22px 0 14px}.detail-head h1{font-size:24px;flex:1}.detail-head .price{font-size:21px}
.facts{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:6px}.fact{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;padding:14px 8px;border-radius:var(--r-card);background:var(--surface);box-shadow:var(--sh-card);font-size:12.5px;color:var(--muted);line-height:1.3}.fact b{display:block;color:var(--text);font-size:13.5px;font-weight:600}
.opt-list{display:flex;flex-wrap:wrap;gap:10px}.opt{position:relative;display:flex;align-items:center;gap:8px;min-height:48px;padding:6px 18px;border-radius:var(--r-btn);border:1.5px solid var(--border);background:var(--surface);cursor:pointer;font-weight:500;transition:border-color .2s,background-color .2s,transform .15s var(--ease)}
.opt input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}.opt:has(input:checked){border-color:var(--primary);background:var(--primary-soft);color:var(--text)}.opt:has(input:focus-visible){outline:3px solid color-mix(in srgb,var(--focus) 55%,transparent);outline-offset:2px}.opt:active{transform:scale(.97)}
.opt small{color:var(--muted);font-weight:400;font-size:12.5px}.opt .pr{color:var(--primary-ink);font-weight:600}
.member-note{display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:var(--r-btn);background:var(--primary-soft);font-size:13.5px;font-weight:500;color:var(--text)}

/* ───────── booking flow ───────── */
.steps{display:flex;align-items:center;gap:8px;padding:2px 0 18px}.steps i{flex:1;height:6px;border-radius:var(--r-pill);background:var(--primary-soft);position:relative;overflow:hidden}.steps i.on::after{content:"";position:absolute;inset:0;background:var(--primary);border-radius:inherit;animation:slidein .5s var(--ease) both}
.steps-label{font-size:13px;color:var(--muted);margin-bottom:6px}
.pick{position:relative;display:flex;align-items:center;gap:14px;padding:14px;border-radius:var(--r-card);background:var(--surface);border:1.5px solid transparent;box-shadow:var(--sh-card);cursor:pointer;transition:border-color .2s,transform .15s var(--ease),background-color .2s}
.pick input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer;width:100%;height:100%}
.pick:has(input:checked){border-color:var(--primary);background:color-mix(in srgb,var(--primary-soft) 30%,var(--surface))}.pick:active{transform:scale(.985)}.pick:has(input:focus-visible){outline:3px solid color-mix(in srgb,var(--focus) 55%,transparent);outline-offset:2px}
.pick .radio{width:24px;height:24px;border-radius:50%;border:2px solid var(--muted);flex:none;display:grid;place-items:center;transition:border-color .2s}
.pick:has(input:checked) .radio{border-color:var(--primary)}.pick .radio::after{content:"";width:12px;height:12px;border-radius:50%;background:var(--primary);transform:scale(0);transition:transform .2s var(--ease)}.pick:has(input:checked) .radio::after{transform:scale(1)}
.pick .nm{font-weight:600;font-size:15.5px;line-height:1.3}.pick .tt{font-size:13px;color:var(--muted)}.tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.tag{font-size:12px;padding:3px 10px;border-radius:var(--r-pill);background:var(--primary-soft);color:var(--primary-ink);font-weight:500}
.cal{padding:14px 6px 10px}.cal-head,.legend{margin-left:8px;margin-right:8px}.cal-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 6px 6px 16px;margin-bottom:10px;border-radius:var(--r-pill);background:var(--primary-soft)}.cal-head b{font-size:15.5px}
.cal-head a,.cal-head span.nv{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--surface);color:var(--primary-ink)}.cal-head span.nv{opacity:.35}
.cal-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:0;text-align:center}.cal-grid .wd{font-size:12px;color:var(--muted);font-weight:500;padding:6px 0}
.day{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:46px;border-radius:14px;font-weight:500;font-size:14.5px;color:var(--text);background:transparent;border:0;transition:background-color .2s,color .2s,transform .15s var(--ease)}
.day:active{transform:scale(.92)}.day .dot{width:5px;height:5px;border-radius:50%;background:var(--primary)}.day.off{color:var(--muted);font-weight:400;pointer-events:none}.day.off .dot{display:none}
.day.today{box-shadow:inset 0 0 0 1.5px var(--primary)}.day.sel{background:var(--primary-deep);color:var(--on-primary-deep);box-shadow:0 8px 18px -8px rgb(var(--shadow-rgb)/.6)}.day.sel .dot{background:var(--on-primary-deep)}
.slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:10px}
.slot{position:relative;display:grid;place-items:center;min-height:46px;border-radius:var(--r-pill);border:1.5px solid var(--border);background:var(--surface);font-weight:500;font-size:14.5px;cursor:pointer;transition:background-color .2s,border-color .2s,color .2s,transform .15s var(--ease)}
.slot input{position:absolute;opacity:0;inset:0;margin:0;width:100%;height:100%;cursor:pointer}.slot:has(input:checked){background:var(--primary-deep);border-color:var(--primary-deep);color:var(--on-primary-deep);transform:scale(1.04)}.slot:has(input:focus-visible){outline:3px solid color-mix(in srgb,var(--focus) 55%,transparent);outline-offset:2px}.slot:active{transform:scale(.96)}
.slot-group{font-size:13px;color:var(--muted);font-weight:500;margin:16px 0 10px;display:flex;align-items:center;gap:8px}
.notice{display:flex;align-items:flex-start;gap:12px;padding:16px;border-radius:var(--r-card);background:var(--surface);border:1px solid var(--border);color:var(--text);font-size:14px}.notice .ic{color:var(--primary-ink);margin-top:1px}
.pay{display:flex;align-items:center;gap:14px}.pay .tile{width:44px;height:44px}
.legend{display:flex;gap:16px;font-size:12px;color:var(--muted);padding:8px 6px 2px}.legend span{display:inline-flex;align-items:center;gap:6px}.legend i{width:8px;height:8px;border-radius:50%;background:var(--primary)}

/* ───────── confirmed ───────── */
.done-hero{position:relative;display:flex;flex-direction:column;align-items:center;text-align:center;padding:calc(env(safe-area-inset-top) + 36px) 0 6px}
.check-ring{position:relative;display:grid;place-items:center;width:104px;height:104px;border-radius:50%;background:var(--primary-soft);animation:pop .5s var(--ease) both}
.check-ring svg{width:56px;height:56px;stroke:var(--primary-ink);fill:none;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:60;stroke-dashoffset:60;animation:draw .55s .25s var(--ease) forwards}
.confetti{position:absolute;top:96px;left:50%;width:0;height:0;pointer-events:none}.confetti i{position:absolute;width:9px;height:14px;border-radius:3px;background:var(--primary);opacity:0;animation:confetti 1.5s var(--ease) both;animation-delay:calc(.2s + var(--d)*1ms)}
.confetti i:nth-child(3n){background:var(--accent);width:8px;height:8px;border-radius:50%}.confetti i:nth-child(3n+1){background:color-mix(in srgb,var(--primary) 50%,#f5c06b)}
.done-hero h1{font-size:25px;margin:22px 0 6px}.done-hero p{color:var(--muted);max-width:32ch}

/* ───────── appointments, profile ───────── */
.appt{display:flex;flex-direction:column;gap:14px}.appt .top{display:flex;gap:14px;align-items:center}.appt .acts{display:flex;gap:10px;flex-wrap:wrap}.appt .acts>*{flex:1 1 120px}
.menu{display:flex;flex-direction:column;background:var(--surface);border-radius:var(--r-card);box-shadow:var(--sh-card);overflow:hidden}
.menu a,.menu .mi{display:flex;align-items:center;gap:14px;min-height:60px;padding:8px 16px;color:var(--text);font-weight:500;border-bottom:1px solid var(--border);background:transparent;border-left:0;border-right:0;border-top:0;width:100%;text-align:left;cursor:pointer}
.menu>*:last-child{border-bottom:0}.menu .chev{margin-left:auto;color:var(--muted)}.menu a:active{background:var(--surface-alt)}
.menu .tile{width:40px;height:40px}.menu .sub{display:block;font-size:12.5px;color:var(--muted);font-weight:400}
.mycard{position:relative;overflow:hidden;border-radius:22px;padding:22px;color:var(--on-primary-deep);background:linear-gradient(120deg,var(--primary-deep),var(--primary));box-shadow:var(--sh-float)}
.mycard::after{content:"";position:absolute;width:200px;height:200px;border-radius:50%;right:-60px;top:-70px;background:color-mix(in srgb,var(--on-primary-deep) 14%,transparent)}
.mycard>*{position:relative;z-index:1}.mycard .nm{font-weight:600;font-size:18px}.mycard .nums{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:18px}.mycard .num b{display:block;font-size:24px;line-height:1.2}.mycard .num span{font-size:12.5px;opacity:.92}
.mycard .ents{margin-top:16px;display:flex;flex-direction:column;gap:8px}.mycard .ent{display:flex;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:12px;background:color-mix(in srgb,var(--on-primary-deep) 18%,transparent);font-size:13.5px}
.profile-top{display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;padding:calc(env(safe-area-inset-top) + 24px) 0 20px}.profile-top h1{font-size:22px}

/* ───────── login ───────── */
.login-top{padding:calc(env(safe-area-inset-top) + 28px) 0 18px;text-align:center}.login-top .logo{width:72px;height:72px;margin:0 auto 14px;border-radius:50%;background:var(--primary-soft);display:grid;place-items:center;color:var(--primary-ink);overflow:hidden}.login-top .logo img{width:100%;height:100%;object-fit:cover}
.login-top h1{font-size:24px}.login-top p{color:var(--muted);margin-top:6px}
.phone-row{display:flex;gap:10px}.phone-row .cc{display:grid;place-items:center;min-width:64px;border-radius:var(--r-input);border:1.5px solid var(--border);background:var(--surface);font-weight:600}
.otp{letter-spacing:.5em;text-align:center;font-size:24px;font-weight:600;padding-left:.5em}
.devhint{margin-top:10px;font-size:13px;padding:10px 14px;border-radius:var(--r-btn);background:var(--surface-alt);color:var(--text);border:1px dashed var(--border)}
.step[hidden]{display:none}.step{animation:rise .3s var(--ease) both}
.fineprint{font-size:12.5px;color:var(--muted);line-height:1.5}

/* ───────── sheets, toast ───────── */
.backdrop{position:fixed;inset:0;z-index:60;background:rgb(25 14 16/.45);animation:fade .2s ease-out both}
.sheet{position:fixed;left:0;right:0;bottom:0;z-index:61;max-width:var(--col);margin:0 auto;padding:12px 20px calc(env(safe-area-inset-bottom) + 24px);background:var(--surface);border-radius:var(--r-sheet) var(--r-sheet) 0 0;box-shadow:var(--sh-float);animation:slideup .32s var(--ease) both}
.sheet .grab{width:44px;height:5px;border-radius:var(--r-pill);background:var(--border);margin:0 auto 18px}.sheet h2{font-size:19px;margin-bottom:8px}.sheet p{color:var(--muted);margin-bottom:20px}
.sheet[hidden],.backdrop[hidden]{display:none}
.toast{position:fixed;left:50%;bottom:calc(var(--nav-h) + env(safe-area-inset-bottom) + 28px);transform:translateX(-50%);z-index:90;max-width:min(92vw,420px);padding:12px 20px;border-radius:var(--r-pill);background:var(--text);color:var(--background);font-weight:500;font-size:14px;box-shadow:var(--sh-float);animation:rise .3s var(--ease) both}
.offline{position:fixed;top:0;left:0;right:0;z-index:95;text-align:center;padding:calc(env(safe-area-inset-top) + 8px) 12px 8px;background:var(--text);color:var(--background);font-size:13px}
.offline[hidden]{display:none}

/* ───────── gallery, reviews, faq, about ───────── */
.gal{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}.gal .media{aspect-ratio:1}
.review{display:flex;flex-direction:column;gap:10px}.review q{quotes:none;font-size:15px}.review .by{font-size:13px;color:var(--muted)}
.rate-sum{display:flex;align-items:center;gap:18px;padding:20px}.rate-sum .big{font-size:42px;font-weight:600;line-height:1}
details.faq{background:var(--surface);border-radius:var(--r-card);box-shadow:var(--sh-card);padding:0 16px;margin-bottom:12px}details.faq summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:56px;font-weight:600;cursor:pointer;padding:8px 0}details.faq summary::-webkit-details-marker{display:none}
details.faq summary .ic{transition:transform .25s var(--ease);color:var(--primary-ink)}details.faq[open] summary .ic{transform:rotate(180deg)}details.faq p{padding:0 0 16px;color:var(--muted)}
.hours .kv{border-bottom:1px dashed var(--border)}.hours .kv:last-child{border-bottom:0}.hours .today{font-weight:600;color:var(--primary-ink)}
.contact-btns{display:grid;grid-template-columns:1fr 1fr;gap:12px}

/* ───────── simple pages (tap, card, bill, feedback) ───────── */
.simple{max-width:480px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 32px) 20px 40px}
.brand-head{display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;margin-bottom:24px}.brand-head h1{font-size:23px}
.tap-list{display:flex;flex-direction:column;gap:12px}.tap-list a{display:flex;align-items:center;gap:14px;min-height:60px;padding:8px 18px 8px 10px;border-radius:var(--r-card);background:var(--surface);box-shadow:var(--sh-card);color:var(--text);font-weight:600;transition:transform .15s var(--ease)}.tap-list a:active{transform:scale(.98)}.tap-list a:first-child{background:var(--primary-deep);color:var(--on-primary-deep)}.tap-list a:first-child .tile{background:color-mix(in srgb,var(--on-primary-deep) 20%,transparent);color:var(--on-primary-deep)}
.tap-list .chev{margin-left:auto;opacity:.6}
.bill-table{width:100%;border-collapse:collapse;font-size:14.5px}.bill-table td{padding:10px 0;border-bottom:1px solid var(--border);vertical-align:top}.bill-table td:last-child{text-align:right;white-space:nowrap;font-weight:500}
.stars-in{display:flex;justify-content:center;gap:6px;margin:6px 0 20px}.stars-in label{position:relative;display:grid;place-items:center;width:52px;height:52px;cursor:pointer;border-radius:50%}.stars-in input{position:absolute;opacity:0;inset:0;margin:0}.stars-in .ic{width:34px;height:34px;color:var(--border);transition:color .15s,transform .2s var(--ease)}
.stars-in label:has(input:checked) .ic,.stars-in label:has(~ label input:checked) .ic{color:#d99100;fill:#d99100}
.stars-in{flex-direction:row-reverse;justify-content:center}.stars-in label:hover .ic,.stars-in label:hover ~ label .ic{color:#d99100}
.stars-in:has(input:checked) label:has(input:checked) ~ label .ic{color:#d99100;fill:#d99100}

/* ───────── desktop website ───────── */
.topbar{display:none}.dfoot{display:none}.bsheet{display:none}
.embed .topbar,.embed .dfoot,.embed .bottom-nav{display:none!important}
.embed .app{padding-bottom:calc(112px + env(safe-area-inset-bottom))}
@media (min-width:600px) and (max-width:1023px){.pop-card{width:190px}.hero-img{border-radius:0 0 28px 28px}.gal{grid-template-columns:repeat(3,1fr)}}
@media (min-width:1024px){
  :root{--col:1200px;--nav-h:0px}
  .m-only{display:none!important}.d-only{display:block}
  .bottom-nav,.appbar,.hello,.cta-bar.m-cta{display:none}
  .app,.app.nonav,.app.sticky-cta{padding-bottom:0}
  .page{max-width:1200px;padding:0 40px}
  .topbar{display:block;position:sticky;top:0;z-index:40;background:color-mix(in srgb,var(--background) 86%,transparent);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border-bottom:1px solid color-mix(in srgb,var(--border) 70%,transparent)}
  .topbar .in{display:flex;align-items:center;gap:32px;max-width:1200px;margin:0 auto;padding:0 40px;height:76px}
  .topbar .logo{display:flex;align-items:center;gap:12px;font-weight:600;font-size:18px;color:var(--text);min-width:0}.topbar .logo .lg{width:44px;height:44px;border-radius:50%;background:var(--primary-soft);display:grid;place-items:center;color:var(--primary-ink);overflow:hidden;flex:none}.topbar .logo .lg img{width:100%;height:100%;object-fit:cover}.topbar .logo span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}
  .topbar nav{display:flex;gap:6px;margin-left:auto}.topbar nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border-radius:var(--r-pill);color:var(--text);font-weight:500;font-size:14.5px;transition:background-color .2s}.topbar nav a:hover,.topbar nav a[aria-current=page]{background:var(--primary-soft);color:var(--primary-ink)}
  .topbar .acts{display:flex;align-items:center;gap:10px}.topbar .acts .btn{min-height:46px;font-size:14.5px;font-weight:600;width:auto;padding:0 24px;background:var(--primary-deep);color:var(--on-primary-deep)}
  .dfoot{display:block;margin-top:96px;padding:56px 0 40px;background:var(--surface);border-top:1px solid var(--border)}
  .dfoot .cols{display:grid;grid-template-columns:1.5fr 1fr 1fr 1.2fr;gap:40px}.dfoot h4{font-size:14px;margin-bottom:14px}.dfoot a,.dfoot p{display:block;color:var(--muted);font-size:14px;margin-bottom:8px}.dfoot a{min-height:32px;display:flex;align-items:center}.dfoot .credit{margin-top:40px;padding-top:24px;border-top:1px solid var(--border);display:flex;justify-content:space-between;font-size:13px;color:var(--muted)}
  .title-block{padding:44px 0 8px}.title-block h1{font-size:34px}
  .svc-list{display:grid;grid-template-columns:repeat(2,1fr);gap:16px}
  .svc-list.grid3{grid-template-columns:repeat(3,1fr)}
  .cat-block .svc-list{margin-top:12px}
  .hero-img{max-width:none;margin:0;height:420px;border-radius:var(--r-card)}.hero-img .back{display:none}
  .page.detail-wrap{display:grid;grid-template-columns:1.1fr 1fr;gap:56px;align-items:start;padding:40px 40px 0}.detail-body{padding:0}.detail-wrap .hero-img{position:sticky;top:110px}
  .cta-bar{position:static;background:none;border:0;box-shadow:none;padding:12px 0 0;backdrop-filter:none}.cta-bar>div{max-width:none;padding:0}
  .flow{max-width:760px;margin:0 auto;padding-top:40px}.flow-wide{max-width:960px;margin:0 auto;padding-top:40px}
  .time-grid{display:grid;grid-template-columns:420px 1fr;gap:32px;align-items:start}
  .sum-grid{display:grid;grid-template-columns:1.2fr 1fr;gap:32px;align-items:start}
  .gal{grid-template-columns:repeat(4,1fr)}
  .sheet{max-width:480px;left:50%;right:auto;bottom:50%;transform:translate(-50%,50%);border-radius:var(--r-sheet);animation:pop .3s var(--ease) both;padding-bottom:28px}
  .toast{bottom:40px}
  .simple{padding-top:64px}
  /* hero */
  .dhero{display:grid;grid-template-columns:1.05fr 1fr;gap:64px;align-items:center;padding:72px 0 56px}
  .dhero h1{font-size:clamp(44px,4.4vw,60px);line-height:1.08;font-weight:600;margin-bottom:18px}.dhero h1 em{font-style:normal;color:var(--primary-ink)}
  .dhero p.sub{font-size:17px;color:var(--muted);max-width:46ch;margin-bottom:32px}.dhero .ctas{display:flex;gap:14px;align-items:center}.dhero .ctas .btn{width:auto;min-width:240px}
  .dhero .visual{position:relative;height:520px;border-radius:32px;overflow:hidden;box-shadow:var(--sh-float)}
  .dhero .float{position:absolute;left:24px;bottom:24px;display:flex;align-items:center;gap:14px;padding:16px 22px;border-radius:20px;background:var(--surface);box-shadow:var(--sh-float);z-index:2}
  .dhero .float b{font-size:26px;line-height:1}.dhero .float small{display:block;color:var(--muted);font-size:12.5px}
  .dhero .stats{display:flex;gap:36px;margin-top:40px}.dhero .stats b{display:block;font-size:26px;line-height:1.2}.dhero .stats span{font-size:13px;color:var(--muted)}
  .dsec{padding:56px 0 8px}.dsec>h2{font-size:34px;margin-bottom:6px}.dsec>.lead{color:var(--muted);margin-bottom:28px;max-width:56ch}
  .dgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:20px}
  .dsvc{display:flex;flex-direction:column;gap:14px;padding:16px;background:var(--surface);border-radius:20px;box-shadow:var(--sh-card);border:1px solid color-mix(in srgb,var(--border) 60%,transparent);transition:transform .25s var(--ease),box-shadow .25s}.dsvc:hover{transform:translateY(-4px);box-shadow:var(--sh-float)}
  .dsvc .media{height:170px}.dsvc .nm{font-weight:600;font-size:16px;line-height:1.3;color:var(--text)}.dsvc .f{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:auto}
  .dteam{display:grid;grid-template-columns:repeat(4,1fr);gap:20px}.dstaff{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;padding:26px 16px;background:var(--surface);border-radius:20px;box-shadow:var(--sh-card)}.dstaff .avatar{width:104px;height:104px;font-size:30px;margin-bottom:8px}
  .doffers{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:20px}
  .dvisit{display:grid;grid-template-columns:1fr 1fr;gap:48px}
  .tabsrow{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 24px}.tabsrow .chip{margin:0}
  /* side sheet with the booking flow */
  .bsheet{position:fixed;inset:0;z-index:80}.bsheet[hidden]{display:none}.bsheet.open{display:block}
  .bsheet .panel{position:absolute;top:0;right:0;bottom:0;width:min(480px,100vw);background:var(--background);box-shadow:-24px 0 60px -24px rgb(25 14 16/.5);animation:slidein .34s var(--ease) both;display:flex;flex-direction:column;border-radius:28px 0 0 28px;overflow:hidden}
  .bsheet .panel header{display:flex;align-items:center;justify-content:space-between;padding:14px 20px;background:var(--surface);border-bottom:1px solid var(--border);font-weight:600}
  .bsheet .panel iframe{flex:1;width:100%;border:0;background:var(--background)}
  .bsheet .scrim{position:absolute;inset:0;background:rgb(25 14 16/.45);animation:fade .2s ease-out both}
  .embed .page{max-width:none;padding:0 24px}.embed .flow,.embed .flow-wide{padding-top:12px;max-width:none}.embed .time-grid,.embed .sum-grid{grid-template-columns:1fr}.embed .appbar{display:flex}.embed .app{padding-bottom:128px}.embed .cta-bar{position:fixed;padding:14px 24px calc(env(safe-area-inset-bottom) + 14px);background:color-mix(in srgb,var(--surface) 94%,transparent);border-top:1px solid var(--border)}.embed .cta-bar>div{max-width:none}
  .embed .m-only{display:block!important}.embed .d-only{display:none!important}
}

.mapcard{overflow:hidden}.mapart{position:relative;height:130px;overflow:hidden}.mapart svg{width:100%;height:100%;display:block}.mapart .pin{position:absolute;left:50%;top:50%;transform:translate(-50%,-70%);color:var(--primary-ink);filter:drop-shadow(0 6px 8px rgb(var(--shadow-rgb)/.35))}.mapart .pin .ic{width:40px;height:40px;fill:var(--surface)}

/* ───────── reference-style structure ───────── */
.iconbtn.flat{box-shadow:none;background:transparent}.iconbtn.onpink{background:rgb(255 255 255/.22);color:var(--on-primary-deep)}
.topicons{display:flex;align-items:center;gap:8px;padding:calc(env(safe-area-inset-top) + 10px) 0 0;margin:0 -10px}.topicons .brandname{text-align:center;font-weight:600;font-size:14px;color:var(--muted)}
.iconbtn.bell{position:relative}.iconbtn.bell .dot{position:absolute;top:10px;right:11px;width:9px;height:9px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 2px var(--background)}
.hello{padding-top:6px!important}.hello .sub{font-size:13.5px}
.svc-wrap{min-height:100dvh}
.svc-head{background:linear-gradient(105deg,var(--primary-deep),var(--primary));color:var(--on-primary-deep);padding:calc(env(safe-area-inset-top) + 14px) 20px 64px}
.svc-head-in{max-width:var(--col);margin:0 auto}.svc-head h1{font-size:25px;color:var(--on-primary)}.svc-head p{color:var(--on-primary-deep);opacity:.95;margin:4px 0 18px;font-size:14px}
.svc-head .search{margin-top:0}.svc-head .search .input{border-color:transparent;box-shadow:none}.svc-head .go.light{background:#fff;color:var(--primary-ink);box-shadow:none}
.svc-sheet{position:relative;margin-top:-34px;background:var(--surface);border-radius:30px 30px 0 0;padding:20px 0 calc(var(--nav-h) + 40px);min-height:60dvh;box-shadow:0 -10px 30px -18px rgb(var(--shadow-rgb)/.35)}
.svc-sheet .svc-list{box-shadow:none;background:none;padding:0;margin-top:2px;border-radius:0}.svc-sheet .chips{margin-bottom:6px}.svc-sheet .cat-title{margin-top:18px}
.chips .chip{min-height:40px;padding:0 16px;font-size:13.5px;border-color:transparent;background:var(--surface-alt)}.chips .chip.on{background:var(--primary-deep)}
.grab-bar{width:44px;height:5px;border-radius:var(--r-pill);background:var(--border);margin:0 auto 18px}
.hero-img{height:min(70vw,300px);border-radius:0}
.detail-body{position:relative;margin-top:-30px;background:var(--surface);border-radius:30px 30px 0 0;padding:14px 20px 8px;box-shadow:0 -10px 30px -18px rgb(var(--shadow-rgb)/.35)}
.facts{gap:0;margin:0 -4px 6px}.fact{background:none;box-shadow:none;border-radius:0}.fact+.fact{border-left:1px solid var(--border)}
.iconfield{position:relative;display:flex;align-items:center}.iconfield>.ic{position:absolute;left:16px;color:var(--muted);z-index:1;width:20px;height:20px}.iconfield .cc{position:absolute;left:44px;font-weight:600;z-index:1;font-size:15px}.iconfield .input{padding-left:46px}.iconfield .cc+.input{padding-left:84px}
.done-page{min-height:100dvh}.done-hero{padding:calc(env(safe-area-inset-top) + 44px) 24px 64px;background:linear-gradient(160deg,var(--primary-deep),var(--primary));border-radius:0 0 34px 34px;color:var(--on-primary-deep)}
.done-hero h1{color:var(--on-primary);font-size:26px}.done-hero p{color:var(--on-primary-deep);opacity:.95}.done-hero .check-ring{background:#fff}.done-hero .check-ring svg{stroke:var(--primary-ink)}
.confetti i{background:#fff}.confetti i:nth-child(3n){background:color-mix(in srgb,var(--accent) 60%,#fff)}.confetti i:nth-child(3n+1){background:#ffe3a3}
.seg>*{border-radius:12px}
@media (min-width:1024px){
  .topicons{display:none}.svc-head{max-width:1200px;margin:28px auto 0;border-radius:32px;padding:44px 48px 48px}.svc-head-in{max-width:none}.svc-head h1{font-size:34px}.svc-head .search{max-width:520px}
  .svc-sheet{background:none;box-shadow:none;margin-top:8px;padding-top:12px;min-height:0}.svc-sheet .svc-list{display:grid;grid-template-columns:repeat(2,1fr);column-gap:40px}.svc-sheet .page{padding:0 40px}
  .detail-body{margin-top:0;background:none;box-shadow:none;border-radius:0;padding:0}.grab-bar{display:none}.hero-img{height:420px;border-radius:var(--r-card)}
  .done-hero{max-width:1200px;margin:28px auto 0;border-radius:32px}
  .embed .svc-sheet .svc-list{grid-template-columns:1fr}
}

/* ───────── cart (several services in one booking) ───────── */
.cart{padding:6px 16px}.cartrow{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--border)}.cartrow .thumb.sm{width:52px;height:52px;border-radius:12px}.cartrow .t{font-weight:600;font-size:14.5px;line-height:1.3}.cartrow .s{font-size:12.5px;color:var(--muted)}
.iconbtn.sm{width:44px;height:44px;margin-right:-10px;box-shadow:none;background:transparent}
.addmore{display:flex;align-items:center;justify-content:center;gap:8px;min-height:48px;margin:2px 0;font-weight:600;color:var(--primary-ink)}
.cart.compact .thumb.sm{display:none}
`;
