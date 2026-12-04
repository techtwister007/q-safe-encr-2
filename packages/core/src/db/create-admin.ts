/**
 * Create the agency (if missing) and an agency admin. For production setup.
 *   ADMIN_PASSWORD=... npm run create-admin -- --email you@vectorscale.in --name "Your Name" [--agency VectorScale] [--slug vectorscale]
 */
import { withTx, SYSTEM, q, one, createAgency, createUser, migrate, bootstrapPlatform, closePools } from '../index.ts';

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const email = arg('email'), name = arg('name') ?? 'Admin', agencyName = arg('agency') ?? 'VectorScale', slug = arg('slug') ?? 'vectorscale';
const password = process.env.ADMIN_PASSWORD ?? '';
if (!email) { console.error('Usage: ADMIN_PASSWORD=... npm run create-admin -- --email you@example.com --name "Your Name"'); process.exit(1); }
if (password.length < 10) { console.error('Set ADMIN_PASSWORD (at least 10 characters).'); process.exit(1); }

await migrate();
await withTx(SYSTEM, (ctx) => bootstrapPlatform(ctx));
const r = await withTx(SYSTEM, async (ctx) => {
  const agency = (await one(ctx, 'SELECT * FROM agencies WHERE slug = $1', [slug])) ?? await createAgency(ctx, { name: agencyName, slug });
  if (await one(ctx, 'SELECT 1 FROM users WHERE lower(email) = lower($1)', [email])) throw new Error(`User ${email} already exists`);
  const user = await createUser(ctx, { email, name, password, is_platform_admin: true });
  await q(ctx, `INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1,$2,'agency_admin')`, [agency.id, user.id]);
  return { agency, user };
});
console.log(`Agency "${r.agency.name}" (${r.agency.id}); admin ${email} created. Log in at /app.`);
await closePools();
