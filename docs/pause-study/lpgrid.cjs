// LP solvency: REGIME_BACKTEST engine (REC rule set) with each pause rule set's per-minute modes, per asset.
const { Worker, isMainThread, parentPort } = require('worker_threads'); const os=require('os'), fs=require('fs');
const SURGE={priceMult:1.5,distMult:2,minDist:0.03,haltZone:0.02,sizeMult:0.5,noProducts:[5,1440]};
if(isMainThread){
  const {PERIODS}=require('./rules.cjs'); const per=(process.env.PERIODS||'last12,last30,dec1to6,ftx,aug24').split(',');
  const flows=['low','med','high','skew','informed','arb','competitive']; const sets=(process.env.SETS||'current,calOnly,P1,P2').split(',');
  const jobs=[]; for(const p of per) for(const sym of ['SOL','BTC','ETH']) for(const rs of sets) for(const tier of ['B','C']) for(const f of flows) jobs.push({p,range:PERIODS[p],sym,rs,tier,f});
  jobs.sort((a,b)=>(b.p==='last12')-(a.p==='last12'));
  let next=0,done=0; const res=[]; const W=os.cpus().length;
  for(let w=0;w<W;w++){ const wk=new Worker(__filename); const feed=()=>{ if(next<jobs.length) wk.postMessage(jobs[next++]); else wk.terminate(); };
    wk.on('message',m=>{res.push(m); done++; if(done%50===0) console.error(done+'/'+jobs.length); if(done===jobs.length){ fs.writeFileSync(__dirname+'/'+(process.env.OUT||'results-lp.json'),JSON.stringify(res)); console.error('wrote'); } feed(); }); feed(); }
} else {
  const {load}=require('./load.cjs'); const {modes}=require('./modes.cjs'); const {RULESETS}=require('./rules.cjs');
  const {run}=require('./sim_pause.cjs'); const {FLOWS,REC}=require('../regime-backtest/variants.cjs'); const cache={};
  parentPort.on('message',j=>{ const ck=j.p+j.sym; const c=cache[ck] ||= load(j.sym,j.range[0],j.range[1]);
    const mk=ck+j.rs; const R=RULESETS[j.rs](j.sym); const M=cache[mk] ||= modes(c,R).m;
    const rules={...REC, sigmaDefault:R.base, modes:M, surge:R.surgeFx||SURGE, elevHalt:R.elevHalt||null}; const runs=[]; for(let s=1;s<=4;s++) runs.push(run(c,j.tier,rules,FLOWS[j.f],s));
    const med=k=>{const a=runs.map(x=>x[k]).sort((a,b)=>a-b); return a[Math.floor(a.length/2)];}; const min=k=>Math.min(...runs.map(x=>x[k])); const max=k=>Math.max(...runs.map(x=>x[k]));
    parentPort.postMessage({...j, range:undefined, days:runs[0].days, pctMed:med('lpPnlPct'), pctMin:min('lpPnlPct'), aprMed:med('apr'), ddMax:max('maxDD'), worstDayMin:min('worstDayPct'),
      premMed:med('premiums'), fillMed:med('fillRate'), soldMed:med('sold'), crisisPct:runs[0].crisisPct, invariantBreaches:runs.reduce((a,x)=>a+x.invariantBreaches,0), lossBeyondSeed:runs.reduce((a,x)=>a+x.lossBeyondSeed,0), worstPoolLoss:max('worstPoolLossFrac'), arbPaidMed:med('arbPaid'), arbPayoutMed:med('arbPayout') });
  });
}
