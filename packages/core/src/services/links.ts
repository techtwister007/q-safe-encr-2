import { promises as dns } from 'node:dns';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import { one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, conflict, forbidden, notFound } from '../errors.ts';
import { normalizePhone, randomToken, shortCode } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { enqueueMessage } from './messaging.ts';
import { customerLinks, shortBase, siteBase } from './urls.ts';
import { validateLottie } from './lottie.ts';
import { waLink } from '../wa/chatlinks.ts';

// ───────── Smart links (NFC cards, QR standees, printed codes) ─────────
export const TAP_BUTTONS = ['review', 'instagram', 'card', 'pay', 'book', 'whatsapp', 'contact', 'prices', 'map', 'site'] as const;
export type TapButton = (typeof TAP_BUTTONS)[number];

export async function createSmartLink(ctx: Ctx, businessId: string, input: { placement: string; label?: string | null; kind?: 'tap_page' | 'redirect'; destination?: string | null; buttons?: TapButton[] | null; code?: string }) {
  requirePerm(ctx, businessId, 'links.write');
  if (!input.placement?.trim()) throw badRequest('placement required (e.g. counter, mirror, visiting_card)');
  const kind = input.kind ?? 'tap_page';
  if (kind === 'redirect' && !input.destination) throw badRequest('destination required for redirect links');
  if (input.destination && !/^(https?:\/\/|upi:|tel:)/.test(input.destination) && !TAP_BUTTONS.includes(input.destination as TapButton)) throw badRequest('destination must be a URL or a tap button name');
  for (const b of input.buttons ?? []) if (!TAP_BUTTONS.includes(b)) throw badRequest(`Unknown button ${b}`);
  let code = input.code ?? shortCode(6);
  if (input.code && !/^[a-zA-Z0-9_-]{3,32}$/.test(input.code)) throw badRequest('code must be 3-32 letters/numbers');
  for (let i = 0; !input.code && (await one(ctx, 'SELECT 1 FROM smart_links WHERE code = $1', [code])) && i < 5; i++) code = shortCode(6);
  const row = await one(ctx, `INSERT INTO smart_links (business_id, code, placement, label, kind, destination, buttons, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (code) DO NOTHING RETURNING *`, [businessId, code, input.placement.trim(), input.label ?? null, kind, input.destination ?? null, input.buttons ? JSON.stringify(input.buttons) : null, ctx.now]);
  if (!row) throw conflict('That code is taken');
  await q(ctx, `INSERT INTO onboarding_steps (business_id, step, done_at) VALUES ($1, 'links_created', $2) ON CONFLICT DO NOTHING`, [businessId, ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'link.create', entity: 'smart_link', entity_id: row.id, after: row });
  return { ...row, url: `${shortBase()}/t/${row.code}` };
}

export async function updateSmartLink(ctx: Ctx, businessId: string, id: string, patch: { label?: string | null; placement?: string; destination?: string | null; buttons?: TapButton[] | null; active?: boolean; kind?: 'tap_page' | 'redirect' }) {
  requirePerm(ctx, businessId, 'links.write');
  const l = await one(ctx, 'SELECT * FROM smart_links WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!l) throw notFound('Link');
  for (const b of patch.buttons ?? []) if (!TAP_BUTTONS.includes(b)) throw badRequest(`Unknown button ${b}`);
  const row = await one(ctx, `UPDATE smart_links SET label = $3, placement = $4, destination = $5, buttons = $6, active = $7, kind = $8 WHERE id = $1 AND business_id = $2 RETURNING *`,
    [id, businessId, patch.label !== undefined ? patch.label : l.label, patch.placement ?? l.placement, patch.destination !== undefined ? patch.destination : l.destination,
      patch.buttons !== undefined ? (patch.buttons ? JSON.stringify(patch.buttons) : null) : l.buttons ? JSON.stringify(l.buttons) : null, patch.active ?? l.active, patch.kind ?? l.kind]);
  await audit(ctx, { business_id: businessId, action: 'link.update', entity: 'smart_link', entity_id: id, before: l, after: row });
  return { ...row, url: `${shortBase()}/t/${row.code}` };
}

export async function listSmartLinks(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'site.read');
  const rows = await q(ctx, `SELECT s.*, (SELECT count(*)::int FROM link_events e WHERE e.link_id = s.id AND e.event = 'open') AS opens,
      (SELECT count(*)::int FROM link_events e WHERE e.link_id = s.id AND e.event = 'click') AS clicks FROM smart_links s WHERE s.business_id = $1 ORDER BY s.created_at`, [businessId]);
  return rows.map((r: any) => ({ ...r, url: `${shortBase()}/t/${r.code}` }));
}

