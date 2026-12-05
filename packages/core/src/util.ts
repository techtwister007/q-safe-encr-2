import crypto from 'node:crypto';
import { badRequest } from './errors.ts';

export function secret(): string {
  return process.env.VS_SECRET ?? 'dev-secret-change-me';
}

/** Normalise an Indian mobile number to E.164 (+91XXXXXXXXXX). Other countries must include +. */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = String(input).trim();
  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) {
    if (digits.length < 8 || digits.length > 15) return null;
    return '+' + digits;
  }
  let d = digits;
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length !== 10 || !/^[6-9]/.test(d)) return null;
  return '+91' + d;
}

export function requirePhone(input: string | null | undefined): string {
  const p = normalizePhone(input);
  if (!p) throw badRequest(`Invalid mobile number: ${input ?? ''}`);
  return p;
}

export function maskPhone(phone: string | null): string | null {
  if (!phone) return phone;
  return phone.slice(0, 5) + 'xxxx' + phone.slice(-3);
}

export function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function randomToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(pw: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 32);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

export function hmac(data: string, key = secret()): string {
  return crypto.createHmac('sha256', key).update(data).digest('base64url');
}

/** Signed, expiring token for public links (card page, feedback, bill view). */
export function signToken(payload: Record<string, unknown>, ttlDays = 400): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlDays * 86400000 })).toString('base64url');
  return `${body}.${hmac(body).slice(0, 22)}`;
}

export function verifyToken<T = Record<string, unknown>>(token: string): T | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  if (hmac(body).slice(0, 22) !== sig) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (typeof data.exp === 'number' && data.exp < Date.now()) return null;
    return data as T;
  } catch {
    return null;
  }
}

export function shortCode(len = 5): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[bytes[i] % alphabet.length];
  return s;
}

export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

/** Format paise as Indian rupees, e.g. 12345600 → ₹1,23,456 */
export function rupees(paise: number): string {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const r = Math.floor(abs / 100);
  const p = abs % 100;
  const s = r.toString();
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3;
  return `${neg ? '−' : ''}₹${grouped}${p ? '.' + String(p).padStart(2, '0') : ''}`;
}

// ───────── Time zone helpers (business-local dates) ─────────
function tzOffsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** 'YYYY-MM-DD' of the given instant in the time zone. */
export function localDate(date: Date, timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Local wall time → UTC instant. */
export function zonedTime(dateStr: string, time = '00:00', timeZone = 'Asia/Kolkata'): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const off = tzOffsetMinutes(guess, timeZone);
  return new Date(guess.getTime() - off * 60000);
}

export function dayRange(dateStr: string, timeZone = 'Asia/Kolkata'): { start: Date; end: Date } {
  const start = zonedTime(dateStr, '00:00', timeZone);
  const next = addDays(dateStr, 1);
  return { start, end: zonedTime(next, '00:00', timeZone) };
}

export function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function localTime(date: Date, timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}

export function monthOf(dateStr: string): string {
  return dateStr.slice(0, 7);
}

export function weekday(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Minimal RFC-4180 CSV parser. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== '')) rows.push(row);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** Parse vCard (.vcf) contacts into name/phone pairs. */
export function parseVcf(text: string): { name: string; phone: string }[] {
  const out: { name: string; phone: string }[] = [];
  for (const card of text.split(/BEGIN:VCARD/i).slice(1)) {
    const fn = /\nFN[^:]*:(.+)/i.exec(card)?.[1]?.trim();
    const tel = /\nTEL[^:]*:(.+)/i.exec(card)?.[1]?.trim();
    if (fn && tel) out.push({ name: fn, phone: tel });
  }
  return out;
}

export function renderTemplate(body: string, data: Record<string, unknown>): string {
  return body.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => {
    const v = k.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[p] : undefined), data);
    return v === undefined || v === null ? '' : String(v);
  });
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === undefined) return base;
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch) || base === null || typeof base !== 'object' || Array.isArray(base)) {
    return patch as T;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    out[k] = deepMerge(out[k], v);
  }
  return out as T;
}

/** Read the first worksheet of an Excel (.xlsx) file into rows keyed by the header row (same shape as parseCsv). */
export async function parseXlsx(data: Buffer): Promise<Record<string, string>[]> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data as any); } catch { throw new Error('Could not read the Excel file. Save it as .xlsx (or CSV) and try again.'); }
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const cellText = (v: any, text: string): string => {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (v && typeof v === 'object' && 'result' in v) return cellText(v.result, String(v.result ?? ''));
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
    return (text ?? '').toString();
  };
  const rows: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) { const cell = row.getCell(c); vals.push(cellText(cell.value, cell.text).trim()); }
    if (vals.some((v) => v !== '')) rows.push(vals);
  });
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

/** "17:30" → "5:30 pm", "10:00" → "10 am" (how people in India read times in a message). */
export function friendlyTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h)) return hhmm;
  const ap = h >= 12 ? 'pm' : 'am', h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${ap}`;
}
/** "2026-12-05" → "Sat 5 Dec". */
export function friendlyDate(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })} ${d.getUTCDate()} ${d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
}
