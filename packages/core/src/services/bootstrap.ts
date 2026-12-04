import { q, one, type Ctx } from '../context.ts';
import { FESTIVALS, MESSAGE_TEMPLATES, VERTICALS } from '../verticals/index.ts';
import { syncFlagDefinitions } from './flags.ts';

/** Idempotent platform bootstrap: flag definitions, site templates, message templates, festivals. */
export async function bootstrapPlatform(ctx: Ctx) {
  await syncFlagDefinitions(ctx);
  for (const v of Object.values(VERTICALS)) {
    for (const t of v.siteTemplates) {
      const existing = await one(ctx, 'SELECT id FROM site_templates WHERE key = $1', [t.key]);
      if (!existing) {
        const row = await one(ctx, 'INSERT INTO site_templates (vertical, key, name, config) VALUES ($1,$2,$3,$4) RETURNING id', [t.vertical, t.key, t.name, JSON.stringify(t.config)]);
        await q(ctx, 'INSERT INTO site_template_versions (template_id, version, config, actor) VALUES ($1,1,$2,$3)', [row.id, JSON.stringify(t.config), 'system']);
      }
    }
  }
  for (const t of MESSAGE_TEMPLATES) {
    await q(ctx, `INSERT INTO message_templates (vertical, business_id, key, category, body) VALUES ('*', NULL, $1, $2, $3)
      ON CONFLICT (vertical, coalesce(business_id::text, ''), key) DO NOTHING`, [t.key, t.category, t.body]);
  }
  for (const f of FESTIVALS) {
    const exists = await one(ctx, 'SELECT 1 FROM festivals WHERE date = $1 AND name = $2', [f.date, f.name]);
    if (!exists) await q(ctx, 'INSERT INTO festivals (date, name, verticals) VALUES ($1,$2,$3)', [f.date, f.name, f.verticals]);
  }
}
