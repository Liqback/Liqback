const {load}=require('./load.cjs'); const {stats,modes}=require('./modes.cjs'); const {PERIODS,RULESETS}=require('./rules.cjs');
const out={}; const rows=[];
for(const [p,[s,e]] of Object.entries(PERIODS)){ const C={}; for(const sym of ['SOL','BTC','ETH']) C[sym]=load(sym,s,e);
  for(const [rk,rf] of Object.entries(RULESETS).filter(([k])=>(process.env.SETS||'current,calOnly,P1,P3e').split(',').includes(k))){ const M={};
    for(const sym of ['SOL','BTC','ETH']){ const st=stats(C[sym],rf(sym)); out[[p,rk,sym].join('.')]=st; M[sym]=new Map(); const mm=modes(C[sym],rf(sym)).m; C[sym].forEach((b,i)=>M[sym].set(b.t,mm[i]));
      rows.push([p,rk,sym,st.hardPct,st.surgePct,st.elevPct,st.standClosedPct,st.episodes,st.perWeek,st.medMin,st.p90Min,st.maxMin].join('\t')); }
    let any=0,all=0,n=0; for(const [t,v] of M.SOL){ const b=M.BTC.get(t), c=M.ETH.get(t); if(b==null||c==null) continue; n++; const h=[v,b,c].map(x=>x===3); if(h.some(Boolean)) any++; if(h.every(Boolean)) all++; }
    out[[p,rk,'ANY'].join('.')]={anyHardPct:+(100*any/n).toFixed(2),allHardPct:+(100*all/n).toFixed(2)};
    rows.push([p,rk,'any/all',(100*any/n).toFixed(2),(100*all/n).toFixed(2)].join('\t'));
  }}
console.log('period\trules\tasset\thard%\tsurge%\telev%\tstandClosed%\teps\tperWk\tmed\tp90\tmax\n'+rows.join('\n'));
require('fs').writeFileSync(__dirname+'/results-modes.json',JSON.stringify(out,null,1)); require('fs').writeFileSync(__dirname+'/results-modes.tsv',rows.join('\n'));
