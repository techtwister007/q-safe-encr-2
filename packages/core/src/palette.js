// Colour maths for template palettes. Pure, dependency-free ES module: used by the server (checks, derived tokens)
// and sent to the browser unchanged (live preview in the Control Centre), so both always agree.

/** @param {string} hex */
export function parseHex(hex) {
  let h = String(hex || '').trim().replace(/^#/, '');
  if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(h)) return null;
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}
const to2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
export const toHex = (c) => `#${to2(c.r)}${to2(c.g)}${to2(c.b)}`;

export function luminance(hex) {
  const c = parseHex(hex);
  if (!c) return 0;
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
export function toHsl(hex) {
  const c = parseHex(hex) || { r: 0, g: 0, b: 0 };
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}
export function fromHsl({ h, s, l }) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return toHex({ r: l * 255, g: l * 255, b: l * 255 });
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const k = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return toHex({ r: k(h + 1 / 3) * 255, g: k(h) * 255, b: k(h - 1 / 3) * 255 });
}
/** Mix a toward b by t (0..1) in sRGB. */
export function mix(a, b, t) {
  const x = parseHex(a), y = parseHex(b);
  if (!x || !y) return a;
  return toHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t });
}

const DARK = '#1b1517', LIGHT = '#ffffff';
/** Text colour that sits best on `bg` (white or near-black, whichever has more contrast). */
export function onColor(bg) {
  return contrast(bg, LIGHT) >= contrast(bg, DARK) ? LIGHT : DARK;
}

/** Nudge the lightness of `fg` until it reaches `min` contrast on every background in `bgs`. */
export function ensureContrast(fg, bgs, min) {
  const ok = (c) => bgs.every((b) => contrast(c, b) >= min);
  if (ok(fg)) return fg;
  const hsl = toHsl(fg);
  const darkerFirst = bgs.every((b) => luminance(b) > 0.4);
  for (const dir of darkerFirst ? [-1, 1] : [1, -1]) {
    for (let i = 1; i <= 100; i++) {
      const c = fromHsl({ h: hsl.h, s: hsl.s, l: Math.max(0, Math.min(1, hsl.l + dir * i * 0.01)) });
      if (ok(c)) return c;
    }
  }
  return bgs.every((b) => luminance(b) > 0.4) ? '#000000' : '#ffffff';
}

/** Every colour pair a template relies on: [foreground token, background token, minimum ratio, label]. */
export const CONTRAST_RULES = [
  ['text', 'background', 4.5, 'Body text on the page background'],
  ['text', 'surface', 4.5, 'Body text on cards'],
  ['muted', 'background', 4.5, 'Secondary text on the page background'],
  ['muted', 'surface', 4.5, 'Secondary text on cards'],
];

/**
 * Check a palette against WCAG AA. Colours used as text (links, prices) are never published unreadable:
 * the derived `primary_ink` is always adjusted to pass, so only the base text tokens can fail.
 * Returns { ok, issues: [{ token, against, ratio, min, message }] }.
 */
export function checkPalette(colors, rules = CONTRAST_RULES) {
  const issues = [];
  for (const [fg, bg, min, label] of rules) {
    if (!colors[fg] || !colors[bg]) continue;
    const ratio = contrast(colors[fg], colors[bg]);
    if (ratio < min) issues.push({ token: fg, against: bg, ratio: Math.round(ratio * 100) / 100, min, message: `${label}: contrast ${ratio.toFixed(2)}:1, needs ${min}:1` });
  }
  return { ok: issues.length === 0, issues };
}

/** Return a copy of the palette with failing foreground colours nudged lighter or darker until they pass. */
export function autoFixPalette(colors, rules = CONTRAST_RULES) {
  const out = { ...colors };
  const fgs = [...new Set(rules.map((r) => r[0]))];
  for (const fg of fgs) {
    const need = rules.filter((r) => r[0] === fg && out[r[1]]);
    if (!need.length || !out[fg]) continue;
    const min = Math.max(...need.map((r) => r[2]));
    out[fg] = ensureContrast(out[fg], need.map((r) => out[r[1]]), min);
  }
  return out;
}

/**
 * Tokens that are computed from the editable colours. These are emitted as CSS custom properties next to the
 * editable ones, so the stylesheet never needs to do contrast maths.
 */
export function deriveTokens(c) {
  const primary = c.primary, surface = c.surface || '#ffffff', bg = c.background || surface;
  const accent = c.accent || primary;
  // text on big, bold primary fills only needs 3:1 (large text); small text sits on the deeper shade, which gets 4.5:1
  // mid-tone colours (rose, sage) keep white text on a slightly deeper shade; light colours (yellow) use dark text as they are
  const whiteWorks = contrast(primary, '#ffffff') >= 2.2;
  const onSmall = whiteWorks ? '#ffffff' : onColor(primary);
  const onLarge = contrast(primary, '#ffffff') >= 3 ? '#ffffff' : onSmall;
  const deep = ensureContrast(primary, [onSmall], 4.5);
  return {
    'primary-soft': mix(primary, bg, 0.82),
    'primary-deep': deep,
    'primary-strong': mix(deep, '#000000', 0.12),
    'on-primary': onLarge,
    'on-primary-deep': onSmall,
    'primary-ink': ensureContrast(primary, [surface, bg, mix(primary, bg, 0.82)], 4.5),
    'accent-ink': ensureContrast(accent, [surface, bg], 4.5),
    'on-accent': onColor(accent),
    'border': mix(c.text || '#000000', bg, 0.9),
    'surface-alt': mix(surface, primary, 0.06),
    'focus': ensureContrast(primary, [surface, bg], 3),
    'shadow': mix(primary, '#000000', 0.5),
  };
}
