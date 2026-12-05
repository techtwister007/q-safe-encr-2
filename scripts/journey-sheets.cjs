/* Numbered contact sheets per chapter and size from <dir>/manifest.json -> <dir>/sheets/<chapter>-<size>.png
 *   node scripts/journey-sheets.cjs docs/screenshots/journey */
const sharp = require('sharp'); const fs = require('node:fs'); const path = require('node:path');
const dir = process.argv[2]; const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
fs.mkdirSync(path.join(dir, 'sheets'), { recursive: true });
const MAXW = { phone: 2560, tablet: 2440, desktop: 2460 }; const GAP = 14;
const badge = (n) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${String(n).length * 14 + 26}" height="34"><rect width="100%" height="34" rx="17" fill="#a63a47"/><text x="50%" y="23" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">${n}</text></svg>`);
(async () => {
  for (const c of manifest) for (const size of ['phone', 'tablet', 'desktop']) {
    const cells = []; for (const s of c.steps) { const f = s.shots[size]; if (f) { const b = await sharp(path.join(dir, f)).toBuffer(); const m = await sharp(b).metadata(); cells.push({ n: Number(s.id), b, w: m.width, h: m.height }); } }
    if (!cells.length) continue;
    const rows = []; let row = [], x = GAP;
    for (const cell of cells) { if (x + cell.w + GAP > MAXW[size] && row.length) { rows.push(row); row = []; x = GAP; } row.push(cell); x += cell.w + GAP; }
    rows.push(row);
    const W = Math.max(...rows.map((r) => r.reduce((a, c2) => a + c2.w + GAP, GAP))); let y = GAP; const comps = [];
    for (const r of rows) { let xx = GAP; for (const cell of r) { comps.push({ input: cell.b, left: xx, top: y }, { input: badge(cell.n), left: xx + 8, top: y + 8 }); xx += cell.w + GAP; } y += Math.max(...r.map((q) => q.h)) + GAP; }
    await sharp({ create: { width: W, height: y, channels: 3, background: '#e6dcdc' } }).composite(comps).png({ compressionLevel: 8 }).toFile(path.join(dir, 'sheets', `${c.id}-${size}.png`));
    console.log(c.id, size, W + 'x' + y);
  }
})();
