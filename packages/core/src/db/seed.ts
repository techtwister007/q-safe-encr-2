/**
 * Demo data: `npm run seed` (add `-- --reset` to wipe the database first).
 * Creates the VectorScale agency, a premium demo salon with 60 days of history, a basic salon,
 * logins for every role, and API keys for an AI agent and the WhatsApp system.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  wa, migrate, withTx, SYSTEM, bootstrapPlatform, createAgency, createBusiness, addBusinessMember, createUser, q, setupDemoSalon, createCustomer, createOrder,
  createBooking, createLead, addReputationSnapshot, createSmartLink, publishSite, updateSiteDraft, submitClosing, createApiKey, actorForUser, closePools,
  zonedTime, localDate, addDays, requestBooking, previewBill, expectedForDay, generateMonthlyReport, setSiteTemplate, upsertStaff,
} from '../index.ts';

const reset = process.argv.includes('--reset');
if (process.env.NODE_ENV === 'production' && !process.argv.includes('--i-know-this-is-production')) {
  console.error('The demo seed is for development. In production use `npm run create-admin` (see DEPLOY.md).');
  process.exit(1);
}
await migrate({ reset });
await withTx(SYSTEM, (ctx) => bootstrapPlatform(ctx));

const exists = await withTx(SYSTEM, (ctx) => q(ctx, `SELECT id FROM agencies WHERE slug = 'vectorscale'`));
if (exists.length) {
  console.log('Demo data already present. Run `npm run seed -- --reset` to start over.');
  await closePools();
  process.exit(0);
}

const NAMES = ['Aarti Jain', 'Neha Sharma', 'Pooja Verma', 'Riya Gupta', 'Sneha Patel', 'Kavya Iyer', 'Ishita Rao', 'Megha Joshi', 'Anjali Singh', 'Tanvi Mehta',
  'Rahul Khanna', 'Arjun Nair', 'Vikram Das', 'Karan Malhotra', 'Rohit Yadav', 'Simran Kaur', 'Nidhi Agarwal', 'Shreya Ghosh', 'Divya Menon', 'Priya Kapoor'];

const out = await withTx(SYSTEM, async (ctx) => {
  const agency = await createAgency(ctx, { name: 'VectorScale', slug: 'vectorscale' });
  const admin = await createUser(ctx, { email: 'admin@vectorscale.in', name: 'VectorScale Admin', password: 'admin1234', is_platform_admin: true });
  await q(ctx, `INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1,$2,'agency_admin')`, [agency.id, admin.id]);
  const salon = await createBusiness(ctx, { agency_id: agency.id, name: 'Glamour Studio', slug: 'glamour-studio', plan: 'premium', tags: ['indore', 'unisex'], profile: {
    address: '12 MG Road, Vijay Nagar', city: 'Indore', phone: '+919800000001', whatsapp: '+919800000001', owner_phone: '+919800000009', owner_name: 'Asha',
    google_review_url: 'https://g.page/r/glamour-studio/review', instagram_url: 'https://instagram.com/glamourstudio', upi_id: 'glamour@upi', upi_name: 'Glamour Studio',
    about: 'Hair, skin and bridal studio in Vijay Nagar since 2015.', gstin: '23ABCDE1234F1Z5',
    hours: { mon: { open: '10:00', close: '21:00' }, tue: 'closed', wed: { open: '10:00', close: '21:00' }, thu: { open: '10:00', close: '21:00' }, fri: { open: '10:00', close: '21:00' }, sat: { open: '09:00', close: '21:30' }, sun: { open: '09:00', close: '21:30' } },
    faq: [{ q: 'Do I need an appointment?', a: 'Walk-ins are welcome; booking avoids waiting.' }, { q: 'Do you do bridal trials?', a: 'Yes, book a trial 2–4 weeks before the wedding.' }] } });
  const basic = await createBusiness(ctx, { agency_id: agency.id, name: 'Hair Hub', slug: 'hair-hub', plan: 'basic', tags: ['bhopal'], profile: { address: 'New Market, Bhopal', city: 'Bhopal', phone: '+919800000101', owner_phone: '+919800000109' } });
  const owner = await addBusinessMember(ctx, salon.id, { email: 'owner@glamour.in', name: 'Asha (Owner)', password: 'owner1234', role: 'owner', pin: '1111' });
  await addBusinessMember(ctx, salon.id, { email: 'desk@glamour.in', name: 'Priya (Reception)', password: 'desk1234', role: 'receptionist', pin: '2222' });
  await addBusinessMember(ctx, salon.id, { email: 'manager@glamour.in', name: 'Rohan (Manager)', password: 'manager1234', role: 'manager', pin: '3333' });
  await addBusinessMember(ctx, basic.id, { email: 'owner@hairhub.in', name: 'Bala (Owner)', password: 'owner1234', role: 'owner', pin: '1111' });
  const d = await setupDemoSalon(ctx, salon.id);
  await setupDemoSalon(ctx, basic.id);
  return { agency, admin, salon, basic, owner, d };
});

// 60 days of history (each day in its own transaction, as if it happened then)
const { salon, d } = out;
const today = localDate(new Date());
const customers: any[] = [];
await withTx(SYSTEM, async (ctx) => {
  for (let i = 0; i < NAMES.length; i++) {
    customers.push(await createCustomer(ctx, salon.id, { name: NAMES[i], phone: `98260${String(10000 + i * 37).padStart(5, '0')}`, consent: i % 4 === 3 ? 'unknown' : 'opted_in',
      birthday: `199${i % 10}-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`, gender: i < 10 || i > 14 ? 'female' : 'male', source: i % 3 === 0 ? 'instagram' : 'walk_in' }));
  }
}, { now: zonedTime(addDays(today, -61), '10:00') });

// mulberry32: small deterministic PRNG with well-mixed low bits (so customers get realistic, varied visit counts)
let seed = 7;
const rand = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (((t ^ (t >>> 14)) >>> 0) % n); };
// a few regulars, many occasional customers
const pickCustomer = () => customers[Math.min(customers.length - 1, Math.floor(Math.pow(rand(1000) / 1000, 1.6) * customers.length))];
const services = [
  () => ({ item_id: d.haircut.id, variant_id: d.haircut.variants[rand(2)].id }), () => ({ item_id: d.spa.id, variant_id: d.spa.variants[rand(3)].id }),
  () => ({ item_id: d.facial.id }), () => ({ item_id: d.beard.id }), () => ({ item_id: d.colour.id, price_paise: 150000 + rand(10) * 25000 }),
];
const staff = [d.ravi.id, d.sana.id, d.meera.id];
for (let day = 60; day >= 1; day--) {
  const date = addDays(today, -day);
  if (new Date(`${date}T00:00:00Z`).getUTCDay() === 2) continue; // closed Tuesdays
  const bills = 3 + rand(5);
  for (let b = 0; b < bills; b++) {
    const c = pickCustomer();
    const lines = [{ ...services[rand(services.length)](), staff_id: staff[rand(3)] }];
    if (rand(3) === 0) lines.push({ ...services[rand(services.length)](), staff_id: staff[rand(3)] });
    await withTx(SYSTEM, async (ctx) => {
      const p = await previewBill(ctx, salon.id, { customer_id: c.id, lines });
      const modes = ['cash', 'upi', 'upi', 'card'] as const;
      const bal = p.total_paise;
      await createOrder(ctx, salon.id, { customer_id: c.id, lines, payments: bal ? [{ mode: modes[rand(4)], amount_paise: bal }] : [] });
    }, { now: zonedTime(date, `${String(11 + b).padStart(2, '0')}:${String(rand(50) + 5).padStart(2, '0')}`) }).catch((e) => console.warn('skip bill', e.message));
  }
  await withTx(SYSTEM, async (ctx) => {
    const e = await expectedForDay(ctx, salon.id, date);
    const diff = rand(6) === 0 && e.by_mode.cash >= 10000 ? -10000 : 0;
    await submitClosing(ctx, salon.id, { date, counted_cash_paise: e.by_mode.cash + diff, note: diff ? 'Change given short' : null });
  }, { now: zonedTime(date, '21:10') });
}

// cards, bookings, leads, reputation, site, links
await withTx(SYSTEM, async (ctx) => {
  await createOrder(ctx, salon.id, { customer_id: customers[0].id, lines: [{ product_id: d.membership.id }], payments: [{ mode: 'upi', amount_paise: 99900 }] });
  await createOrder(ctx, salon.id, { customer_id: customers[1].id, lines: [{ product_id: d.prepaid.id }], payments: [{ mode: 'card', amount_paise: 500000 }] });
  await createOrder(ctx, salon.id, { customer_id: customers[10].id, lines: [{ product_id: d.pkg.id }], payments: [{ mode: 'cash', amount_paise: 120000 }] });
}, { now: zonedTime(addDays(today, -20), '12:00') });
await withTx(SYSTEM, async (ctx) => {
  const tomorrow = addDays(today, 1);
  await createBooking(ctx, salon.id, { customer_id: customers[2].id, start_at: zonedTime(tomorrow, '11:00').toISOString(), lines: [{ item_id: d.facial.id, staff_id: d.ravi.id }] });
  await createBooking(ctx, salon.id, { customer_id: customers[3].id, start_at: zonedTime(today, '17:30').toISOString(), lines: [{ item_id: d.haircut.id, variant_id: d.haircut.variants[1].id, staff_id: d.sana.id }] });
  await requestBooking(ctx, salon.id, { name: 'Bride Mehak', phone: '9826099001', items: [{ item_id: d.bridalMakeup.id, variant_id: d.bridalMakeup.variants[1].id }], date: addDays(today, 3), time_of_day: 'morning', source: 'website', event_date: addDays(today, 40) });
  await createLead(ctx, salon.id, { name: 'Sakshi', phone: '9826099002', source: 'instagram', interested_item_id: d.colour.id, notes: 'Asked price of global colour' });
  await createLead(ctx, salon.id, { name: 'Unknown caller', phone: '9826099003', source: 'call' });
  await addReputationSnapshot(ctx, salon.id, { date: addDays(today, -60), rating: 4.2, review_count: 86 });
  await addReputationSnapshot(ctx, salon.id, { date: addDays(today, -30), rating: 4.3, review_count: 104 });
  await addReputationSnapshot(ctx, salon.id, { date: today, rating: 4.5, review_count: 131 });
  await updateSiteDraft(ctx, salon.id, { content: { testimonials: [{ name: 'Neha', text: 'Best hair spa in Indore!', rating: 5 }, { name: 'Arjun', text: 'Quick, clean and friendly.', rating: 5 }], announcement: 'Bridal season bookings open' } });
  // customer app (Blush): photos, specialities, ratings, gallery, welcome copy, a holiday
  await setSiteTemplate(ctx, salon.id, 'salon-blush');
  await setSiteTemplate(ctx, out.basic.id, 'salon-blush');
  // demo images: a real photo (jpg, webp or png) dropped into apps/server/static/demo with the same name wins over the drawn placeholder
  const art = (n: string) => { for (const ext of ['webp', 'jpg', 'png']) if (existsSync(path.resolve(process.cwd(), `apps/server/static/demo/${n}.${ext}`))) return `/static/demo/${n}.${ext}`; return `/static/demo/${n}.svg`; };
  const photos: Record<string, string> = { Haircut: 'haircut', 'Hair spa': 'spa', 'Hair colour': 'colour', Facial: 'facial', 'Beard trim': 'beard', 'Bridal makeup': 'bridal', 'Shampoo 250ml': 'shampoo' };
  for (const [name, f] of Object.entries(photos)) await q(ctx, 'UPDATE catalogue_items SET photo_url = $3 WHERE business_id = $1 AND name = $2', [salon.id, name, art(`svc-${f}`)]);
  await q(ctx, `UPDATE catalogue_items SET description = $3 WHERE business_id = $1 AND name = $2`, [salon.id, 'Hair spa', 'A deep-conditioning spa with a relaxing scalp massage. Leaves hair soft, shiny and easy to manage. Choose your hair length for the right price and time.']);
  await q(ctx, `UPDATE catalogue_items SET description = $3 WHERE business_id = $1 AND name = $2`, [salon.id, 'Facial', 'A cleansing facial with exfoliation, massage and a mask matched to your skin type. Glow without the downtime.']);
  await q(ctx, `UPDATE catalogue_items SET description = $3 WHERE business_id = $1 AND name = $2`, [salon.id, 'Haircut', 'Consultation, wash, precision cut and a quick blow-dry. Choose men or women.']);
  await q(ctx, `UPDATE catalogue_categories SET icon = CASE name WHEN 'Hair' THEN 'scissors' WHEN 'Skin' THEN 'sparkles' WHEN 'Grooming' THEN 'scissors' WHEN 'Bridal & Makeup' THEN 'gem' ELSE icon END WHERE business_id = $1`, [salon.id]);
  const staffArt: [any, string, string[], string][] = [[d.ravi, 'staff-1', ['Precision cuts', 'Colour', 'Beard styling'], 'Ten years of cutting and colour. Calm, detail-focused and great with first-timers.'], [d.sana, 'staff-2', ['Blow-dry', 'Hair spa'], 'Loves soft waves and healthy hair rituals.'], [d.meera, 'staff-3', ['Bridal', 'Makeup', 'Skin'], 'Leads our bridal and skin studio.']];
  for (const [m, f, sp, bio] of staffArt) await q(ctx, 'UPDATE staff SET photo_url = $2, specialities = $3, bio = $4 WHERE id = $1', [m.id, art(f), sp, bio]);
  const isha = await upsertStaff(ctx, salon.id, { name: 'Isha', level: 'junior', commission_bps: 600 });
  await q(ctx, 'UPDATE staff SET photo_url = $2, specialities = $3 WHERE id = $1', [isha.id, art('staff-4'), ['Threading', 'Manicure']]);
  for (const [m, n] of [[d.ravi, 9], [d.sana, 5], [d.meera, 2]] as const) {
    const orders = await q(ctx, `SELECT DISTINCT o.id, o.customer_id FROM orders o JOIN order_lines l ON l.order_id = o.id WHERE o.business_id = $1 AND l.staff_id = $2 AND o.status = 'completed' AND NOT EXISTS (SELECT 1 FROM feedback f WHERE f.order_id = o.id) ORDER BY o.id LIMIT $3`, [salon.id, m.id, n]);
    let i = 0;
    for (const o of orders) await q(ctx, 'INSERT INTO feedback (business_id, order_id, customer_id, rating, created_at) VALUES ($1,$2,$3,$4,$5)', [salon.id, o.id, o.customer_id, [5, 5, 4, 5, 4, 5, 5, 4, 5][i++ % 9], new Date()]);
  }
  await q(ctx, `UPDATE businesses SET profile = profile || $2::jsonb WHERE id = $1`, [salon.id, JSON.stringify({ holidays: [{ date: addDays(today, 9), name: 'Festival holiday' }], city: 'Indore' })]);
  await updateSiteDraft(ctx, salon.id, { content: { hero_image: art('hero'), offer_image: art('gallery-3'), welcome: { headline: 'Look good, feel beautiful', highlight: 'beautiful', subline: 'Hair, skin and bridal care in Vijay Nagar. Book your next visit in a few taps.' }, gallery: [1, 2, 3, 4, 5, 6].map((i) => art(`gallery-${i}`)), about: 'Glamour Studio is a hair, skin and bridal studio in Vijay Nagar, Indore, open since 2015. Our stylists are trained in precision cuts, colour, skin care and bridal makeup.' } });
  await publishSite(ctx, salon.id, 'Launch');
  await publishSite(ctx, out.basic.id, 'Launch');
  await createSmartLink(ctx, salon.id, { placement: 'counter', label: 'Counter NFC standee', code: 'glam' });
  await createSmartLink(ctx, salon.id, { placement: 'mirror', label: 'Mirror QR' });
});

// last month's report as a draft for the agency to review
await withTx(SYSTEM, (ctx) => generateMonthlyReport(ctx, salon.id, addDays(today.slice(0, 7) + '-01', -1).slice(0, 7)));

// pretend the WhatsApp system delivered everything that was due before today
await withTx(SYSTEM, (ctx) => q(ctx, `UPDATE message_requests SET status = 'delivered', dispatched_at = send_after, status_at = send_after WHERE status = 'pending' AND send_after < $1`, [zonedTime(today, '00:00')]));

// WhatsApp engine on the fake provider: shared Mode A number, the premium salon's own Mode B number, approved
// template library, a few FAQs. Open Simulator in the staff app to chat with the bot.
await withTx(SYSTEM, async (ctx) => {
  await wa.setupFakeWhatsApp(ctx);
  await q(ctx, `UPDATE businesses SET profile = profile || '{"salon_types":["unisex","hair_colour"],"audience":"all"}'::jsonb WHERE id = $1`, [salon.id]);
  for (const f of [{ question: 'Is there parking?', keywords: ['parking', 'park'], answer: 'Yes, free parking in the building basement.' }, { question: 'Do you take cards?', keywords: ['card payment', 'pay by card', 'credit card'], answer: 'Yes: cash, UPI and all cards.' }])
    await wa.saveFaq(ctx, salon.id, f);
});

const agencyActor = await withTx(SYSTEM, (ctx) => actorForUser(ctx, out.admin.id));
const agentKey = await withTx(agencyActor, (ctx) => createApiKey(ctx, { agency_id: out.agency.id, name: 'Claude Code', kind: 'agent', permissions: ['write'] }));
const waKey = await withTx(agencyActor, (ctx) => createApiKey(ctx, { agency_id: out.agency.id, name: 'WhatsApp system', kind: 'whatsapp' }));
await closePools();

console.log(`
Demo ready.
  Staff app:       http://localhost:3000/app
  Demo salon site: http://localhost:3000/glamour-studio      Tap page: http://localhost:3000/t/glam
  Logins (email / password, PIN):
    VectorScale admin  admin@vectorscale.in / admin1234
    Salon owner        owner@glamour.in / owner1234   PIN 1111
    Reception          desk@glamour.in / desk1234     PIN 2222
    Manager            manager@glamour.in / manager1234 PIN 3333
  API keys (shown once):
    AI agent (MCP):    ${agentKey.token}
    WhatsApp system:   ${waKey.token}
  MCP: VS_API_URL=http://localhost:3000 VS_API_KEY=<agent key> npm run mcp
  WhatsApp simulator: staff app → Simulator (fake WhatsApp; AI receptionist uses the fake LLM unless XAI_API_KEY and XAI_MODEL are set)
`);
