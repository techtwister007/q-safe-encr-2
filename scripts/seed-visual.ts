/**
 * Extra demo salons for the visual checks (npm run seed first): one with very long names and 70+ services,
 * one with almost no data (no photos, offers, staff, hours or address).
 *   npx tsx scripts/seed-visual.ts
 */
import { withTx, SYSTEM, q, closePools, createBusiness, addBusinessMember, upsertCategory, upsertItem, upsertStaff, setSiteTemplate, publishSite, updateSiteDraft, upsertOffer } from '../packages/core/src/index.ts';

const agency = (await withTx(SYSTEM, (ctx) => q(ctx, `SELECT id FROM agencies WHERE slug = 'vectorscale'`)))[0];
if (!agency) { console.error('Run npm run seed first'); process.exit(1); }
const exists = async (slug: string) => (await withTx(SYSTEM, (ctx) => q(ctx, 'SELECT 1 FROM businesses WHERE slug = $1', [slug]))).length > 0;

if (!await exists('long-content-salon')) await withTx(SYSTEM, async (ctx) => {
  const b = await createBusiness(ctx, { agency_id: agency.id, name: 'The Extraordinarily Long Named Unisex Hair, Skin, Nail and Bridal Makeup Studio and Day Spa of Vijay Nagar', slug: 'long-content-salon', plan: 'premium', profile: {
    address: 'Third Floor, Opposite the Very Large Shopping Complex, Scheme Number 54, Vijay Nagar Main Road, Indore, Madhya Pradesh 452010', city: 'Indore', phone: '+919800000777', about: 'We have been looking after hair, skin and nails for more than twenty years. '.repeat(6),
    hours: { mon: { open: '09:00', close: '22:00' }, tue: { open: '09:00', close: '22:00' }, wed: { open: '09:00', close: '22:00' }, thu: { open: '09:00', close: '22:00' }, fri: { open: '09:00', close: '22:00' }, sat: { open: '09:00', close: '22:00' }, sun: 'closed' },
    faq: [{ q: 'A very long question that goes on and on to see how the summary row wraps on a narrow phone screen?', a: 'A very long answer. '.repeat(20) }] } });
  const names = ['Keratin smoothening treatment with deep conditioning and heat protection', 'Advanced balayage and global colour with olaplex bond repair', 'Signature hydrating facial with vitamin C serum and LED light therapy', 'Pre-bridal package: six sessions of skin, hair and body polish', 'Gel nail extension with hand-painted nail art and chrome finish'];
  const cats = [];
  for (let c = 0; c < 6; c++) cats.push(await upsertCategory(ctx, b.id, { name: ['Hair care and styling', 'Skin and facials', 'Nails and hands and feet', 'Bridal and occasion makeup', 'Waxing and threading', 'Spa and massage rituals'][c], sort: c }));
  for (let i = 0; i < 72; i++) await upsertItem(ctx, b.id, { category_id: cats[i % 6].id, name: i < 5 ? names[i] : `Service number ${i + 1} ${['Cut', 'Colour', 'Facial', 'Spa', 'Wax', 'Nails'][i % 6]}`, description: i % 4 === 0 ? 'Long description. '.repeat(30) : undefined, price_paise: 50000 + i * 12345, duration_min: 30 + (i % 5) * 15 });
  for (const n of ['Aishwarya Venkataraghavan Subramanian', 'Dr. Priyadarshini Chattopadhyay', 'Ravi']) await upsertStaff(ctx, b.id, { name: n, level: 'senior' });
  await upsertOffer(ctx, b.id, { code: 'MONSOONGLOW2026', name: 'Monsoon glow: a very long offer name that needs to wrap nicely', kind: 'percent', value: 25 });
  await setSiteTemplate(ctx, b.id, 'salon-blush');
  await updateSiteDraft(ctx, b.id, { content: { testimonials: [{ name: 'A. Customer With A Long Name', text: 'Wonderful! '.repeat(40), rating: 5 }] } });
  await publishSite(ctx, b.id, 'Visual test');
});

if (!await exists('bare-studio')) await withTx(SYSTEM, async (ctx) => {
  const b = await createBusiness(ctx, { agency_id: agency.id, name: 'Bare Studio', slug: 'bare-studio', plan: 'basic', profile: {} });
  const c = await upsertCategory(ctx, b.id, { name: 'Hair', sort: 1 });
  await upsertItem(ctx, b.id, { category_id: c.id, name: 'Haircut', price_paise: 30000, duration_min: 30 });
  await setSiteTemplate(ctx, b.id, 'salon-blush');
  await publishSite(ctx, b.id, 'Visual test');
});
await withTx(SYSTEM, async (ctx) => {
  const b = await q(ctx, "SELECT id FROM businesses WHERE slug = 'bare-studio'");
  const u = await q(ctx, "SELECT id FROM users WHERE email = 'bare@example.in'");
  if (b[0] && !u[0]) await addBusinessMember(ctx, b[0].id, { email: 'bare@example.in', name: 'Bare Owner', password: 'bare1234', role: 'owner' });
});
await closePools();
console.log('visual salons ready: long-content-salon, bare-studio');
