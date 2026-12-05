// Builds apps/server/static/staff/icons.svg (Lucide, ISC licence) from the list below. Run `npm run assets:staff` after changing it.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const NAMES = `store layout-dashboard calendar-days calendar-check calendar-plus inbox bell search user-round users scissors sparkles heart star clock
phone message-circle chevron-right chevron-left chevron-down x check circle-check circle-alert triangle-alert info log-out wallet credit-card banknote smartphone
qr-code receipt plus minus trash-2 pencil settings sliders-horizontal palette globe link layers tag percent gift ticket cake trending-up trending-down chart-column
chart-line badge-check shield-check lock mail send download external-link refresh-cw rotate-ccw list history hand-coins coins crown gem user-plus users-round
wand-sparkles megaphone file-text circle ellipsis building-2 key-round arrow-right arrow-left wifi-off house moon sun image upload copy eye circle-help
clipboard-check clipboard-list door-closed scan-line paintbrush boxes package-open repeat map-pin`.split(/\s+/).filter(Boolean);
const dir = path.join(path.dirname(require.resolve('lucide-static/package.json')), 'icons');
const missing = []; let syms = '';
for (const n of NAMES) {
  const f = path.join(dir, `${n}.svg`);
  if (!fs.existsSync(f)) { missing.push(n); continue; }
  const body = fs.readFileSync(f, 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/\s+/g, ' ').trim();
  syms += `<symbol id="i-${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${body}</symbol>`;
}
if (missing.length) { console.error('Missing Lucide icons:', missing.join(', ')); process.exit(1); }
fs.mkdirSync(path.join(root, 'apps/server/static/staff'), { recursive: true });
fs.writeFileSync(path.join(root, 'apps/server/static/staff/icons.svg'), `<svg xmlns="http://www.w3.org/2000/svg"><defs>${syms}</defs></svg>`);
console.log(`staff icons: ${NAMES.length}`);
