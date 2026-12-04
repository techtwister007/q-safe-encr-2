/* node scripts/contact-sheet.cjs <visual-dir> <mode> <viewport> <out.png> screen1,screen2,... [cellHeight]
 * Tiles the top of each screenshot side by side so a whole flow can be reviewed at once. */
const sharp = require('sharp');
const path = require('node:path');
(async () => {
  const [, , dir, mode, vp, out, screens, ch] = process.argv;
  const H = Number(ch || 900);
  const cells = [];
  for (const s of screens.split(',')) {
    const f = path.join(dir, mode, vp, s + (process.env.SUFFIX || '') + '.png');
    const meta = await sharp(f).metadata();
    const h = Math.min(meta.height, H);
    cells.push({ buf: await sharp(f).extract({ left: 0, top: 0, width: meta.width, height: h }).extend({ bottom: H - h, background: '#ffffff' }).toBuffer(), w: meta.width });
  }
  const gap = 16, W = cells.reduce((a, c) => a + c.w + gap, gap);
  let x = gap; const comps = [];
  for (const c of cells) { comps.push({ input: c.buf, left: x, top: gap }); x += c.w + gap; }
  await sharp({ create: { width: W, height: H + gap * 2, channels: 3, background: '#e9e4e4' } }).composite(comps).png().toFile(out);
  console.log('wrote', out, W + 'x' + (H + gap * 2));
})();
