import { type Ctx } from './context.ts';
import { upsertCategory, upsertItem, upsertStaff, upsertStoredValueProduct, upsertOffer } from './services/catalogue.ts';

/** A realistic unisex salon menu used by the seed script and tests. Prices in paise. */
export async function setupDemoSalon(ctx: Ctx, businessId: string) {
  const hair = await upsertCategory(ctx, businessId, { name: 'Hair', taxonomy_key: 'hair', sort: 1 });
  const skin = await upsertCategory(ctx, businessId, { name: 'Skin', taxonomy_key: 'skin', sort: 2 });
  const groom = await upsertCategory(ctx, businessId, { name: 'Grooming', taxonomy_key: 'grooming', sort: 3 });
  const bridal = await upsertCategory(ctx, businessId, { name: 'Bridal & Makeup', taxonomy_key: 'bridal', sort: 4 });
  const retail = await upsertCategory(ctx, businessId, { name: 'Products', kind: 'product', taxonomy_key: 'retail', sort: 5 });

  const haircut = await upsertItem(ctx, businessId, { category_id: hair.id, name: 'Haircut', price_paise: 30000, duration_min: 30, revisit_min_days: 30, revisit_max_days: 45, taxonomy_key: 'haircut-women',
    variants: [{ dimension: 'gender', name: 'Men', price_paise: 30000, duration_min: 30 }, { dimension: 'gender', name: 'Women', price_paise: 50000, duration_min: 45 }] });
  const spa = await upsertItem(ctx, businessId, { category_id: hair.id, name: 'Hair spa', price_paise: 120000, duration_min: 60, revisit_min_days: 30, revisit_max_days: 45, taxonomy_key: 'hair-spa',
    variants: [{ dimension: 'hair_length', name: 'Short', price_paise: 100000 }, { dimension: 'hair_length', name: 'Medium', price_paise: 120000 }, { dimension: 'hair_length', name: 'Long', price_paise: 150000, duration_min: 75 }],
    addons: [{ name: 'Head massage', price_paise: 15000, duration_min: 15 }] });
  const colour = await upsertItem(ctx, businessId, { category_id: hair.id, name: 'Hair colour', price_paise: 150000, price_type: 'from', min_price_paise: 150000, max_price_paise: 600000, duration_min: 90, revisit_min_days: 45, revisit_max_days: 60, taxonomy_key: 'hair-colour-global' });
  const facial = await upsertItem(ctx, businessId, { category_id: skin.id, name: 'Facial', price_paise: 150000, duration_min: 60, revisit_min_days: 25, revisit_max_days: 30, taxonomy_key: 'facial' });
  const beard = await upsertItem(ctx, businessId, { category_id: groom.id, name: 'Beard trim', price_paise: 15000, duration_min: 15, revisit_min_days: 15, revisit_max_days: 20, taxonomy_key: 'beard-trim' });
  const bridalMakeup = await upsertItem(ctx, businessId, { category_id: bridal.id, name: 'Bridal makeup', price_paise: 1500000, duration_min: 180, tags: ['bridal'], taxonomy_key: 'bridal-makeup',
    variants: [{ dimension: 'tier', name: 'Classic', price_paise: 1500000 }, { dimension: 'tier', name: 'HD', price_paise: 2500000 }, { dimension: 'tier', name: 'Airbrush', price_paise: 3500000 }] });
  const shampoo = await upsertItem(ctx, businessId, { category_id: retail.id, kind: 'product', name: 'Shampoo 250ml', price_paise: 45000, gst_rate_bps: 1800, hsn_sac: '3305' });

  const ravi = await upsertStaff(ctx, businessId, { name: 'Ravi', level: 'senior', commission_bps: 1000, commission_overrides: { [skin.id]: 1500 } });
  const sana = await upsertStaff(ctx, businessId, { name: 'Sana', level: 'junior', commission_bps: 800 });
  const meera = await upsertStaff(ctx, businessId, { name: 'Meera', level: 'creative director', commission_bps: 1200 });

  const prepaid = await upsertStoredValueProduct(ctx, businessId, { type: 'prepaid', name: 'Prepaid ₹5,000 → ₹6,000', price_paise: 500000, credit_paise: 600000, validity_days: 365, family_shareable: true });
  const pkg = await upsertStoredValueProduct(ctx, businessId, { type: 'package', name: '6 Haircuts', price_paise: 120000, validity_days: 180, package_items: [{ item_id: haircut.id, sessions: 6 }] });
  const membership = await upsertStoredValueProduct(ctx, businessId, { type: 'membership', name: 'Gold membership', price_paise: 99900, validity_days: 365,
    member_benefits: { category_discounts: [{ category_id: hair.id, bps: 2000 }], item_prices: [{ item_id: facial.id, price_paise: 120000 }], monthly_free: [{ item_id: beard.id, count: 1 }] } });
  const offer = await upsertOffer(ctx, businessId, { code: 'FIRST20', name: '20% off first visit', kind: 'percent', value: 20 });
  return { hair, skin, groom, bridal, retail, haircut, spa, colour, facial, beard, bridalMakeup, shampoo, ravi, sana, meera, prepaid, pkg, membership, offer };
}
