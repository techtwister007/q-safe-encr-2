import { badRequest } from '../errors.ts';

export const LOTTIE_MAX_BYTES = 500 * 1024;

/**
 * Validate an uploaded Lottie animation. Lottie files can carry expressions (JavaScript run by the player) and
 * links to outside images, so those are rejected rather than cleaned: a file that needs them is not a safe loading
 * animation. Returns a small summary used for the preview.
 */
export function validateLottie(buf: Buffer): { width: number; height: number; frame_rate: number; duration_s: number; layers: number } {
  if (buf.length > LOTTIE_MAX_BYTES) throw badRequest(`Animation must be under ${LOTTIE_MAX_BYTES / 1024} KB`);
  let doc: any;
  try { doc = JSON.parse(buf.toString('utf8')); } catch { throw badRequest('This file is not valid JSON'); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw badRequest('This is not a Lottie animation');
  if (typeof doc.v !== 'string' || typeof doc.fr !== 'number' || !Array.isArray(doc.layers)) throw badRequest('This is not a Lottie animation (needs v, fr and layers)');
  if (!(doc.fr > 0 && doc.fr <= 120)) throw badRequest('Frame rate must be between 1 and 120');
  if (typeof doc.w !== 'number' || typeof doc.h !== 'number' || doc.w <= 0 || doc.h <= 0 || doc.w > 4096 || doc.h > 4096) throw badRequest('Animation size must be between 1 and 4096 px');
  const ip = Number(doc.ip ?? 0), op = Number(doc.op ?? 0);
  if (!(op > ip)) throw badRequest('Animation has no frames');
  if (op - ip > doc.fr * 20) throw badRequest('Loading animations must be 20 seconds or shorter');
  if (!doc.layers.length) throw badRequest('Animation has no layers');

  let nodes = 0;
  const walk = (o: any, depth: number, key: string) => {
    if (++nodes > 250_000) throw badRequest('Animation is too complex');
    if (depth > 60) throw badRequest('Animation is nested too deeply');
    if (typeof o === 'string') {
      if (/<\s*script|javascript:|data:text\/html|\beval\s*\(|\bFunction\s*\(/i.test(o)) throw badRequest('Animation contains script-like content');
      return;
    }
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const v of o) walk(v, depth + 1, key); return; }
    for (const [k, v] of Object.entries(o)) {
      // "x" holds the expression source on any animatable property (and on "ks" transforms)
      if (k === 'x' && typeof v === 'string') throw badRequest('Animations with expressions are not allowed');
      walk(v, depth + 1, k);
    }
  };
  walk(doc, 0, '');

  for (const a of doc.assets ?? []) {
    if (a && typeof a === 'object' && ('p' in a || 'u' in a) && !a.layers) {
      const p = String(a.p ?? ''), u = String(a.u ?? '');
      if (u) throw badRequest('Animation links to outside images; embed them or remove them');
      if (!/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/i.test(p)) throw badRequest('Animation links to outside images; embed them or remove them');
    }
  }
  for (const f of doc.fonts?.list ?? []) {
    if (f?.fPath || f?.fOrigin === 'u' || f?.fOrigin === 'p') throw badRequest('Animation loads outside fonts; convert text to shapes');
  }
  return { width: doc.w, height: doc.h, frame_rate: doc.fr, duration_s: Math.round(((op - ip) / doc.fr) * 10) / 10, layers: doc.layers.length };
}
