import { serve } from '@hono/node-server';
import * as core from '@vs/core';
import { createApp } from './app.ts';

const port = Number(process.env.PORT ?? 3000);

/**
 * Background jobs: automations every 5 minutes, webhook delivery every 30 seconds, cleanup hourly.
 * Every instance may run the timers; a Postgres advisory lock makes sure only one instance runs each job at a time.
 * Disable with JOBS=off (e.g. on instances that should only serve requests).
 */
function startJobs() {
  if (process.env.JOBS === 'off') return;
  const automations = () => core.runJob('automations', async () => {
    const r = await core.runAutomations();
    const errs = Object.entries(r).filter(([, v]: any) => v.error);
    for (const [bid, v] of errs) await core.reportError(new Error((v as any).error), { where: 'automations', business_id: bid });
    return r;
  });
  const webhooks = () => core.runJob('webhooks', () => core.deliverWebhooks());
  const cleanup = () => core.runJob('cleanup', () => core.cleanupRateLimits());
  setInterval(automations, Number(process.env.AUTOMATION_INTERVAL_MS ?? 5 * 60000));
  setInterval(webhooks, 30000);
  setInterval(cleanup, 60 * 60000);
  setTimeout(automations, 5000);
  // WhatsApp engine: inbound events, outbox pull, send queue and its periodic jobs (every few seconds)
  core.wa.startEngineLoop();
}

async function main() {
  const problems = core.productionConfigProblems();
  if (problems.length) {
    console.error('Refusing to start in production with unsafe settings:\n - ' + problems.join('\n - '));
    process.exit(1);
  }
  await core.migrate();
  await core.withTx(core.SYSTEM, (ctx) => core.bootstrapPlatform(ctx));
  const app = createApp();
  const server = serve({ fetch: app.fetch, port }, () => console.log(`VectorScale OS on http://localhost:${port}  (staff app: /app, API: /api/v1, docs: /api/v1/openapi.json)`));
  startJobs();
  // graceful shutdown (docker stop / deploys)
  const stop = (sig: string) => {
    console.log(`${sig}: shutting down`);
    server.close(() => core.closePools().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}
process.on('unhandledRejection', (e) => { void core.reportError(e, { where: 'unhandledRejection' }); });
process.on('uncaughtException', (e) => { void core.reportError(e, { where: 'uncaughtException' }).finally(() => process.exit(1)); });
main().catch((e) => { console.error(e); process.exit(1); });
