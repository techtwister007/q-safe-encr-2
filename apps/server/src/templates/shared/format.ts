import * as core from '@vs/core';

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
/** ₹ with Indian digit grouping (₹2,31,899). Never `$`. */
export const rs = (paise: number | null | undefined) => (paise === null || paise === undefined ? '' : core.rupees(paise));

export function priceLabel(i: any): string {
  if (i.variants?.length) {
    const prices = i.variants.map((v: any) => v.price_paise);
    const min = Math.min(...prices), max = Math.max(...prices);
    return min === max ? rs(min) : `from ${rs(min)}`;
  }
  if (i.price_type === 'from') return `from ${rs(i.min_price_paise ?? i.price_paise)}`;
  return rs(i.price_paise);
}
export const durationLabel = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} hr${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`);
export const time12 = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dateLabel = (ymd: string, long = false) => { const [y, m, d] = ymd.split('-').map(Number); const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return long ? `${WD[wd]}, ${d} ${MN[m - 1].slice(0, 3)} ${y}` : `${WD[wd]}, ${d} ${MN[m - 1].slice(0, 3)}`; };
export const monthLabel = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${MN[m - 1]} ${y}`; };
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
export const stars = (avg: number) => avg.toFixed(1);
export const mapUrl = (b: { name: string; profile: any }) => b.profile?.map_url ?? (b.profile?.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${b.name} ${b.profile.address}`)}` : null);
export const qs = (o: Record<string, string | null | undefined>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); const s = p.toString(); return s ? `?${s}` : ''; };
export const monthShort = (ymd: string) => MN[Number(ymd.slice(5, 7)) - 1].slice(0, 3);
