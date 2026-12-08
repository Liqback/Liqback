import { initialBook, epochClose, DEFAULT_PARAMS } from "../../src/lib/yield/waterfall";
let st = initialBook({ safeUsdc: 2000, boostUsdc: 1000, owner: "house" });
const out:any[] = [];
const days = [
 { name: "Day 1: quiet, no touch", pools: [{ pool: "A", inc: 60, pnl: 60, proj: 0, sigs: [] }] },
 { name: "Day 2: one $500 cover touched", pools: [{ pool: "B", inc: 30, pnl: 30 - 500, proj: 0, sigs: [] }] },
];
let ts = 1796601600;
for (const d of days) { const r = epochClose(st, d.pools, [], DEFAULT_PARAMS, ts); st = r.state; ts += 86400;
  out.push({ name: d.name, totals: r.record.totals ?? (r.record as any).waterfall, safe: st.safe.nav, boost: st.boost.nav, reserve: st.reserve, safeDebt: st.safeDebt }); }
console.log(JSON.stringify(out, null, 1));
