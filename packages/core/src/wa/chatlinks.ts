import { one, requirePerm, type Ctx } from '../context.ts';
import { normalizePhone, slugify } from '../util.ts';
import { numberForBusiness } from './numbers.ts';

/**
 * Tagged "chat with us" links, so every lead's source is known (website, Google profile, Instagram bio, counter QR…).
 * The link pre-fills a short message ending in "(ref:<placement>)"; on the shared number (Mode A) it also names the
 * salon, "(ref:<placement>@<salon slug>)", so a brand-new customer reaches the right salon instead of being dropped.
 */
export const REF_RE = /\(ref:([a-z0-9_-]{1,40})(?:@([a-z0-9-]{2,60}))?\)/i;
export function parseRef(text: string): { ref: string | null; salon: string | null } {
  const m = text.match(REF_RE);
  return { ref: m?.[1]?.toLowerCase() ?? null, salon: m?.[2]?.toLowerCase() ?? null };
}
export const stripRef = (text: string) => text.replace(REF_RE, '').replace(/\s{2,}/g, ' ').trim();

export const PLACEMENTS: { key: string; label: string; text: string }[] = [
  { key: 'website', label: 'Website "Chat" button', text: 'Hi! I would like to book an appointment.' },
  { key: 'google', label: 'Google Business Profile (website / chat link)', text: 'Hi! I found you on Google.' },
  { key: 'instagram', label: 'Instagram bio and stories', text: 'Hi! I saw you on Instagram.' },
  { key: 'facebook', label: 'Facebook page', text: 'Hi! I saw you on Facebook.' },
  { key: 'counter', label: 'QR at the counter', text: 'Hi! I am at the salon.' },
  { key: 'mirror', label: 'QR on the mirror / station', text: 'Hi!' },
  { key: 'door', label: 'QR at the door (walk-ins who don\'t wait)', text: 'Hi! I was at your door.' },
  { key: 'bill', label: 'Printed bill', text: 'Hi!' },
  { key: 'flyer', label: 'Flyers and posters', text: 'Hi! I saw your flyer.' },
  { key: 'referral', label: 'Word of mouth / visiting card', text: 'Hi! A friend told me about you.' },
];

/** wa.me link for a phone, pre-filled with `text` and the ref tag. */
export function waLink(phone: string, text: string, ref: string, salonSlug?: string | null) {
  const digits = (normalizePhone(phone) ?? phone).replace(/\D/g, '');
  const tag = `(ref:${slugify(ref).slice(0, 40)}${salonSlug ? `@${salonSlug}` : ''})`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(`${text} ${tag}`)}`;
}

/** The link for one placement: the number the engine answers on (own number, or the shared one tagged with the salon). */
export async function chatLink(ctx: Ctx, bid: string, placement: string, text?: string) {
  const b = await one<{ slug: string; name: string; profile: any }>(ctx, 'SELECT slug, name, profile FROM businesses WHERE id = $1', [bid]);
  if (!b) return null;
  const n = await numberForBusiness(ctx, bid);
  const p = PLACEMENTS.find((x) => x.key === placement);
  const msg = text ?? p?.text ?? 'Hi!';
  if (n?.mode === 'B') return waLink(n.display_phone, msg, placement);
  // Mode A: the salon chats from its own WhatsApp; only without one does the link go to the shared number, naming the salon
  const own = b.profile?.whatsapp ?? b.profile?.phone;
  if (own) return waLink(own, msg, placement);
  return n ? waLink(n.display_phone, `Hi ${b.name}! ${msg.replace(/^Hi!\s*/, '')}`.trim(), placement, b.slug) : null;
}

export async function chatLinks(ctx: Ctx, bid: string) {
  requirePerm(ctx, bid, 'business.read');
  const n = await numberForBusiness(ctx, bid);
  const out = [];
  for (const p of PLACEMENTS) out.push({ placement: p.key, label: p.label, url: await chatLink(ctx, bid, p.key) });
  return { number: n ? { display_phone: n.display_phone, mode: n.mode } : null, links: out, note: 'Each link pre-fills a short message ending in (ref:…), so chats that start from it are counted under that source in lead reports. To print one as a QR code or NFC card, create a smart link (redirect) with the link as its destination.' };
}
