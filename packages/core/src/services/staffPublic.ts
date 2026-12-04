import { q, type Ctx } from '../context.ts';

/** Ratings are shown only once there are enough of them to mean something. */
export const MIN_RATINGS_TO_SHOW = 3;

const LEVELS: Record<string, string> = { junior: 'Junior stylist', senior: 'Senior stylist', director: 'Creative director', 'creative director': 'Creative director' };
export const levelLabel = (level: string | null | undefined, role?: string | null) => role || (level ? LEVELS[level.toLowerCase()] ?? level.charAt(0).toUpperCase() + level.slice(1) : 'Stylist');

/**
 * Active staff with what the customer app shows: photo, level, specialities and rating (average and count of the
 * customer feedback on bills where the person served; hidden below 3 ratings). With `item_id`, only staff who do that service.
 */
export async function publicStaff(ctx: Ctx, businessId: string, opts: { item_id?: string | null; item_ids?: string[] } = {}) {
  const rows = await q(ctx, `SELECT s.id, s.name, s.role_label, s.level, s.photo_url, s.bio, s.specialities, s.service_ids,
      r.avg::float AS rating_avg, coalesce(r.n, 0)::int AS rating_count
    FROM staff s LEFT JOIN LATERAL (
      SELECT avg(f.rating) AS avg, count(*) AS n FROM feedback f
      WHERE f.business_id = s.business_id AND f.order_id IN (SELECT l.order_id FROM order_lines l WHERE l.staff_id = s.id)
    ) r ON true
    WHERE s.business_id = $1 AND s.active ORDER BY s.sort, s.name`, [businessId]);
  return rows
    .filter((s) => !s.service_ids || (opts.item_ids?.length ? opts.item_ids : opts.item_id ? [opts.item_id] : []).every((id) => (s.service_ids as string[]).includes(id)))
    .map((s) => ({
      id: s.id as string, name: s.name as string, title: levelLabel(s.level, s.role_label), level: s.level as string | null, photo_url: s.photo_url as string | null, bio: s.bio as string | null,
      specialities: (s.specialities ?? []) as string[], service_ids: s.service_ids as string[] | null,
      rating: s.rating_count >= MIN_RATINGS_TO_SHOW ? { average: Math.round(s.rating_avg * 10) / 10, count: s.rating_count as number } : null,
    }));
}
