import * as core from '../packages/core/src/index.ts';
const [bid, oid, cid] = process.argv.slice(2);
const base = `${(core as any).publicBase()}/glamour-studio`;
const t = (core as any).signToken;
console.log(JSON.stringify({ bill_url: `${base}/bill/${t({ b: bid, o: oid }, 400)}`, feedback_url: `${base}/f/${t({ b: bid, o: oid, c: cid }, 60)}`, card_url: `${base}/c/${t({ b: bid, c: cid }, 400)}` }));
