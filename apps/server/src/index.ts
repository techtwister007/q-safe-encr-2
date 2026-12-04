import { serve } from '@hono/node-server';
import * as core from '@vs/core';
import { createApp } from './app.ts';

const port = Number(process.env.PORT ?? 3000);
const app = createApp();

/** Background jobs: automations every 5 minutes, webhook delivery every 30 seconds. Disable with JOBS=off (e.g. when a separate worker runs them). */
function startJobs() {
  if (process.env.JOBS === 'off') return;
  let busyA = false, busyW = false;
  const automations = async () => {
    if (busyA) return; busyA = true;
    try { const r = await core.runAutomations(); const errs = Object.entries(r).filter(([, v]: any) => v.error); if (errs.length) console.error('automation errors', errs); }
    catch (e) { console.error('automations failed', e); } finally { busyA = false; }
  };
  const webhooks = async () => {
    if (busyW) return; busyW = true;
    try { await core.deliverWebhooks(); } catch (e) { console.error('webhooks failed', e); } finally { busyW = false; }
  };
  setInterval(automations, Number(process.env.AUTOMATION_INTERVAL_MS ?? 5 * 60000));
  setInterval(webhooks, 30000);
  setTimeout(automations, 5000);
}

async function main() {
  await core.migrate();
  await core.withTx(core.SYSTEM, (ctx) => core.bootstrapPlatform(ctx));
  serve({ fetch: app.fetch, port }, () => console.log(`VectorScale OS on http://localhost:${port}  (staff app: /app, API: /api/v1, docs: /api/v1/openapi.json)`));
  startJobs();
}
main().catch((e) => { console.error(e); process.exit(1); });
