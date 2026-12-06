const {load}=require('./load.cjs'); const {sigma15}=require('./modes.cjs');
const P={last12:['2025-12-06','2026-12-06T13:25Z'], last90:['2026-09-07','2026-12-06T13:25Z']};
const out={};
for(const sym of ['SOL','BTC','ETH']) for(const [k,[s,e]] of Object.entries(P)){ const c=load(sym,s,e); const sg=[...sigma15(c)].slice(15).sort((a,b)=>a-b); const q=p=>+sg[Math.floor(p*sg.length)].toFixed(3);
  out[sym+'.'+k]={n:c.length,p50:q(.5),p90:q(.9),p95:q(.95),p99:q(.99),p999:q(.999)}; }
console.log(JSON.stringify(out,null,1));
require('fs').writeFileSync(__dirname+'/results-calib.json',JSON.stringify(out,null,1));
