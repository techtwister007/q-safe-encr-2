// Generates the abstract demo artwork used by `npm run seed` (staff portraits, service tiles, hero, banner, gallery).
// Original generative art made here: no stock photos, no third-party images, no real faces.
import fs from 'node:fs';
import path from 'node:path';
const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../apps/server/static/demo');
fs.mkdirSync(out, { recursive: true });
const w = (name, svg) => fs.writeFileSync(path.join(out, name), svg);
let seed = 11;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const grain = (id, o = 0.09) => `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="3"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 ${o} 0"/></filter>`;

// flowing silk / hair strands: many bezier ribbons with gradient strokes and a soft glow
function strands(W, H, { n = 46, tones, glow = true, base, flow = 0 }) {
  let s = '';
  for (let i = 0; i < n; i++) {
    const t = i / n, y0 = H * (0.1 + t * 0.9), amp = H * (0.08 + rnd() * 0.16), sk = (rnd() - 0.5) * H * 0.2 + flow;
    const c = tones[Math.floor(rnd() * tones.length)];
    s += `<path d="M${-W * 0.1} ${y0 + sk} C ${W * 0.25} ${y0 - amp + sk}, ${W * 0.5} ${y0 + amp * 1.2}, ${W * 0.78} ${y0 - amp * 0.4} S ${W * 1.05} ${y0 + amp * 0.6} ${W * 1.2} ${y0 - amp}" fill="none" stroke="${c}" stroke-opacity="${(0.14 + rnd() * 0.5).toFixed(2)}" stroke-width="${(0.8 + rnd() * 3.2).toFixed(1)}" stroke-linecap="round"/>`;
  }
  return `<g${glow ? ' filter="url(#soft)"' : ''}>${s}</g><g>${s}</g>`;
}

// Welcome hero: dark, warm studio light, hair-like strands, bokeh, vignette, grain
{ seed = 5; const W = 1200, H = 1500;
  const bok = Array.from({ length: 14 }, () => `<circle cx="${rnd() * W}" cy="${rnd() * H * 0.7}" r="${20 + rnd() * 70}" fill="#ffd7cf" opacity="${(0.03 + rnd() * 0.07).toFixed(2)}"/>`).join('');
  w('hero.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice"><defs><filter id="soft"><feGaussianBlur stdDeviation="9"/></filter>${grain('g', 0.12)}
  <radialGradient id="l1" cx=".72" cy=".25" r=".7"><stop offset="0" stop-color="#e8a29a" stop-opacity=".55"/><stop offset=".5" stop-color="#8d4a4c" stop-opacity=".25"/><stop offset="1" stop-color="#140c0e" stop-opacity="0"/></radialGradient>
  <radialGradient id="l2" cx=".1" cy=".6" r=".6"><stop offset="0" stop-color="#b9605f" stop-opacity=".4"/><stop offset="1" stop-color="#140c0e" stop-opacity="0"/></radialGradient>
  <linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".1"/><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".75"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="#150d0f"/><rect width="${W}" height="${H}" fill="url(#l1)"/><rect width="${W}" height="${H}" fill="url(#l2)"/>${bok}
  <g transform="rotate(-24 ${W / 2} ${H / 2}) translate(-120 -60)">${strands(W * 1.3, H * 0.95, { n: 64, tones: ['#f3c0a8', '#d98c7c', '#a45a4e', '#f7dccb', '#7a3b36'] })}</g>
  <rect width="${W}" height="${H}" fill="url(#v)"/><rect width="${W}" height="${H}" filter="url(#g)"/></svg>`); }

// Banner art (right side of offer cards): a soft rose-gold ribbon figure on transparent
fs.mkdirSync(path.join(out, '../art'), { recursive: true });
fs.writeFileSync(path.join(out, '../art/banner.svg'), (seed = 9, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><filter id="soft"><feGaussianBlur stdDeviation="5"/></filter><radialGradient id="o" cx=".5" cy=".4" r=".6"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
  <circle cx="240" cy="200" r="190" fill="url(#o)"/><circle cx="262" cy="170" r="104" fill="#fff" opacity=".18"/><circle cx="262" cy="170" r="150" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="2"/>
  <g transform="rotate(-28 220 200) translate(-70 -10)">${strands(460, 360, { n: 30, tones: ['#ffffff', '#ffe3d8', '#f6b9a8'], glow: true })}</g>
  <path d="M96 96l8 19 19 8-19 8-8 19-8-19-19-8 19-8z" fill="#fff" opacity=".9"/><circle cx="330" cy="76" r="6" fill="#fff"/><circle cx="360" cy="150" r="3.5" fill="#fff" opacity=".8"/></svg>`));

