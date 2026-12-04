import { migrate, withTx, SYSTEM, bootstrapPlatform, createAgency, createBusiness, addBusinessMember, createUser, actorForUser, q, type Actor } from '../src/index.ts';

export async function resetDb() {
  await migrate({ reset: true });
  await withTx(SYSTEM, (ctx) => bootstrapPlatform(ctx));
}

export async function sys<T>(fn: (ctx: any) => Promise<T>, now?: Date) {
  return withTx(SYSTEM, fn, { now });
}

export async function makeWorld() {
  return sys(async (ctx) => {
    const agency = await createAgency(ctx, { name: 'VectorScale', slug: 'vectorscale' });
    const a = await createBusiness(ctx, { agency_id: agency.id, name: 'Glamour Studio', plan: 'premium', tags: ['indore'], profile: { google_review_url: 'https://g.page/r/glamour/review', instagram_url: 'https://instagram.com/glamour', upi_id: 'glamour@upi', phone: '+919800000001', owner_phone: '+919800000009', address: 'MG Road, Indore' } });
    const b = await createBusiness(ctx, { agency_id: agency.id, name: 'Hair Hub', plan: 'basic', tags: ['bhopal'] });
    const ownerA = await addBusinessMember(ctx, a.id, { email: 'owner@glamour.test', name: 'Asha Owner', password: 'pass1234', role: 'owner', pin: '1111' });
    const recA = await addBusinessMember(ctx, a.id, { email: 'rec@glamour.test', name: 'Priya Reception', password: 'pass1234', role: 'receptionist', pin: '2222' });
    const ownerB = await addBusinessMember(ctx, b.id, { email: 'owner@hairhub.test', name: 'Bala Owner', password: 'pass1234', role: 'owner', pin: '3333' });
    const admin = await createUser(ctx, { email: 'admin@vectorscale.test', name: 'VS Admin', password: 'admin1234', is_platform_admin: true });
    await q(ctx, `INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1,$2,'agency_admin')`, [agency.id, admin.id]);
    const agencyUser = await createUser(ctx, { email: 'am@vectorscale.test', name: 'Agency Mgr', password: 'pass1234' });
    await q(ctx, `INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1,$2,'agency_admin')`, [agency.id, agencyUser.id]);
    return { agency, a, b, ownerA, recA, ownerB, admin, agencyUser };
  });
}

export async function actorOf(userId: string, pinBusinessId?: string): Promise<Actor> {
  return sys((ctx) => actorForUser(ctx, userId, pinBusinessId));
}
