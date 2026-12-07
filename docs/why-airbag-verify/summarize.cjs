const r=require('./lp-grid-rerun.json');
const honest=['low','med','high','skew'];
const f=x=>(100*x).toFixed(1);
for(const s of ['current','P3e']){ const x=r.filter(y=>y.rs===s);
 const runs=x.length*4, br=x.reduce((a,y)=>a+y.invariantBreaches,0), ls=x.reduce((a,y)=>a+y.lossBeyondSeed,0);
 const worst=x.reduce((a,y)=>y.pctMin<a.pctMin?y:a); const wh=x.filter(y=>honest.includes(y.f)).reduce((a,y)=>y.pctMin<a.pctMin?y:a);
 const wpl=Math.max(...x.map(y=>y.worstPoolLoss));
 console.log(s,'runs',runs,'breaches',br,'lossBeyondSeed',ls,'worstAny',f(worst.pctMin),worst.p,worst.sym,worst.tier,worst.f,'worstHonest',f(wh.pctMin),wh.p,wh.sym,wh.tier,wh.f,'worstPoolLoss/seed',wpl.toFixed(2));
 for(const p of ['last12','last30','dec1to6','ftx','aug24']){ const z=x.filter(y=>y.p===p); const mm=z.filter(y=>y.f==='med');
  const med=a=>{a=[...a].sort((a,b)=>a-b);return a[Math.floor(a.length/2)]};
  console.log('  ',p,'worstHonest',f(Math.min(...z.filter(y=>honest.includes(y.f)).map(y=>y.pctMin))),'worstAdv',f(Math.min(...z.filter(y=>!honest.includes(y.f)).map(y=>y.pctMin))),'medFlowMedian',f(med(mm.map(y=>y.pctMed))),'fill',f(med(mm.map(y=>y.fillMed))),'premMed',Math.round(med(mm.map(y=>y.premMed))));
 }}