// Staff portraits: faceless illustrated busts with different hair, soft studio light
const portraits = [
  { bg: ['#f7d3d0', '#d9777b'], skin: '#e8b49a', hair: ['#3a2220', '#7a4034'], top: '#7a2e3a', style: 'long' },
  { bg: ['#f4dcc9', '#c98b6b'], skin: '#d9a07f', hair: ['#1f1514', '#4d2e27'], top: '#5b3a2e', style: 'bob' },
  { bg: ['#dcd6f2', '#9a86c9'], skin: '#c68a68', hair: ['#251a1d', '#5a3a3f'], top: '#40306e', style: 'bun' },
  { bg: ['#d3ebe0', '#6fa88d'], skin: '#f0c3a8', hair: ['#6b4423', '#b57b45'], top: '#2c5a46', style: 'short' },
];
const hairPath = { long: 'M92 210c-10-100 40-150 108-150s118 50 108 150c-6 60 10 120 26 180h-60c-14-50-20-100-20-150-20 20-46 30-54 30s-34-10-54-30c0 50-6 100-20 150H66c16-60 32-120 26-180z', bob: 'M100 200c-8-90 38-140 100-140s108 50 100 140c-2 36 6 70 20 96-30 10-60 10-82-6-14-10-26-40-38-40s-24 30-38 40c-22 16-52 16-82 6 14-26 22-60 20-96z', bun: 'M100 190c-6-80 34-124 100-124s106 44 100 124c-24-30-60-46-100-46s-76 16-100 46z M200 20a40 40 0 1 1 0 80a40 40 0 1 1 0-80z', short: 'M104 180c-4-80 36-124 96-124s100 44 96 124c-20-24-50-34-96-34s-76 10-96 34z' };
portraits.forEach((p, i) => w(`staff-${i + 1}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.bg[0]}"/><stop offset="1" stop-color="${p.bg[1]}"/></linearGradient><linearGradient id="hair" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.hair[1]}"/><stop offset="1" stop-color="${p.hair[0]}"/></linearGradient><linearGradient id="skin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.skin}"/><stop offset="1" stop-color="${p.skin}" stop-opacity=".82"/></linearGradient><radialGradient id="rim" cx=".2" cy=".15" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>${grain('g', 0.08)}</defs>
  <rect width="400" height="400" fill="url(#bg)"/><circle cx="320" cy="70" r="130" fill="#fff" opacity=".16"/>
  ${p.style === 'long' || p.style === 'bob' ? `<path d="${hairPath[p.style]}" fill="url(#hair)" transform="translate(0 6)"/>` : ''}
  <path d="M40 400c0-96 70-132 160-132s160 36 160 132z" fill="${p.top}"/><path d="M150 268l50 56 50-56z" fill="#fff" opacity=".14"/>
  <rect x="172" y="214" width="56" height="64" rx="22" fill="${p.skin}"/><path d="M172 236c10 14 46 14 56 0v-12h-56z" fill="#000" opacity=".12"/><ellipse cx="200" cy="178" rx="62" ry="74" fill="url(#skin)"/>
  ${p.style !== 'long' && p.style !== 'bob' ? `<path d="${hairPath[p.style]}" fill="url(#hair)"/>` : `<path d="M138 150c10-50 40-72 62-72s52 22 62 72c-20-24-40-34-62-34s-42 10-62 34z" fill="url(#hair)"/>`}
  <rect width="400" height="400" fill="url(#rim)"/><rect width="400" height="400" filter="url(#g)"/></svg>`));

