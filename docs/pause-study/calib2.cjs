const {load}=require('./load.cjs'); const {sigma15}=require('./modes.cjs');
const res={};
for(const [k,[s,e]] of Object.entries({last12:['2025-12-06','2026-12-06T13:25Z'],last90:['2026-09-07','2026-12-06T13:25Z']})){
  const sg={}; for(const sym of ['SOL','BTC','ETH']) sg[sym]=Float64Array.from(sigma15(load(sym,s,e)).slice(15)).sort();
  const share=(a,thr)=>{ let lo=0,hi=a.length; while(lo<hi){const m=(lo+hi)>>1; if(a[m]>thr) hi=m; else lo=m+1;} return (a.length-lo)/a.length; };
  const tgt2=share(sg.SOL,2*0.85);
  res[k]={SOL_share_over_2x:+(100*tgt2).toFixed(2)};
  for(const sym of ['BTC','ETH']){ let best=null; for(let b=0.40;b<=1.20;b+=0.005){ const d=Math.abs(share(sg[sym],2*b)-tgt2); if(!best||d<best.d) best={b:+b.toFixed(3),d}; } res[k][sym+'_base_matching_SOL_2x']=best.b;
    res[k][sym+'_share_over_2x_at_current']=+(100*share(sg[sym],2*{BTC:.55,ETH:.65}[sym])).toFixed(2);
    for(const b of [0.65,0.70,0.75,0.80,0.85]) res[k][sym+'_share_over_2x_at_'+b]=+(100*share(sg[sym],2*b)).toFixed(2); }
}
console.log(JSON.stringify(res)); require('fs').writeFileSync(__dirname+'/results-calib2.json',JSON.stringify(res,null,1));
