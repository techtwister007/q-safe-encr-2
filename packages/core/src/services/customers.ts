import { hasPerm, one, q, requirePerm, type Ctx } from '../context.ts';
import { badRequest, conflict, notFound } from '../errors.ts';
import { addDays, localDate, maskPhone, normalizePhone, parseCsv, parseVcf, parseXlsx, requirePhone } from '../util.ts';
import { audit } from './audit.ts';
import { emit } from './events.ts';
import { flags } from './flags.ts';
import { customerBalances, importBalance } from './ledger.ts';
import { enqueueMessage } from './messaging.ts';
import { customerLinks } from './urls.ts';

export interface CustomerInput {
  name: string; phone?: string | null; gender?: string | null; birthday?: string | null; anniversary?: string | null; notes?: string | null;
  tags?: string[]; source?: string; consent?: 'opted_in' | 'opted_out' | 'unknown'; family_of?: string | null; preferred_staff_id?: string | null;
  /** create even if a customer with the same phone and name exists */
  force?: boolean;
}

const SOURCES = ['walk_in', 'phone', 'instagram', 'google', 'website', 'whatsapp', 'referral', 'tap', 'qr', 'import', 'campaign', 'other'];

function validDate(d: string | null | undefined) {
  if (d == null || d === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw badRequest(`Invalid date ${d} (use YYYY-MM-DD)`);
  return d;
}

async function upsertPerson(ctx: Ctx, phone: string) {
  return (await one<{ id: string }>(ctx, 'INSERT INTO persons (phone) VALUES ($1) ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone RETURNING id', [phone]))!.id;
}

export async function createCustomer(ctx: Ctx, businessId: string, input: CustomerInput) {
  requirePerm(ctx, businessId, 'customers.write');
  if (!input.name?.trim()) throw badRequest('Name is required');
  const phone = input.phone ? requirePhone(input.phone) : null;
  const source = input.source && SOURCES.includes(input.source) ? input.source : input.source ? 'other' : 'walk_in';
  let familyId: string | null = null;
  if (phone) {
    const same = await q(ctx, 'SELECT id, name, family_id FROM customers WHERE business_id = $1 AND phone = $2 AND merged_into IS NULL ORDER BY created_at', [businessId, phone]);
    const dup = same.find((s) => s.name.trim().toLowerCase() === input.name.trim().toLowerCase());
    if (dup && !input.force) throw conflict(`Looks like ${dup.name} (same number) already exists`, { existing_id: dup.id });
    if (same.length) familyId = same[0].family_id; // one phone, several people → one family
  }
  if (input.family_of) {
    const f = await one(ctx, 'SELECT family_id FROM customers WHERE id = $1 AND business_id = $2', [input.family_of, businessId]);
    if (!f) throw notFound('Family member');
    familyId = f.family_id;
  }
  const personId = phone ? await upsertPerson(ctx, phone) : null;
  const row = await one(ctx, `INSERT INTO customers (business_id, person_id, phone, name, gender, birthday, anniversary, notes, tags, source, whatsapp_consent, preferred_staff_id, family_id, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,coalesce($13, gen_random_uuid()),$14) RETURNING *`,
    [businessId, personId, phone, input.name.trim(), input.gender ?? null, validDate(input.birthday), validDate(input.anniversary), input.notes ?? null, input.tags ?? [], source,
      phone ? input.consent ?? 'unknown' : 'unknown', input.preferred_staff_id ?? null, familyId, ctx.now]);
  if (phone && input.consent && input.consent !== 'unknown') {
    await q(ctx, 'INSERT INTO consent_events (business_id, customer_id, status, source, created_at) VALUES ($1,$2,$3,$4,$5)', [businessId, row.id, input.consent, 'counter', ctx.now]);
  }
  await audit(ctx, { business_id: businessId, action: 'customer.create', entity: 'customer', entity_id: row.id, after: { name: row.name, phone: maskPhone(phone), source } });
  await emit(ctx, businessId, 'customer.created', row.id, { source });
  return row;
}

export async function updateCustomer(ctx: Ctx, businessId: string, id: string, patch: Partial<CustomerInput>) {
  requirePerm(ctx, businessId, 'customers.write');
  const before = await one(ctx, 'SELECT * FROM customers WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!before) throw notFound('Customer');
  let phone = before.phone;
  let personId = before.person_id;
  if (patch.phone !== undefined) {
    phone = patch.phone ? requirePhone(patch.phone) : null;
    personId = phone ? await upsertPerson(ctx, phone) : null;
  }
  const row = await one(ctx, `UPDATE customers SET name=$3, phone=$4, person_id=$5, gender=$6, birthday=$7, anniversary=$8, notes=$9, tags=$10, preferred_staff_id=$11 WHERE id=$1 AND business_id=$2 RETURNING *`,
    [id, businessId, patch.name?.trim() || before.name, phone, personId, patch.gender !== undefined ? patch.gender : before.gender,
      patch.birthday !== undefined ? validDate(patch.birthday) : before.birthday, patch.anniversary !== undefined ? validDate(patch.anniversary) : before.anniversary,
      patch.notes !== undefined ? patch.notes : before.notes, patch.tags ?? before.tags, patch.preferred_staff_id !== undefined ? patch.preferred_staff_id : before.preferred_staff_id]);
  await audit(ctx, { business_id: businessId, action: 'customer.update', entity: 'customer', entity_id: id, before: { ...before, phone: maskPhone(before.phone) }, after: { ...row, phone: maskPhone(row.phone) } });
  return row;
}

async function shouldMask(ctx: Ctx, businessId: string) {
  if (!hasPerm(ctx, businessId, 'customers.phone')) return true;
  if (ctx.actor.roles[businessId] !== 'receptionist') return false;
  return !!(await flags(ctx, businessId))['privacy.mask_phone_for_reception'];
}

/** Counter search: digits match the start or the end of the number; text matches the name. */
export async function searchCustomers(ctx: Ctx, businessId: string, term: string, limit = 15) {
  requirePerm(ctx, businessId, 'customers.read');
  const t = term.trim();
  const digits = t.replace(/\D/g, '');
  let rows: any[];
  if (digits.length >= 3 && digits.length === t.replace(/[\s+-]/g, '').length) {
    const d = digits.length > 10 ? digits.slice(-10) : digits;
    rows = await q(ctx, `SELECT * FROM customers WHERE business_id = $1 AND merged_into IS NULL AND (phone LIKE $2 OR phone LIKE $3)
      ORDER BY last_visit_at DESC NULLS LAST LIMIT $4`, [businessId, `+91${d}%`, `%${d}`, limit]);
  } else if (t.length >= 2) {
    rows = await q(ctx, `SELECT * FROM customers WHERE business_id = $1 AND merged_into IS NULL AND name ILIKE $2 ORDER BY last_visit_at DESC NULLS LAST LIMIT $3`, [businessId, `%${t}%`, limit]);
  } else return [];
  const mask = await shouldMask(ctx, businessId);
  const out = [];
  for (const c of rows) {
    const bal = await customerBalances(ctx, c.id);
    out.push({
      id: c.id, name: c.name, phone: mask ? maskPhone(c.phone) : c.phone, family_id: c.family_id, last_visit_at: c.last_visit_at, visits_count: c.visits_count,
      badges: await badgesFor(ctx, businessId, c, bal),
    });
  }
  return out;
}

export async function badgesFor(ctx: Ctx, businessId: string, c: any, bal: Awaited<ReturnType<typeof customerBalances>>) {
  const badges: { key: string; label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'grey' }[] = [];
  if (bal.is_member) badges.push({ key: 'member', label: 'Member', tone: 'blue' });
  if (bal.prepaid_paise > 0) badges.push({ key: 'prepaid', label: `₹${(bal.prepaid_paise / 100).toLocaleString('en-IN')} prepaid`, tone: 'green' });
  for (const e of bal.entitlements.filter((x) => x.type === 'package')) {
    for (const s of e.sessions ?? []) if (s.left > 0) badges.push({ key: 'sessions', label: `${s.left} ${s.item_name} left`, tone: 'green' });
  }
  if (bal.points > 0) badges.push({ key: 'points', label: `${bal.points} points`, tone: 'blue' });
  if (bal.stamps > 0) badges.push({ key: 'stamps', label: `${bal.stamps} stamps`, tone: 'blue' });
  const soon = bal.entitlements.filter((e) => e.expires_at && new Date(e.expires_at).getTime() - ctx.now.getTime() < 30 * 86400000);
  if (soon.length) badges.push({ key: 'expiring', label: `Expires ${localDate(new Date(soon[0].expires_at!)).slice(5)}`, tone: 'amber' });
  const today = localDate(ctx.now);
  const inWeek = (d: string | null) => {
    if (!d) return false;
    for (let i = 0; i < 7; i++) if (addDays(today, i).slice(5) === d.slice(5)) return true;
    return false;
  };
  if (inWeek(c.birthday)) badges.push({ key: 'birthday', label: 'Birthday this week', tone: 'amber' });
  if (inWeek(c.anniversary)) badges.push({ key: 'anniversary', label: 'Anniversary this week', tone: 'amber' });
  const due = await one(ctx, `SELECT 1 FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN catalogue_items i ON i.id = l.item_id
    WHERE o.customer_id = $1 AND o.status = 'completed' AND i.revisit_min_days IS NOT NULL
    GROUP BY i.id, i.revisit_min_days HAVING max(o.created_at) + make_interval(days => i.revisit_min_days) <= $2 LIMIT 1`, [c.id, ctx.now]);
  if (due && c.last_visit_at && new Date(c.last_visit_at).getTime() + 7 * 86400000 < ctx.now.getTime()) badges.push({ key: 'due', label: 'Due for revisit', tone: 'amber' });
  const complaint = await one(ctx, `SELECT 1 FROM complaints WHERE customer_id = $1 AND status <> 'resolved' LIMIT 1`, [c.id]);
  if (complaint) badges.push({ key: 'complaint', label: 'Open complaint', tone: 'red' });
  const dueAmt = await one<{ due: number }>(ctx, `SELECT coalesce(sum(due_paise),0)::int AS due FROM orders WHERE customer_id = $1 AND status = 'completed'`, [c.id]);
  if (dueAmt && dueAmt.due > 0) badges.push({ key: 'pending_payment', label: `₹${dueAmt.due / 100} pending`, tone: 'red' });
  if (c.whatsapp_consent === 'opted_out') badges.push({ key: 'no_whatsapp', label: 'No WhatsApp', tone: 'grey' });
  if (c.no_show_count >= 2) badges.push({ key: 'no_show', label: `${c.no_show_count} no-shows`, tone: 'red' });
  return badges;
}

export async function getCustomer(ctx: Ctx, businessId: string, id: string) {
  requirePerm(ctx, businessId, 'customers.read');
  const c = await one(ctx, 'SELECT * FROM customers WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!c) throw notFound('Customer');
  const bal = await customerBalances(ctx, id);
  const mask = await shouldMask(ctx, businessId);
  const family = await q(ctx, 'SELECT id, name, phone FROM customers WHERE business_id = $1 AND family_id = $2 AND id <> $3 AND merged_into IS NULL', [businessId, c.family_id, id]);
  const history = await q(ctx, `SELECT o.id, o.number, o.created_at, o.total_paise, o.status, o.due_paise,
      (SELECT string_agg(l.name || coalesce(' · ' || s.name, ''), ', ' ORDER BY l.sort) FROM order_lines l LEFT JOIN staff s ON s.id = l.staff_id WHERE l.order_id = o.id AND l.kind <> 'addon') AS summary
    FROM orders o WHERE o.customer_id = $1 ORDER BY o.created_at DESC LIMIT 10`, [id]);
  const upcoming = await q(ctx, `SELECT id, status, start_at, requested_slot FROM bookings WHERE customer_id = $1 AND status IN ('requested','confirmed','arrived') ORDER BY start_at NULLS LAST`, [id]);
  const complaints = await q(ctx, `SELECT id, status, description, opened_at FROM complaints WHERE customer_id = $1 ORDER BY opened_at DESC LIMIT 5`, [id]);
  const lastStaff = await one(ctx, `SELECT l.staff_id FROM order_lines l JOIN orders o ON o.id = l.order_id WHERE o.customer_id = $1 AND o.status = 'completed' AND l.staff_id IS NOT NULL ORDER BY o.created_at DESC LIMIT 1`, [id]);
  return {
    ...c, phone: mask ? maskPhone(c.phone) : c.phone,
    family: family.map((f) => ({ ...f, phone: mask ? maskPhone(f.phone) : f.phone })),
    balances: bal, badges: await badgesFor(ctx, businessId, c, bal), history, upcoming, complaints,
    last_staff_id: c.preferred_staff_id ?? lastStaff?.staff_id ?? null,
  };
}

export async function listCustomers(ctx: Ctx, businessId: string, f: { limit?: number; offset?: number; sort?: 'recent' | 'spend' | 'name' } = {}) {
  requirePerm(ctx, businessId, 'customers.read');
  const order = f.sort === 'spend' ? 'total_spent_paise DESC' : f.sort === 'name' ? 'name' : 'last_visit_at DESC NULLS LAST';
  const rows = await q(ctx, `SELECT id, name, phone, last_visit_at, visits_count, total_spent_paise, source, whatsapp_consent FROM customers WHERE business_id = $1 AND merged_into IS NULL ORDER BY ${order} LIMIT $2 OFFSET $3`,
    [businessId, Math.min(f.limit ?? 50, 500), f.offset ?? 0]);
  const mask = await shouldMask(ctx, businessId);
  return rows.map((r) => ({ ...r, phone: mask ? maskPhone(r.phone) : r.phone }));
}

/** Recompute visit stats from bills (robust to edits and cancellations). */
export async function refreshCustomerStats(ctx: Ctx, customerId: string) {
  await q(ctx, `UPDATE customers c SET
      visits_count = s.visits, total_spent_paise = s.spent, first_visit_at = s.first_at, last_visit_at = s.last_at
    FROM (SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.kind IN ('service','product')))::int AS visits,
                 coalesce(sum(o.total_paise),0)::bigint AS spent, min(o.created_at) AS first_at,
                 max(o.created_at) FILTER (WHERE EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id AND l.kind IN ('service','product'))) AS last_at
          FROM orders o WHERE o.customer_id = $1 AND o.status = 'completed') s
    WHERE c.id = $1`, [customerId]);
}

export async function linkFamily(ctx: Ctx, businessId: string, customerId: string, otherId: string) {
  requirePerm(ctx, businessId, 'customers.write');
  const a = await one(ctx, 'SELECT family_id FROM customers WHERE id = $1 AND business_id = $2', [customerId, businessId]);
  const b = await one(ctx, 'SELECT family_id FROM customers WHERE id = $1 AND business_id = $2', [otherId, businessId]);
  if (!a || !b) throw notFound('Customer');
  await q(ctx, 'UPDATE customers SET family_id = $2 WHERE business_id = $3 AND family_id = $1', [b.family_id, a.family_id, businessId]);
  await audit(ctx, { business_id: businessId, action: 'customer.family_link', entity: 'customer', entity_id: customerId, after: { linked: otherId } });
  return { family_id: a.family_id };
}

export async function unlinkFamily(ctx: Ctx, businessId: string, customerId: string) {
  requirePerm(ctx, businessId, 'customers.write');
  const r = await one(ctx, 'UPDATE customers SET family_id = gen_random_uuid() WHERE id = $1 AND business_id = $2 RETURNING family_id', [customerId, businessId]);
  if (!r) throw notFound('Customer');
  return r;
}

/** Merge a duplicate into the primary record. All history moves; the duplicate is kept as merged. */
export async function mergeCustomers(ctx: Ctx, businessId: string, primaryId: string, duplicateId: string) {
  requirePerm(ctx, businessId, 'customers.merge');
  if (primaryId === duplicateId) throw badRequest('Choose two different customers');
  const p = await one(ctx, 'SELECT * FROM customers WHERE id = $1 AND business_id = $2', [primaryId, businessId]);
  const d = await one(ctx, 'SELECT * FROM customers WHERE id = $1 AND business_id = $2', [duplicateId, businessId]);
  if (!p || !d) throw notFound('Customer');
  for (const t of ['orders', 'bookings', 'booking_lines', 'ledger_entries', 'customer_entitlements', 'payments', 'leads', 'feedback', 'complaints', 'message_requests', 'consent_events']) {
    await q(ctx, `UPDATE ${t} SET customer_id = $1 WHERE customer_id = $2`, [primaryId, duplicateId]);
  }
  await q(ctx, `UPDATE customers SET merged_into = $1, phone = NULL WHERE id = $2`, [primaryId, duplicateId]);
  await q(ctx, `UPDATE customers SET phone = coalesce(phone, $2), person_id = coalesce(person_id, $3), birthday = coalesce(birthday, $4), anniversary = coalesce(anniversary, $5),
    notes = CASE WHEN $6::text IS NULL THEN notes WHEN notes IS NULL THEN $6 ELSE notes || E'\n' || $6 END, no_show_count = no_show_count + $7 WHERE id = $1`,
    [primaryId, d.phone, d.person_id, d.birthday, d.anniversary, d.notes, d.no_show_count]);
  await refreshCustomerStats(ctx, primaryId);
  await audit(ctx, { business_id: businessId, action: 'customer.merge', entity: 'customer', entity_id: primaryId, after: { merged: duplicateId } });
  await emit(ctx, businessId, 'customer.merged', primaryId, { duplicate_id: duplicateId });
  return getCustomer(ctx, businessId, primaryId);
}

/** Possible duplicates: same phone, or same name with different numbers. */
export async function findDuplicates(ctx: Ctx, businessId: string) {
  requirePerm(ctx, businessId, 'customers.read');
  return q(ctx, `SELECT lower(name) AS name_key, array_agg(id) AS ids, array_agg(name) AS names, count(*)::int AS n FROM customers
    WHERE business_id = $1 AND merged_into IS NULL GROUP BY lower(name), phone HAVING count(*) > 1 LIMIT 100`, [businessId]);
}

/** "Send link" from the counter: review, card, booking, price list. */
export async function sendLink(ctx: Ctx, businessId: string, customerId: string, kind: 'review' | 'card' | 'booking' | 'prices' | 'instagram') {
  requirePerm(ctx, businessId, 'customers.read');
  const links = await customerLinks(ctx, businessId, customerId);
  const map: Record<string, [string, string | undefined]> = {
    review: ['Rate us on Google', links.review_url], card: ['Your card', links.card_url], booking: ['Book your visit', links.book_url],
    prices: ['Our services and prices', `${links.site_url}#services`], instagram: ['Follow us on Instagram', links.instagram_url],
  };
  const [label, url] = map[kind] ?? [];
  if (!url) throw badRequest(`No ${kind} link is set up for this business`);
  const r = await enqueueMessage(ctx, { business_id: businessId, customer_id: customerId, type: kind === 'card' ? 'card_link' : 'send_link', data: { label }, links: { url, card_url: links.card_url } });
  if (!r.queued) throw badRequest(r.reason === 'opted_out' ? 'This customer has opted out of WhatsApp messages' : `Could not send: ${r.reason}`);
  return r.message;
}

// ───────── Import ─────────
export interface ImportResult { created: number; updated: number; skipped: number; errors: { row: number; error: string }[] }

/**
 * Import customers from CSV (columns: name, phone, birthday, anniversary, gender, notes, prepaid_balance, points)
 * or vCard. Rows with an existing phone+name are updated (merge), never duplicated.
 */
export async function importCustomers(ctx: Ctx, businessId: string, input: { format: 'csv' | 'vcf' | 'xlsx'; content: string; consent?: 'opted_in' | 'unknown' }): Promise<ImportResult> {
  requirePerm(ctx, businessId, 'data.import');
  let rows: Record<string, string>[];
  if (input.format === 'vcf') rows = parseVcf(input.content).map((c) => ({ name: c.name, phone: c.phone }));
  else if (input.format === 'xlsx') {
    try { rows = await parseXlsx(Buffer.from(input.content.replace(/^data:[^,]+,/, ''), 'base64')); } catch (e) { throw badRequest((e as Error).message); }
  } else rows = parseCsv(input.content);
  const res: ImportResult = { created: 0, updated: 0, skipped: 0, errors: [] };
  const seen = new Set<string>();
  let i = 0;
  for (const r of rows) {
    i++;
    const name = (r.name ?? r.customer_name ?? r.full_name ?? '').trim();
    const rawPhone = r.phone ?? r.mobile ?? r.mobile_number ?? r.phone_number ?? '';
    const phone = normalizePhone(rawPhone);
    if (!name) { res.errors.push({ row: i, error: 'Missing name' }); continue; }
    if (rawPhone && !phone) { res.errors.push({ row: i, error: `Invalid phone ${rawPhone}` }); continue; }
    const key = `${phone}|${name.toLowerCase()}`;
    if (seen.has(key)) { res.skipped++; continue; }
    seen.add(key);
    const toDate = (v?: string) => {
      if (!v) return null;
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
      const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v);
      return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
    };
    await q(ctx, 'SAVEPOINT import_row');
    try {
      const existing = phone ? await one(ctx, 'SELECT id FROM customers WHERE business_id = $1 AND phone = $2 AND lower(name) = lower($3) AND merged_into IS NULL', [businessId, phone, name]) : null;
      let id: string;
      let wasNew = false;
      if (existing) {
        await updateCustomer(ctx, businessId, existing.id, { birthday: toDate(r.birthday) ?? undefined, anniversary: toDate(r.anniversary) ?? undefined, gender: r.gender || undefined, notes: r.notes || undefined });
        id = existing.id;
      } else {
        const c = await createCustomer(ctx, businessId, { name, phone, birthday: toDate(r.birthday), anniversary: toDate(r.anniversary), gender: r.gender || null, notes: r.notes || null, source: 'import', consent: phone ? input.consent ?? 'unknown' : 'unknown', force: true });
        id = c.id;
        wasNew = true;
      }
      const prepaid = r.prepaid_balance ? Math.round(Number(r.prepaid_balance) * 100) : 0;
      const points = r.points ? Math.round(Number(r.points)) : 0;
      if (prepaid > 0 || points > 0) await importBalance(ctx, businessId, id, { prepaid_paise: prepaid, points, note: 'Imported from old system' });
      await q(ctx, 'RELEASE SAVEPOINT import_row');
      if (wasNew) res.created++; else res.updated++;
    } catch (e) {
      await q(ctx, 'ROLLBACK TO SAVEPOINT import_row');
      res.errors.push({ row: i, error: (e as Error).message });
    }
  }
  await audit(ctx, { business_id: businessId, action: 'customer.import', entity: 'customer', entity_id: null, after: { created: res.created, updated: res.updated, skipped: res.skipped, errors: res.errors.length } });
  return res;
}