/** Link lookup by code (public: any actor). */
export async function linkByCode(ctx: Ctx, code: string) {
  return one(ctx, 'SELECT s.*, b.slug, b.status AS business_status FROM smart_links s JOIN businesses b ON b.id = s.business_id WHERE s.code = $1', [code]);
}

export async function recordLinkEvent(ctx: Ctx, link: { id: string; business_id: string }, event: 'open' | 'click', input: { button?: string | null; source?: string | null }) {
  const source = ['nfc', 'qr', 'typed', 'whatsapp', 'site'].includes(input.source ?? '') ? input.source : 'unknown';
  await q(ctx, 'INSERT INTO link_events (business_id, link_id, event, button, source, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [link.business_id, link.id, event, input.button ?? null, source, ctx.now]);
}

/** Resolved buttons (label + href) for a tap page. */
export async function tapButtons(ctx: Ctx, businessId: string, link: any) {
  const b = await one(ctx, 'SELECT name, profile FROM businesses WHERE id = $1', [businessId]);
  const f = await flags(ctx, businessId);
  const base = await siteBase(ctx, businessId);
  const p = b.profile ?? {};
  const wa = normalizePhone(p.whatsapp ?? p.phone)?.replace('+', '');
  const all: Record<string, { label: string; href: string | null }> = {
    review: { label: 'Rate us on Google', href: p.google_review_url ?? null },
    instagram: { label: 'Follow on Instagram', href: p.instagram_url ?? null },
    card: { label: 'My card & points', href: `${base}/card` },
    pay: { label: 'Pay by UPI', href: p.upi_id ? `upi://pay?pa=${encodeURIComponent(p.upi_id)}&pn=${encodeURIComponent(b.name)}&cu=INR` : null },
    book: { label: 'Book an appointment', href: f['booking_requests.enabled'] ? `${base}/book` : null },
    // tagged with the placement, so chats from this card or QR are counted under it in lead reports
    whatsapp: { label: 'Chat on WhatsApp', href: wa ? waLink(wa, 'Hi!', `tap-${link?.placement ?? 'page'}`) : null },
    contact: { label: 'Call us', href: p.phone ? `tel:${p.phone}` : null },
    prices: { label: 'Services & prices', href: `${base}#services` },
    map: { label: 'Directions', href: p.map_url ?? (p.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${b.name} ${p.address}`)}` : null) },
    site: { label: 'Website', href: base },
  };
  const order: string[] = link?.buttons ?? (f['tap.buttons'] as string[]);
  return order.filter((k) => all[k]?.href).map((k) => ({ key: k, ...all[k] }));
}

export async function qrCode(url: string, format: 'svg' | 'png' = 'svg'): Promise<string | Buffer> {
  if (format === 'png') return QRCode.toBuffer(url, { type: 'png', width: 1024, margin: 2, errorCorrectionLevel: 'M' });
  return QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
}

/** Customer asks for their card link from the tap page: sent to their WhatsApp (never shown on screen, so a stranger can't see balances). */
export async function requestCardLink(ctx: Ctx, businessId: string, phoneInput: string) {
  const phone = normalizePhone(phoneInput);
  if (!phone) throw badRequest('Enter a valid mobile number');
  const c = await one(ctx, 'SELECT id FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY created_at LIMIT 1', [businessId, phone]);
  // same response either way (no account enumeration)
  if (c) {
    const recent = await one(ctx, `SELECT 1 FROM message_requests WHERE business_id = $1 AND customer_id = $2 AND type = 'card_link' AND created_at > $3`, [businessId, c.id, new Date(ctx.now.getTime() - 10 * 60000)]);
    if (!recent) await enqueueMessage(ctx, { business_id: businessId, customer_id: c.id, type: 'card_link', links: await customerLinks(ctx, businessId, c.id) });
  }
  return { ok: true, message: 'If you are a customer here, your card link has been sent to your WhatsApp.' };
}

// ───────── Custom domains ─────────
export type TxtResolver = (host: string) => Promise<string[][]>;
const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

export async function addDomain(ctx: Ctx, businessId: string, hostInput: string) {
  requirePerm(ctx, businessId, 'site.write');
  const f = await flags(ctx, businessId);
  if (!f['site.custom_domain']) throw forbidden('Custom domains are not enabled for this plan');
  const host = hostInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!HOST_RE.test(host)) throw badRequest('Enter a domain like www.mysalon.in');
  if (host.endsWith('vectorscale.in')) throw badRequest('That domain is reserved');
  const row = await one(ctx, `INSERT INTO domains (business_id, host, verification_token, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (host) DO NOTHING RETURNING *`,
    [businessId, host, `vs-verify-${randomToken(12)}`, ctx.now]);
  if (!row) throw conflict('Domain already added');
  await audit(ctx, { business_id: businessId, action: 'domain.add', entity: 'domain', entity_id: row.id, after: { host } });
  return { ...row, instructions: domainInstructions(row) };
}