// Service tiles: studio-lit gradient, bokeh, a soft 3D-ish object, grain
const objs = {
  haircut: ['#f3c6c6', '#d9777b', '<g transform="rotate(-20 200 210)"><path d="M120 130c46 40 70 96 80 150M280 130c-46 40-70 96-80 150" stroke="#fff" stroke-width="16" stroke-linecap="round" fill="none"/><circle cx="106" cy="300" r="34" fill="none" stroke="#fff" stroke-width="14"/><circle cx="294" cy="300" r="34" fill="none" stroke="#fff" stroke-width="14"/></g>'],
  spa: ['#f6dcc9', '#d09478', '<g fill="#fff" opacity=".95"><path d="M200 320c-80-24-110-100-64-190 34 34 58 84 64 190z"/><path d="M200 320c80-24 110-100 64-190-34 34-58 84-64 190z"/><path d="M200 320c-26-60-26-130 0-200 26 70 26 140 0 200z" opacity=".8"/></g>'],
  colour: ['#dcd3f1', '#9a86c9', '<g><circle cx="150" cy="180" r="62" fill="#fff" opacity=".9"/><circle cx="250" cy="180" r="62" fill="#ffd1dc" opacity=".9"/><circle cx="200" cy="262" r="62" fill="#c9b6ff" opacity=".9"/></g>'],
  facial: ['#d3ebe0', '#6fa88d', '<g fill="#fff"><path d="M200 90l26 74 74 26-74 26-26 74-26-74-74-26 74-26z" opacity=".95"/><circle cx="306" cy="300" r="22" opacity=".8"/><circle cx="100" cy="290" r="14" opacity=".7"/></g>'],
  beard: ['#f7e3b5', '#d9a441', '<g stroke="#fff" stroke-width="18" stroke-linecap="round" fill="none"><path d="M110 140h180M110 205h180M110 270h120"/></g>'],
  bridal: ['#f3cde0', '#c76a9b', '<g fill="#fff" opacity=".95"><path d="M120 290l-30-120 60 40 50-100 50 100 60-40-30 120z"/><circle cx="200" cy="120" r="14"/></g>'],
  shampoo: ['#d6e6f5', '#6f98c9', '<g fill="#fff" opacity=".95"><rect x="150" y="130" width="100" height="180" rx="30"/><rect x="178" y="90" width="44" height="44" rx="10"/></g>'],
};
Object.entries(objs).forEach(([k, [a, b, g]], i) => { seed = 30 + i; const bok = Array.from({ length: 7 }, () => `<circle cx="${rnd() * 400}" cy="${rnd() * 400}" r="${14 + rnd() * 44}" fill="#fff" opacity="${(0.06 + rnd() * 0.12).toFixed(2)}"/>`).join('');
  w(`svc-${k}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient><filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="14" stdDeviation="12" flood-color="#000" flood-opacity=".22"/></filter>${grain('g', 0.08)}</defs>
  <rect width="400" height="400" fill="url(#g1)"/>${bok}<g filter="url(#sh)">${g}</g><rect width="400" height="400" filter="url(#g)"/></svg>`); });

// Gallery: silk-like flowing textures in warm tones
const tones = [['#f3c0a8', '#d98c7c', '#a45a4e', '#7a3b36'], ['#f4d9c6', '#e0b08a', '#b9805a'], ['#e5d5f3', '#b79bd9', '#7a5fb0'], ['#f6cfd6', '#e58a99', '#b6485f'], ['#ffe7b8', '#e8b863', '#b88226'], ['#d9eadf', '#8fc0a6', '#4f8a70']];
for (let i = 0; i < 6; i++) { seed = 70 + i * 13; const t = tones[i]; w(`gallery-${i + 1}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><filter id="soft"><feGaussianBlur stdDeviation="3"/></filter><radialGradient id="l" cx=".3" cy=".2" r=".9"><stop offset="0" stop-color="${t[0]}"/><stop offset="1" stop-color="${t[t.length - 1]}"/></radialGradient>${grain('g', 0.09)}</defs><rect width="400" height="400" fill="url(#l)"/><g transform="rotate(${-30 + i * 14} 200 200) translate(-60 -40)">${strands(520, 440, { n: 40, tones: ['#ffffff', ...t] })}</g><rect width="400" height="400" filter="url(#g)"/></svg>`); }
console.log('demo art written to', out);
