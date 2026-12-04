import { beforeAll, describe, expect, it } from 'vitest';
import { createCustomer, createOrder, generateMonthlyReport, one, q, setFlag, setupDemoSalon, withTx, wa, type Actor } from '../src/index.ts';
import { actorOf, makeWorld, resetDb, sys } from './helpers.ts';

const { fakeWa } = wa;
const T0 = new Date('2026-12-04T06:00:00Z');
let clock = T0.getTime();
const tick = (min = 1) => new Date((clock += min * 60_000));
let w: Awaited<ReturnType<typeof makeWorld>>;
let d: any;
let owner: Actor, admin: Actor;
const A = () => w.a.id;
async function chat(phone: string, text: string) {
  const now = tick();
  const before = fakeWa.sentTo(phone).length;
  await sys((ctx) => wa.simulateInbound(ctx, A(), { phone, text }), now);
  await wa.runEngine({ now, periodic: false });
  return fakeWa.sentTo(phone).slice(before).map((s) => (s.msg as any).body ?? `[${s.msg.kind}]`);
}

describe('catalogue, metrics, report, Control Centre, owner assistant', () => {
  beforeAll(async () => {
    await resetDb(); w = await makeWorld(); d = await sys((ctx) => setupDemoSalon(ctx, A())); await sys((ctx) => wa.setupFakeWhatsApp(ctx));
    owner = await actorOf(w.ownerA.user_id); admin = await actorOf(w.admin.id); wa.setLLM(new wa.FakeLLM());
  });

  it('product feed from the live menu; sync only when the feed changes; orders become leads', async () => {
    const feed = await sys((ctx) => wa.productFeed(ctx, A()));
    expect(feed.csv.split('\n')[0]).toBe('id,title,description,availability,condition,price,link,image_link,brand,product_type');
    expect(feed.csv).toContain('Hair colour');
    expect(feed.csv).toMatch(/Hair colour,.*starting price.*,in stock,new,1500\.00 INR/);
    expect(feed.csv).toContain('Gold membership');
    await withTx(owner, (ctx) => wa.setCatalog(ctx, A(), 'CAT1'));
    expect(await sys((ctx) => wa.syncCatalog(ctx, A()))).toMatchObject({ synced: true });
    expect(await sys((ctx) => wa.syncCatalog(ctx, A()))).toMatchObject({ skipped: 'in sync' });
    await sys((ctx) => q(ctx, `UPDATE catalogue_items SET price_paise = 32000 WHERE id = $1`, [d.haircut.id]));
    expect(await sys((ctx) => wa.syncCatalog(ctx, A()))).toMatchObject({ synced: true });
    expect(fakeWa.syncs).toEqual(['CAT1', 'CAT1']);
    fakeWa.orders.push({ order_id: 'ORD1', phone: '+919800000901', items: [{ retailer_id: d.facial.id, quantity: 1, price_paise: 150000 }], at: new Date().toISOString() });
    expect(await sys((ctx) => wa.pollCatalogOrders(ctx, A()), tick())).toEqual({ orders: 1 });
    const lead = await sys((ctx) => one(ctx, `SELECT * FROM leads WHERE phone = '+919800000901'`));
    expect(lead.notes).toContain('ORD1');
  });

  it('owner assistant answers from dashboards and turns "send …" into an approval', async () => {
    const c = await sys((ctx) => createCustomer(ctx, A(), { name: 'Payer', phone: '9800000902', force: true } as any));
    await sys((ctx) => createOrder(ctx, A(), { customer_id: c.id, lines: [{ item_id: d.facial.id }], payments: [{ mode: 'cash', amount_paise: 150000 }] }), new Date(clock));
    let r = await chat('+919800000009', 'Aaj kitni sale hui?');
    expect(r[0]).toMatch(/Today so far: ₹1,500 from 1 bills/);
    r = await chat('+919800000009', 'top 5 customers');
    expect(r[0]).toMatch(/1\. Payer: ₹1,500/);
    r = await chat('+919800000009', 'send 20% off on bills above 1500 to inactive customers');
    expect(r[0]).toMatch(/nothing is sent until you approve/);
    const camp = await sys((ctx) => one(ctx, `SELECT status FROM campaigns WHERE name LIKE 'Owner:%'`));
    expect(camp.status).toBe('awaiting_approval');
    const conv = await sys((ctx) => one(ctx, `SELECT private FROM wa.conversations WHERE phone = '+919800000009' AND business_id = $1`, [A()]));
    expect(conv.private).toBe(true);
  });

  it('metrics, monthly report section and the Control Centre', async () => {
    await chat('+919800000903', 'book beard trim tomorrow at 11 am please');
    const m = await withTx(owner, (ctx) => wa.waDashboard(ctx, A(), 30), { now: new Date(clock) });
    expect(m.messages.total_sent).toBeGreaterThan(0);
    expect(m.bot.conversations).toBeGreaterThan(0);
    expect(m.median_first_response_s).not.toBeNull();
    const rep = await sys((ctx) => generateMonthlyReport(ctx, A(), '2026-12'), new Date(clock));
    expect(rep.data.whatsapp.messages.total_sent).toBeGreaterThan(0);
    expect(rep.data.highlights.join(' ')).toMatch(/first reply/);
    const cc = await withTx(admin, (ctx) => wa.agencyWhatsApp(ctx, w.agency.id), { now: new Date(clock) });
    const row = cc.rows.find((r: any) => r.business_id === A())!;
    expect(row).toMatchObject({ mode: 'B', provider: 'fake' });
    expect(cc.rows.find((r: any) => r.business_id === w.b.id)).toMatchObject({ mode: 'A' });
    await sys((ctx) => setFlag(ctx, { type: 'business', key: A() }, 'whatsapp.ai', false));
  });
});