export function domainInstructions(d: { host: string; verification_token: string }) {
  return {
    txt: { name: `_vectorscale.${d.host}`, value: d.verification_token },
    cname: { name: d.host, value: process.env.CNAME_TARGET ?? 'sites.vectorscale.in' },
    note: 'Add both DNS records, then press Verify. DNS changes can take up to a few hours.',
  };
}

export async function verifyDomain(ctx: Ctx, businessId: string, id: string, resolver: TxtResolver = (h) => dns.resolveTxt(h)) {
  requirePerm(ctx, businessId, 'site.write');
  const d = await one(ctx, 'SELECT * FROM domains WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!d) throw notFound('Domain');
  let records: string[][] = [];
  try { records = await resolver(`_vectorscale.${d.host}`); } catch { records = []; }
  const ok = records.some((r) => r.join('') === d.verification_token);
  if (!ok) return { ...d, verified: false, instructions: domainInstructions(d) };
  await q(ctx, `UPDATE domains SET status = 'active', verified_at = $2 WHERE id = $1`, [id, ctx.now]);
  await audit(ctx, { business_id: businessId, action: 'domain.verify', entity: 'domain', entity_id: id, after: { host: d.host } });
  await emit(ctx, businessId, 'domain.verified', id, { host: d.host });
  return { ...d, status: 'active', verified: true };
}

export async function removeDomain(ctx: Ctx, businessId: string, id: string) {
  requirePerm(ctx, businessId, 'site.write');
  const d = await one(ctx, 'DELETE FROM domains WHERE id = $1 AND business_id = $2 RETURNING *', [id, businessId]);
  if (!d) throw notFound('Domain');
  await audit(ctx, { business_id: businessId, action: 'domain.remove', entity: 'domain', entity_id: id, before: d });
  return { removed: d.host };
}

export async function listDomains(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'site.read');
  const rows = await q(ctx, 'SELECT * FROM domains WHERE business_id = $1 ORDER BY created_at', [businessId]);
  return rows.map((d: any) => ({ ...d, instructions: domainInstructions(d) }));
}

/** Host header → business (active custom domains only). */
export async function businessForHost(ctx: Ctx, host: string) {
  return one(ctx, `SELECT b.id, b.slug FROM domains d JOIN businesses b ON b.id = d.business_id WHERE d.host = $1 AND d.status = 'active'`, [host.toLowerCase().split(':')[0]]);
}

// ───────── Media ─────────
const MEDIA_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'application/json': 'json' };
export const MEDIA_MAX_BYTES = 15 * 1024 * 1024; // phone photos; compressed on upload
export function mediaDir() { return process.env.MEDIA_DIR ?? path.resolve(process.cwd(), 'data/media'); }

/** Public URL for a stored file; set MEDIA_CDN_URL to serve media from a CDN (e.g. https://cdn.vectorscale.in/media). */
export function mediaUrl(key: string) {
  const cdn = process.env.MEDIA_CDN_URL?.replace(/\/$/, '');
  return cdn ? `${cdn}/${key}` : `/media/${key}`;
}
const MEDIA_WIDTHS = [480, 960, 1920];

