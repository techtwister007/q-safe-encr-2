import { one, type Ctx } from '../context.ts';

/**
 * Salon type packs (spec §26). Data, not code: a new type is a new entry. A salon with several types gets the
 * union, and the bot first asks "What are you looking for today?". Stored per salon in core's
 * `profile.salon_types` (multi-select), `profile.audience` (women / men / all) and `profile.home_service`.
 */
export interface TypePack {
  key: string; label: string;
  /** main menu: at most 3 buttons (ChatSync limit) */
  menu: { id: string; title: string }[];
  greeting_question?: string;
  faqs: { q: string; keywords: string[]; a: string }[];
  /** questions asked before booking */
  questions?: { var: string; ask: string; options?: string[] }[];
  /** AI prompt rules / safety */
  rules: string[];
  force_booking_mode?: 'propose' | 'off';
  /** never book automatically, enquiry first */
  enquiry_first?: boolean;
  revisit_days?: Record<string, number>;
  prep?: Record<string, string>;
  aftercare?: Record<string, string>;
  upsell?: [string, string][];
  seasonal?: string[];
  no_marketing_to_minors?: boolean;
  tone?: 'warm' | 'premium' | 'youthful' | 'casual';
}

const DEFAULT_MENU = [{ id: 'act:book', title: 'Book' }, { id: 'act:offers', title: 'Offers' }, { id: 'act:more', title: 'More' }];

export const TYPE_PACKS: Record<string, TypePack> = {
  unisex: { key: 'unisex', label: 'Unisex salon', menu: DEFAULT_MENU, greeting_question: 'Who is it for: you, him, her or a child?',
    questions: [{ var: 'for_whom', ask: 'Who is the booking for?', options: ['Me', 'Someone else', 'Child'] }],
    faqs: [{ q: 'Do you serve both men and women?', keywords: ['men', 'women', 'ladies', 'gents', 'unisex'], a: 'Yes, we are a unisex salon with services for everyone.' }],
    rules: ['Use neutral wording.', 'Ask who the service is for before quoting gender-specific prices.'], revisit_days: { haircut: 35, colour: 56, facial: 28 } },
  women: { key: 'women', label: "Women's salon", menu: DEFAULT_MENU,
    faqs: [{ q: 'Are the staff women only?', keywords: ['female staff', 'women staff', 'ladies only', 'women only', 'privacy'], a: 'Yes, our space and team are women-only, with private rooms for waxing and threading.' }],
    rules: ['Stronger privacy for photos: never share a customer photo without explicit consent.'], seasonal: ['Karva Chauth', 'Teej', 'Wedding season', 'Diwali'], revisit_days: { threading: 21, wax: 28, facial: 28 } },
  men: { key: 'men', label: "Men's salon / barber", menu: [{ id: 'act:book', title: 'Book now' }, { id: 'act:wait_time', title: 'Wait time' }, { id: 'act:prices', title: 'Prices' }],
    faqs: [{ q: 'Do you take walk-ins?', keywords: ['walk in', 'walk-in', 'without appointment', 'direct aa'], a: 'Yes, walk-ins are welcome. Tap "Wait time" for the current queue.' }],
    rules: ['Keep replies short and casual.', 'Few, short messages.'], tone: 'casual', revisit_days: { haircut: 25, beard: 14 } },
  bridal: { key: 'bridal', label: 'Bridal & makeup studio', menu: [{ id: 'act:bridal', title: 'Bridal enquiry' }, { id: 'act:portfolio', title: 'See our work' }, { id: 'act:human', title: 'Talk to us' }],
    questions: [
      { var: 'event_date', ask: 'When is the event? (date)' }, { var: 'city', ask: 'Which city and venue?' }, { var: 'people', ask: 'How many people need makeup?', options: ['Just the bride', '2–5', '6 or more'] },
      { var: 'looks', ask: 'Which looks? (engagement, haldi, wedding, reception…)' }, { var: 'trial', ask: 'Would you like a trial?', options: ['Yes', 'No'] }, { var: 'budget', ask: 'Budget range?', options: ['Under ₹25k', '₹25k–60k', 'Above ₹60k'] },
    ],
    faqs: [{ q: 'Do you travel to the venue?', keywords: ['venue', 'travel', 'on location', 'home'], a: 'Yes, we do on-location bridal makeup. A travel fee applies outside the city; we include it in your quote.' }],
    rules: ['Enquiry first, not booking first: collect details, then a person sends a quote.', 'Never quote a final bridal price; say the team will share a quote.'], force_booking_mode: 'propose', enquiry_first: true, seasonal: ['Wedding season'] },
  nails: { key: 'nails', label: 'Nail studio', menu: DEFAULT_MENU,
    faqs: [{ q: 'Can I send a design?', keywords: ['design', 'reference', 'photo', 'picture'], a: 'Yes! Send a photo of the design here and we will attach it to your booking for the artist.' }],
    rules: ['Duration depends on design complexity: confirm the time with the artist for complex designs.'], revisit_days: { nails: 18 }, aftercare: { nails: 'Avoid hot water for 24 hours and use cuticle oil daily.' } },
  clinic: { key: 'clinic', label: 'Skin / aesthetic clinic', menu: [{ id: 'act:book', title: 'Book consultation' }, { id: 'act:prices', title: 'Treatments' }, { id: 'act:human', title: 'Talk to us' }],
    questions: [{ var: 'safety', ask: 'Before we book: are you pregnant, on medication, with allergies, or had a procedure in the last 4 weeks?', options: ['None of these', 'Yes, one applies'] }],
    faqs: [], rules: ['Never give medical advice or promise results: hand over to a person.', 'Health details are sensitive: do not repeat them.', 'No outcome claims in marketing.'], force_booking_mode: 'propose', revisit_days: { laser: 35 } },
  spa: { key: 'spa', label: 'Spa / massage', menu: DEFAULT_MENU, questions: [{ var: 'therapist_pref', ask: 'Do you prefer a male or female therapist?', options: ['Female', 'Male', 'No preference'] }],
    faqs: [{ q: 'Do you offer couple massages?', keywords: ['couple', 'couples', 'two people'], a: 'Yes, we have a couples room. Tell us the date and we will check both therapists.' }],
    rules: ['Strictly professional: an inappropriate request gets one firm reply, then the chat is handed over and blocked.'], aftercare: { massage: 'Drink plenty of water today and avoid a hot shower for an hour.' } },
  hair_colour: { key: 'hair_colour', label: 'Hair & colour studio', menu: DEFAULT_MENU,
    faqs: [{ q: 'Do I need a patch test?', keywords: ['patch test', 'allergy test'], a: 'For first-time colour we do a quick patch test at least 48 hours before. It takes 5 minutes at the salon.' }],
    rules: ['First-time colour needs a patch test 48 h before; do not book colour sooner for a first-timer.'],
    prep: { colour: 'Please do the patch test at least 48 hours before, and come with unwashed hair (1 day).' }, aftercare: { colour: 'Wait 72 hours before washing, use sulphate-free shampoo.', keratin: 'No wash, ties or clips for 72 hours.' }, revisit_days: { colour: 49, keratin: 120 } },
  lash_brow: { key: 'lash_brow', label: 'Lash & brow', menu: DEFAULT_MENU, faqs: [], rules: ['A patch test is needed before lash extensions.'], revisit_days: { lash: 18, brow: 21 }, aftercare: { lash: 'Keep lashes dry for 24 hours and avoid oil-based products.' } },
  kids: { key: 'kids', label: 'Kids', menu: DEFAULT_MENU, faqs: [], rules: ['Talk to the guardian, never to the child.', 'No marketing addressed to minors.'], no_marketing_to_minors: true },
  home_service: { key: 'home_service', label: 'Home service', menu: DEFAULT_MENU, questions: [{ var: 'address', ask: 'Please share your address with a landmark (or send your location).' }],
    faqs: [{ q: 'Which areas do you cover?', keywords: ['area', 'areas', 'come home', 'home service', 'ghar'], a: 'We cover the areas listed on our site; a travel fee may apply. Share your location and we will confirm.' }],
    rules: ['Check the service area before confirming.', 'Give an arrival window, not an exact time.'] },
};

