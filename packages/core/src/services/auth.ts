import { withTx, SYSTEM, q, one, type Actor, type Ctx, hasAgencyPerm, requirePerm } from '../context.ts';
import { forbidden, unauthorized, badRequest, notFound } from '../errors.ts';
import { AGENCY_BUSINESS_PERMISSIONS, AGENCY_PERMISSIONS, ROLE_PERMISSIONS, WHATSAPP_PERMISSIONS, expandKeyPermissions, type BusinessRole, type Permission } from '../permissions.ts';
import { hashPassword, randomToken, sha256, verifyPassword } from '../util.ts';
import { audit } from './audit.ts';

const SESSION_DAYS = 30;

export async function login(email: string, password: string) {
  return withTx(SYSTEM, async (ctx) => {
    const u = await one<{ id: string; password_hash: string; active: boolean; name: string }>(ctx, 'SELECT id, password_hash, active, name FROM users WHERE lower(email) = lower($1)', [email]);
    if (!u || !u.active || !verifyPassword(password, u.password_hash)) throw unauthorized('Wrong email or password');
    const token = randomToken();
    await q(ctx, 'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)', [sha256(token), u.id, new Date(Date.now() + SESSION_DAYS * 86400000)]);
    return { token, user: { id: u.id, name: u.name } };
  });
}

/** Counter PIN login: pick a team member of the business and enter their 4–6 digit PIN. */
export async function pinLogin(businessId: string, memberId: string, pin: string) {
  return withTx(SYSTEM, async (ctx) => {
    const m = await one<{ user_id: string; pin_hash: string; active: boolean; name: string }>(ctx,
      `SELECT bm.user_id, bm.pin_hash, bm.active, u.name FROM business_members bm JOIN users u ON u.id = bm.user_id WHERE bm.id = $1 AND bm.business_id = $2`, [memberId, businessId]);
    if (!m || !m.active || !verifyPassword(pin, m.pin_hash)) throw unauthorized('Wrong PIN');
    const token = randomToken();
    await q(ctx, 'INSERT INTO sessions (token_hash, user_id, business_id, expires_at) VALUES ($1,$2,$3,$4)', [sha256(token), m.user_id, businessId, new Date(Date.now() + 86400000)]);
    return { token, user: { id: m.user_id, name: m.name } };
  });
}

