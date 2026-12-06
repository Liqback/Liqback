const r=require(process.env.IN||'./results-lp.json'); const sets=(process.env.SETS||'current,calOnly,P1,P2').split(','); const honest=['low','med','high','skew','competitive'];
const f=x=>(100*x).toFixed(1);
let out='## LP solvency by rule set (REC engine, tiers B+C, 4 seeds each)\n\n| Period | Asset | Rules | Underfunded (breaches / loss>seed) | Worst LP result, any flow | Worst, honest flows | Median, honest med flow | Median, arb flow | Fill rate (med flow) | Hard-paused % |\n|---|---|---|---|---|---|---|---|---|---|\n';
const per=['last12','last30','dec1to6','ftx','aug24']; const summary={};
for(const p of per) for(const sym of ['SOL','BTC','ETH']) for(const s of sets){ const x=r.filter(y=>y.p===p&&y.sym===sym&&y.rs===s); if(!x.length) continue;
  const br=x.reduce((a,y)=>a+y.invariantBreaches,0), ls=x.reduce((a,y)=>a+y.lossBeyondSeed,0);
  const worst=Math.min(...x.map(y=>y.pctMin)), wh=Math.min(...x.filter(y=>honest.includes(y.f)).map(y=>y.pctMin));
  const mm=x.filter(y=>y.f==='med'), ma=x.filter(y=>y.f==='arb'); const avg=a=>a.reduce((s,y)=>s+y,0)/a.length;
  const row={br,ls,worst,wh,medMed:avg(mm.map(y=>y.pctMed)),arbMed:avg(ma.map(y=>y.pctMed)),fill:avg(mm.map(y=>y.fillMed)),crisis:x[0].crisisPct,prem:avg(mm.map(y=>y.premMed))};
  summary[[p,sym,s].join('.')]=row;
  out+=`| ${p} | ${sym} | ${s} | ${br} / ${ls} | ${f(worst)}% | ${f(wh)}% | ${f(row.medMed)}% | ${f(row.arbMed)}% | ${f(row.fill)}% | ${f(row.crisis)}% |\n`; }
const tot=s=>{const x=r.filter(y=>y.rs===s); return {runs:x.length*4, breaches:x.reduce((a,y)=>a+y.invariantBreaches,0), lossBeyondSeed:x.reduce((a,y)=>a+y.lossBeyondSeed,0), worst:Math.min(...x.map(y=>y.pctMin)), worstHonest:Math.min(...x.filter(y=>honest.includes(y.f)).map(y=>y.pctMin))};};
out+='\n### Totals\n\n| Rules | Runs | Breaches | Loss beyond seed | Worst any flow | Worst honest |\n|---|---|---|---|---|---|\n';
for(const s of sets){const t=tot(s); out+=`| ${s} | ${t.runs} | ${t.breaches} | ${t.lossBeyondSeed} | ${f(t.worst)}% | ${f(t.worstHonest)}% |\n`; summary['TOTAL.'+s]=t;}
// worst cell detail
for(const s of sets){ const w=r.filter(y=>y.rs===s).sort((a,b)=>a.pctMin-b.pctMin)[0]; out+=`\nWorst ${s}: ${w.p} ${w.sym} tier ${w.tier} flow ${w.f}: ${f(w.pctMin)}%`; }
require('fs').writeFileSync(__dirname+'/results-lp.md',out); require('fs').writeFileSync(__dirname+'/results-lp-summary.json',JSON.stringify(summary,null,1)); console.log(out);
