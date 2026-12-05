import { addDays, localDate, localTime, weekday } from '../util.ts';

/**
 * Small, deterministic understanding of English, Hindi (romanised) and Hinglish used by the button bot, by the
 * guardrails in front of the AI, and by the fake LLM in tests. The real AI (Grok) does the open-ended part.
 */
export const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}:₹%\s/.-]/gu, ' ').replace(/\s+/g, ' ').trim();

const DAYS: [RegExp, number][] = [
  [/\b(sun(day)?|ravivar|itwar|itvaar)\b/, 0], [/\b(mon(day)?|somvar|somwar)\b/, 1], [/\b(tue(s|sday)?|mangalvar|mangalwar)\b/, 2], [/\b(wed(nesday)?|budhvar|budhwar)\b/, 3],
  [/\b(thu(r|rs|rsday)?|guruvar|guruwar|brihaspativar)\b/, 4], [/\b(fri(day)?|shukravar|shukrawar)\b/, 5], [/\b(sat(urday)?|shanivar|shaniwar)\b/, 6],
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "kal shaam 5 baje", "tomorrow 5pm", "sunday", "12 dec 11:30", "aaj" → { date, time } in the salon's time zone. */
export function parseWhen(text: string, now: Date, tz = 'Asia/Kolkata'): { date: string | null; time: string | null; part: 'morning' | 'afternoon' | 'evening' | null } {
  const t = norm(text);
  const today = localDate(now, tz);
  let date: string | null = null;
  if (/\b(day after tomorrow|parso|parson)\b/.test(t)) date = addDays(today, 2);
  else if (/\b(today|aaj|abhi|tonight)\b/.test(t)) date = today;
  else if (/\b(tomorrow|tmrw|tmr|kal)\b/.test(t)) date = addDays(today, 1);
  if (!date) {
    for (const [re, d] of DAYS) if (re.test(t)) {
      const diff = (d - weekday(today) + 7) % 7 || 7;
      date = addDays(today, /\bnext\b/.test(t) && diff < 7 ? diff + 7 : diff);
      break;
    }
  }
  if (!date) {
    const m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/) ?? t.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b(?!\s*(?:am|pm|baje))/);
    if (m) {
      const day = Number(m[1]);
      const month = isNaN(Number(m[2])) ? MONTHS.indexOf(m[2]) + 1 : Number(m[2]);
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        let y = Number(today.slice(0, 4));
        let cand = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (cand < today) { y++; cand = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`; }
        date = cand;
      }
    }
  }
  let part: 'morning' | 'afternoon' | 'evening' | null = null;
  if (/\b(morning|subah|subha|savere)\b/.test(t)) part = 'morning';
  else if (/\b(afternoon|dopahar|dopehar|noon)\b/.test(t)) part = 'afternoon';
  else if (/\b(evening|shaam|sham|night|raat)\b/.test(t)) part = 'evening';
  let time: string | null = null;
  const tm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje|bje|o ?clock)\b/) ?? t.match(/\b(?:at|@|ko)\s*(\d{1,2})(?::(\d{2}))?\b/) ?? t.match(/\b(\d{1,2}):(\d{2})\b/);
  if (tm) {
    let h = Number(tm[1]);
    const min = Number(tm[2] ?? 0);
    const ap = tm[3];
    if (ap === 'pm' && h < 12) h += 12;
    else if (ap === 'am' && h === 12) h = 0;
    else if (ap !== 'am' && ap !== 'pm') {
      // "5 baje" / "shaam 5": salon hours are daytime, so 1–8 without am means afternoon/evening
      if (part === 'evening' || part === 'afternoon') { if (h < 12) h += 12; }
      else if (part !== 'morning' && h >= 1 && h <= 8) h += 12;
    }
    if (h <= 23 && min <= 59) time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  return { date, time, part };
}

/** Pick the free slot nearest to the wished time (or the first in the part of the day). */
export function nearestSlot<T extends { time: string }>(slots: T[], want: { time: string | null; part: string | null }): T | null {
  if (!slots.length) return null;
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  if (want.time) return [...slots].sort((a, b) => Math.abs(toMin(a.time) - toMin(want.time!)) - Math.abs(toMin(b.time) - toMin(want.time!)))[0];
  const ranges: Record<string, [number, number]> = { morning: [0, 12 * 60], afternoon: [12 * 60, 16 * 60], evening: [16 * 60, 24 * 60] };
  if (want.part) return slots.find((s) => toMin(s.time) >= ranges[want.part!][0] && toMin(s.time) < ranges[want.part!][1]) ?? null;
  return slots[0];
}

/** Hinglish / colloquial names for common services. */
const SYNONYMS: Record<string, string[]> = {
  haircut: ['haircut', 'hair cut', 'cut', 'baal', 'bal katwana', 'baal katwane', 'trim', 'kat'],
  beard: ['beard', 'dadhi', 'daadhi', 'shave', 'shaving'],
  facial: ['facial', 'face', 'cleanup', 'clean up'],
  colour: ['colour', 'color', 'hair color', 'hair colour', 'highlights', 'global', 'mehndi', 'henna'],
  spa: ['spa', 'hair spa', 'massage', 'malish', 'champi'],
  wax: ['wax', 'waxing'], threading: ['threading', 'eyebrow', 'eyebrows', 'brow', 'upper lip'],
  manicure: ['manicure', 'mani'], pedicure: ['pedicure', 'pedi'], nails: ['nail', 'nails', 'gel', 'extension', 'acrylic'],
  keratin: ['keratin', 'smoothening', 'smoothing', 'rebonding', 'straightening'],
  bridal: ['bridal', 'bride', 'dulhan', 'wedding', 'shaadi', 'engagement', 'haldi', 'sangeet', 'reception'],
  makeup: ['makeup', 'make up', 'party makeup'],
};

export interface MenuItemLite { id: string; name: string; price_paise: number; price_type?: string | null; min_price_paise?: number | null; duration_min?: number | null; kind?: string; category?: string | null }

/** Best-matching services for free text (name words, then synonyms). */
export function matchServices(text: string, items: MenuItemLite[], limit = 3): MenuItemLite[] {
  const t = norm(text);
  const words = new Set(t.split(' ').filter((w) => w.length > 2));
  const scored = items.filter((i) => (i.kind ?? 'service') === 'service').map((i) => {
    const n = norm(i.name);
    let s = 0;
    if (t.includes(n)) s += 10;
    for (const w of n.split(' ')) if (w.length > 2 && words.has(w)) s += 3;
    for (const [key, syn] of Object.entries(SYNONYMS)) {
      if (syn.some((x) => new RegExp(`\\b${x}\\b`).test(t)) && (n.includes(key) || syn.some((x) => n.includes(x)))) s += 4;
    }
    return { i, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((x) => x.i);
}

export type Intent = 'greeting' | 'menu' | 'book' | 'prices' | 'offers' | 'card' | 'appointments' | 'hours' | 'location' | 'human' | 'cancel' | 'reschedule' | 'late' | 'bridal' | 'thanks' | 'faq' | 'unknown';

export function detectIntent(text: string): Intent {
  const t = norm(text);
  if (/^(hi+|hello+|hey+|hii+|namaste|namaskar|good (morning|evening|afternoon)|hlo|helo)\b/.test(t) && t.split(' ').length <= 4) return 'greeting';
  if (/^(menu|main menu|start over|options)$/.test(t)) return 'menu';
  if (/\b(talk to|speak to|call me|human|person|manager|owner|agent|baat karni|baat karo)\b/.test(t)) return 'human';
  if (/\b(running late|late ho|der ho|der se|will be late|be late)\b/.test(t)) return 'late';
  if (/\b(cancel|cancle|radd|nahi aa paunga|nahi aa paungi|nahi aa sakta|nahi aa sakti)\b/.test(t)) return 'cancel';
  if (/\b(reschedule|change (my )?(time|slot|appointment|booking)|move (my )?(appointment|booking)|postpone|prepone)\b/.test(t)) return 'reschedule';
  if (/\b(bridal|bride|dulhan|wedding|shaadi|engagement|haldi|sangeet|group booking|kitty)\b/.test(t)) return 'bridal';
  if (/\b(my (appointment|booking)s?|when is my|booking kab|appointment kab|mera appointment|meri booking)\b/.test(t)) return 'appointments';
  if (/\b(balance|points|my card|wallet|membership|package left|sessions left|kitne points)\b/.test(t)) return 'card';
  if (/\b(offer|offers|discount|deal|coupon|code)\b/.test(t)) return 'offers';
  if (/\b(price|prices|rate|rates|cost|charges|kitna|kitne ka|kitne ki|fees|price list|menu card)\b/.test(t)) return 'prices';
  if (/\b(book|booking|appointment|slot|available|ho jayega|ho jaega|milega|aana hai|aa sakta|aa sakti|free hai)\b/.test(t)) return 'book';
  if (/\b(timing|timings|hours|open|close|closing|khula|khulta|band hota|kab tak)\b/.test(t)) return 'hours';
  if (/\b(where|address|location|kahan|kaha|map|directions|parking)\b/.test(t)) return 'location';
  if (/^(thanks|thank you|thx|ty|ok|okay|great|shukriya|dhanyavad)\b/.test(t)) return 'thanks';
  return 'unknown';
}

/** Topics the AI must never answer: always a person (spec §6.8). */
export function mustHandOver(text: string, opts: { clinic?: boolean } = {}): string | null {
  const t = norm(text);
  if (/\b(complain|complaint|worst|pathetic|disgusting|rude|cheated|fraud|bekar|ghatiya|bakwas|never again|consumer court|legal action)\b/.test(t)) return 'complaint or angry tone';
  if (/\b(refund|money back|paise wapas|paisa wapas|charged twice|double charged|overcharged)\b/.test(t)) return 'refund or money dispute';
  if (/\b(discount do|kam karo|kam kar do|best price|last price|bargain|thoda kam|cheaper)\b/.test(t)) return 'discount bargaining';
  if (/\b(allerg|rash|burn|itch|infection|pregnan|medical|medicine|doctor|skin problem|acne treatment|side effect|swelling|bleeding)\b/.test(t)) return 'skin, allergy or medical question';
  if (opts.clinic && /\b(safe|cure|guarantee|results|treatment plan)\b/.test(t)) return 'clinical question';
  return null;
}

/** Inappropriate messages (spa and everywhere): one professional reply, then hand over and block. */
export const isInappropriate = (text: string) => /\b(happy ending|extra service|body to body|b2b massage|full service|sexy|nude|nangi|sex)\b/.test(norm(text));

/** Mask phone numbers before text goes to the LLM (spec §6.8 guardrails). */
export const maskPhones = (text: string) => text.replace(/(\+?\d[\d\s-]{7,}\d)/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[phone]' : m));

export const timeLabel = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
};
export const dateLabel = (date: string, now: Date, tz = 'Asia/Kolkata') => {
  const today = localDate(now, tz);
  if (date === today) return 'today';
  if (date === addDays(today, 1)) return 'tomorrow';
  const d = new Date(`${date}T12:00:00Z`);
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
};
export const whenLabel = (startIso: string, now: Date, tz = 'Asia/Kolkata') => `${dateLabel(localDate(new Date(startIso), tz), now, tz)} at ${timeLabel(localTime(new Date(startIso), tz))}`;
export const rupee = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