export interface ResolvedPack { types: string[]; menu: { id: string; title: string }[]; faqs: TypePack['faqs']; rules: string[]; questions: NonNullable<TypePack['questions']>; force_booking_mode: 'propose' | 'off' | null; enquiry_first: boolean; tone: string | null;
  prep: Record<string, string>; aftercare: Record<string, string>; revisit_days: Record<string, number>; audience: string; home_service: boolean; clinic: boolean; asks_type_first: boolean }

/** Union of the salon's packs. Unknown types are ignored; no types = unisex defaults. */
export async function salonPack(ctx: Ctx, businessId: string): Promise<ResolvedPack> {
  const b = await one<{ profile: any }>(ctx, 'SELECT profile FROM businesses WHERE id = $1', [businessId]);
  const p = b?.profile ?? {};
  const types: string[] = (Array.isArray(p.salon_types) && p.salon_types.length ? p.salon_types : ['unisex']).filter((t: string) => TYPE_PACKS[t]);
  if (p.home_service && !types.includes('home_service')) types.push('home_service');
  const packs = types.map((t) => TYPE_PACKS[t]);
  const first = packs[0] ?? TYPE_PACKS.unisex;
  const merge = <T>(f: (x: TypePack) => Record<string, T> | undefined) => Object.assign({}, ...packs.map((x) => f(x) ?? {}));
  const force = packs.some((x) => x.force_booking_mode === 'off') ? 'off' : packs.some((x) => x.force_booking_mode === 'propose') ? 'propose' : null;
  return {
    types, menu: packs.length > 1 ? DEFAULT_MENU : first.menu, faqs: packs.flatMap((x) => x.faqs), rules: [...new Set(packs.flatMap((x) => x.rules))], questions: packs.flatMap((x) => x.questions ?? []),
    force_booking_mode: force, enquiry_first: packs.length === 1 && !!first.enquiry_first, tone: first.tone ?? null,
    prep: merge((x) => x.prep), aftercare: merge((x) => x.aftercare), revisit_days: merge((x) => x.revisit_days), audience: p.audience ?? 'all', home_service: !!p.home_service,
    clinic: types.includes('clinic'), asks_type_first: packs.length > 1,
  };
}