export async function logout(token: string) {
  await withTx(SYSTEM, (ctx) => q(ctx, 'DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]));
}

/** Build the actor (scopes + permissions) for a user. If pinBusinessId is set, the session is limited to that business. */
export async function actorForUser(ctx: Ctx, userId: string, pinBusinessId?: string | null): Promise<Actor> {
  const u = await one<{ id: string; name: string; is_platform_admin: boolean; active: boolean }>(ctx, 'SELECT id, name, is_platform_admin, active FROM users WHERE id = $1', [userId]);
  if (!u || !u.active) throw unauthorized();
  const actor: Actor = { type: 'user', id: u.id, name: u.name, platform: false, agencyIds: [], businessIds: [], perms: {}, agencyPerms: {}, roles: {}, staffIds: {} };
  if (u.is_platform_admin && !pinBusinessId) {
    actor.platform = true;
    return actor;
  }
  if (!pinBusinessId) {
    const agencies = await q<{ agency_id: string; role: string }>(ctx, 'SELECT agency_id, role FROM agency_members WHERE user_id = $1', [userId]);
    for (const a of agencies) {
      if (a.role === 'agency_admin') {
        actor.agencyIds.push(a.agency_id);
        actor.agencyPerms[a.agency_id] = [...AGENCY_PERMISSIONS];
        const bs = await q<{ id: string }>(ctx, 'SELECT id FROM businesses WHERE agency_id = $1', [a.agency_id]);
        for (const b of bs) { actor.businessIds.push(b.id); actor.perms[b.id] = [...AGENCY_BUSINESS_PERMISSIONS]; actor.roles[b.id] = 'agency'; }
      } else {
        actor.agencyPerms[a.agency_id] = ['agency.read'];
        const bs = await q<{ business_id: string }>(ctx, 'SELECT business_id FROM agency_assignments WHERE agency_id = $1 AND user_id = $2', [a.agency_id, userId]);
        for (const b of bs) { actor.businessIds.push(b.business_id); actor.perms[b.business_id] = [...AGENCY_BUSINESS_PERMISSIONS]; actor.roles[b.business_id] = 'agency'; }
      }
    }
  }
  const members = await q<{ business_id: string; role: BusinessRole; extra_permissions: string[]; staff_id: string | null }>(ctx,
    `SELECT business_id, role, extra_permissions, staff_id FROM business_members WHERE user_id = $1 AND active ${pinBusinessId ? 'AND business_id = $2' : ''}`,
    pinBusinessId ? [userId, pinBusinessId] : [userId]);
  for (const m of members) {
    if (actor.perms[m.business_id]) continue; // agency access already broader
    actor.businessIds.push(m.business_id);
    actor.perms[m.business_id] = [...new Set([...ROLE_PERMISSIONS[m.role], ...(m.extra_permissions as Permission[])])];
    actor.roles[m.business_id] = m.role;
    actor.staffIds![m.business_id] = m.staff_id;
  }
  if (pinBusinessId && !actor.businessIds.length) throw forbidden();
  return actor;
}

export async function actorForSession(token: string): Promise<Actor> {
  return withTx(SYSTEM, async (ctx) => {
    const s = await one<{ user_id: string; business_id: string | null; expires_at: Date }>(ctx, 'SELECT user_id, business_id, expires_at FROM sessions WHERE token_hash = $1', [sha256(token)]);
    if (!s || new Date(s.expires_at) < new Date()) throw unauthorized('Session expired');
    return actorForUser(ctx, s.user_id, s.business_id);
  });
}

export async function actorForApiKey(token: string): Promise<Actor> {
  return withTx(SYSTEM, async (ctx) => {
    const k = await one<{ id: string; agency_id: string; business_id: string | null; name: string; kind: 'agent' | 'whatsapp' | 'integration'; permissions: string[]; risky_requires_approval: boolean; revoked_at: Date | null }>(ctx,
      'SELECT * FROM api_keys WHERE token_hash = $1', [sha256(token)]);
    if (!k || k.revoked_at) throw unauthorized('Invalid or revoked API key');
    await q(ctx, 'UPDATE api_keys SET last_used_at = now() WHERE id = $1', [k.id]);
    const businesses = k.business_id ? [k.business_id] : (await q<{ id: string }>(ctx, 'SELECT id FROM businesses WHERE agency_id = $1', [k.agency_id])).map((b) => b.id);
    const exp = k.kind === 'whatsapp' ? { business: WHATSAPP_PERMISSIONS, agency: ['agency.read' as const] } : expandKeyPermissions(k.permissions);
    const actor: Actor = {
      type: 'api_key', id: k.id, name: k.name, platform: false,
      agencyIds: k.business_id ? [] : [k.agency_id], businessIds: businesses,
      perms: Object.fromEntries(businesses.map((b) => [b, exp.business])),
      agencyPerms: { [k.agency_id]: k.business_id ? exp.agency.filter((p) => p === 'agency.read') : exp.agency },
      roles: Object.fromEntries(businesses.map((b) => [b, 'agency' as const])),
      keyKind: k.kind, riskyRequiresApproval: k.risky_requires_approval,
    };
    return actor;
  });
}

export async function createApiKey(ctx: Ctx, input: { agency_id: string; business_id?: string | null; name: string; kind?: 'agent' | 'whatsapp' | 'integration'; permissions?: string[]; risky_requires_approval?: boolean }) {
  if (!hasAgencyPerm(ctx, input.agency_id, 'keys.write')) throw forbidden();
  if (ctx.actor.type === 'api_key') throw forbidden('API keys cannot create API keys');
  const token = `vs_${input.kind === 'whatsapp' ? 'wa' : 'ak'}_${randomToken(24)}`;
  const row = await one(ctx, `INSERT INTO api_keys (agency_id, business_id, name, kind, token_hash, token_prefix, permissions, risky_requires_approval)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, agency_id, business_id, name, kind, token_prefix, permissions, risky_requires_approval, created_at`,
    [input.agency_id, input.business_id ?? null, input.name, input.kind ?? 'agent', sha256(token), token.slice(0, 10), input.permissions ?? ['read'], input.risky_requires_approval ?? true]);
  await audit(ctx, { agency_id: input.agency_id, business_id: input.business_id ?? null, action: 'api_key.create', entity: 'api_key', entity_id: row.id, after: { name: input.name, kind: input.kind, permissions: input.permissions } });
  return { ...row, token };
}

export async function listApiKeys(ctx: Ctx, agencyId: string) {
  if (!hasAgencyPerm(ctx, agencyId, 'keys.write')) throw forbidden();
  return q(ctx, 'SELECT id, agency_id, business_id, name, kind, token_prefix, permissions, risky_requires_approval, revoked_at, last_used_at, created_at FROM api_keys WHERE agency_id = $1 ORDER BY created_at DESC', [agencyId]);
}

/** Kill switch for a key. */
export async function revokeApiKey(ctx: Ctx, agencyId: string, keyId: string) {
  if (!hasAgencyPerm(ctx, agencyId, 'keys.write')) throw forbidden();
  const r = await one(ctx, 'UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND agency_id = $2 RETURNING id', [keyId, agencyId]);
  if (!r) throw notFound('API key');
  await audit(ctx, { agency_id: agencyId, action: 'api_key.revoke', entity: 'api_key', entity_id: keyId });
  return { revoked: true };
}

// ───────── Users & team ─────────
export async function createUser(ctx: Ctx, input: { email?: string | null; name: string; password?: string | null; is_platform_admin?: boolean }) {
  if (input.is_platform_admin && !(ctx.actor.platform)) throw forbidden();
  if (input.email) {
    const exists = await one(ctx, 'SELECT id FROM users WHERE lower(email) = lower($1)', [input.email]);
    if (exists) return exists as { id: string };
  }
  return (await one<{ id: string }>(ctx, 'INSERT INTO users (email, name, password_hash, is_platform_admin) VALUES ($1,$2,$3,$4) RETURNING id, email, name',
    [input.email ?? null, input.name, input.password ? hashPassword(input.password) : null, !!input.is_platform_admin]))!;
}

export async function addBusinessMember(ctx: Ctx, businessId: string, input: { user_id?: string; email?: string | null; name: string; password?: string | null; role: BusinessRole; pin?: string | null; staff_id?: string | null; extra_permissions?: string[] }) {
  requirePerm(ctx, businessId, 'users.write');
  if (input.role === 'owner' && ctx.actor.roles[businessId] !== 'agency' && !ctx.actor.platform && ctx.actor.type !== 'system') throw forbidden('Only VectorScale can add owners');
  if (input.pin && !/^\d{4,6}$/.test(input.pin)) throw badRequest('PIN must be 4–6 digits');
  const userId = input.user_id ?? (await createUser(ctx, { email: input.email, name: input.name, password: input.password })).id;
  const row = await one(ctx, `INSERT INTO business_members (business_id, user_id, role, pin_hash, staff_id, extra_permissions) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (business_id, user_id) DO UPDATE SET role = EXCLUDED.role, pin_hash = coalesce(EXCLUDED.pin_hash, business_members.pin_hash), staff_id = EXCLUDED.staff_id, extra_permissions = EXCLUDED.extra_permissions, active = true
    RETURNING id, business_id, user_id, role, staff_id, active`,
    [businessId, userId, input.role, input.pin ? hashPassword(input.pin) : null, input.staff_id ?? null, input.extra_permissions ?? []]);
  await audit(ctx, { business_id: businessId, action: 'member.upsert', entity: 'business_member', entity_id: row.id, after: { name: input.name, role: input.role } });
  return row;
}

export async function listMembers(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'business.read');
  return q(ctx, `SELECT bm.id, bm.role, bm.active, bm.staff_id, u.name, u.email, (bm.pin_hash IS NOT NULL) AS has_pin FROM business_members bm JOIN users u ON u.id = bm.user_id WHERE bm.business_id = $1 ORDER BY u.name`, [businessId]);
}

/** Public list used on the counter PIN screen (names only). */
export async function pinMembers(ctx: Ctx, businessId: string) {
  return q(ctx, `SELECT bm.id, u.name, bm.role FROM business_members bm JOIN users u ON u.id = bm.user_id WHERE bm.business_id = $1 AND bm.active AND bm.pin_hash IS NOT NULL ORDER BY u.name`, [businessId]);
}

export async function setMemberActive(ctx: Ctx, businessId: string, memberId: string, active: boolean) {
  requirePerm(ctx, businessId, 'users.write');
  const r = await one(ctx, 'UPDATE business_members SET active = $3 WHERE id = $1 AND business_id = $2 RETURNING id, user_id', [memberId, businessId, active]);
  if (!r) throw notFound('Member');
  if (!active) await q(ctx, 'DELETE FROM sessions WHERE user_id = $1 AND business_id = $2', [r.user_id, businessId]);
  await audit(ctx, { business_id: businessId, action: active ? 'member.enable' : 'member.disable', entity: 'business_member', entity_id: memberId });
  return { id: memberId, active };
}

export async function addAgencyMember(ctx: Ctx, agencyId: string, input: { email: string; name: string; password?: string; role: 'agency_admin' | 'agency_manager'; business_ids?: string[] }) {
  if (!hasAgencyPerm(ctx, agencyId, 'agency.write')) throw forbidden();
  const u = await createUser(ctx, { email: input.email, name: input.name, password: input.password });
  await q(ctx, 'INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (agency_id, user_id) DO UPDATE SET role = EXCLUDED.role', [agencyId, u.id, input.role]);
  for (const b of input.business_ids ?? []) {
    await q(ctx, 'INSERT INTO agency_assignments (agency_id, user_id, business_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [agencyId, u.id, b]);
  }
  await audit(ctx, { agency_id: agencyId, action: 'agency_member.upsert', entity: 'user', entity_id: u.id, after: { role: input.role, business_ids: input.business_ids } });
  return { user_id: u.id, role: input.role };
}

export async function me(actor: Actor) {
  return withTx(SYSTEM, async (ctx) => {
    const businesses = actor.platform
      ? await q(ctx, 'SELECT id, name, slug, vertical, plan, agency_id FROM businesses ORDER BY name')
      : actor.businessIds.length ? await q(ctx, 'SELECT id, name, slug, vertical, plan, agency_id FROM businesses WHERE id = ANY($1) ORDER BY name', [actor.businessIds]) : [];
    const agencies = actor.platform ? await q(ctx, 'SELECT id, name, slug FROM agencies ORDER BY name')
      : await q(ctx, 'SELECT id, name, slug FROM agencies WHERE id = ANY($1)', [Object.keys(actor.agencyPerms)]);
    return {
      actor: { type: actor.type, id: actor.id, name: actor.name, platform: actor.platform },
      businesses: businesses.map((b: any) => ({ ...b, role: actor.platform ? 'agency' : actor.roles[b.id], permissions: actor.platform ? ['*'] : actor.perms[b.id] })),
      agencies: agencies.map((a: any) => ({ ...a, permissions: actor.platform ? ['*'] : actor.agencyPerms[a.id] })),
    };
  });
}