/**
 * Upload an image. Photos (JPEG/PNG/WebP) are auto-rotated, stripped of metadata (incl. GPS) and re-encoded as WebP
 * in 480/960/1920px widths; the site uses the srcset. GIF and SVG are stored as they are.
 */
export async function saveMedia(ctx: Ctx, businessId: string, input: { filename: string; mime: string; data: Buffer | string }) {
  requirePerm(ctx, businessId, 'site.write');
  const ext = MEDIA_TYPES[input.mime];
  if (!ext) throw badRequest('Only JPEG, PNG, WebP, GIF or SVG images, or a Lottie JSON animation');
  const buf = typeof input.data === 'string' ? Buffer.from(input.data.replace(/^data:[^,]+,/, ''), 'base64') : input.data;
  if (!buf.length) throw badRequest('Empty file');
  if (buf.length > MEDIA_MAX_BYTES) throw badRequest(`Image must be under ${MEDIA_MAX_BYTES / 1024 / 1024} MB`);
  if (ext === 'svg' && /<script|on\w+\s*=|javascript:/i.test(buf.toString('utf8'))) throw badRequest('SVG cannot contain scripts');
  if (ext === 'json') validateLottie(buf);
  const row = await one(ctx, `INSERT INTO media_assets (business_id, filename, mime, size, original_size, storage_key, created_at) VALUES ($1,$2,$3,$4,$4,'',$5) RETURNING *`,
    [businessId, input.filename.slice(0, 200), input.mime, buf.length, ctx.now]);
  const files: { key: string; data: Buffer }[] = [];
  let variants: { width: number; key: string; size: number }[] = [];
  let mime = input.mime, width: number | null = null, height: number | null = null, key: string;
  if (ext === 'gif' || ext === 'svg' || ext === 'json') {
    key = `${businessId}/${row.id}.${ext}`;
    files.push({ key, data: buf });
  } else {
    const { default: sharp } = await import('sharp');
    let meta;
    try { meta = await sharp(buf).rotate().metadata(); } catch { throw badRequest('This file is not a readable image'); }
    if ((meta.width ?? 0) * (meta.height ?? 0) > 60_000_000) throw badRequest('Image is too large (over 60 megapixels)');
    const srcW = meta.autoOrient?.width ?? meta.width ?? 0;
    const widths = MEDIA_WIDTHS.filter((w, i) => i === 0 || w <= srcW * 1.2);
    for (const w of widths) {
      const out = await sharp(buf).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer({ resolveWithObject: true });
      if (variants.some((v) => v.width === out.info.width)) continue; // small source: sizes collapse
      const k = `${businessId}/${row.id}-${out.info.width}.webp`;
      files.push({ key: k, data: out.data });
      variants.push({ width: out.info.width, key: k, size: out.data.length });
      width = out.info.width; height = out.info.height;
    }
    key = variants[variants.length - 1].key;
    mime = 'image/webp';
  }
  const size = files.find((f) => f.key === key)!.data.length;
  const saved = await one(ctx, 'UPDATE media_assets SET storage_key = $2, mime = $3, size = $4, width = $5, height = $6, variants = $7 WHERE id = $1 RETURNING *',
    [row.id, key, mime, size, width, height, JSON.stringify(variants)]);
  if (!ctx.dryRun) {
    await mkdir(path.join(mediaDir(), businessId), { recursive: true });
    for (const f of files) await writeFile(path.join(mediaDir(), f.key), f.data);
  }
  return withMediaUrls(saved);
}
function withMediaUrls(r: any) {
  const variants = (r.variants ?? []).map((v: any) => ({ ...v, url: mediaUrl(v.key) }));
  return { ...r, url: mediaUrl(r.storage_key), variants, srcset: variants.map((v: any) => `${v.url} ${v.width}w`).join(', ') || null };
}
export async function listMedia(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'site.read');
  const rows = await q(ctx, 'SELECT * FROM media_assets WHERE business_id = $1 ORDER BY created_at DESC', [businessId]);
  return rows.map(withMediaUrls);
}
