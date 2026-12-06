// Keeper pause state machine on 1m bars. Mirrors keeper/halt.ts + src/lib/risk/config.ts at e2ac717:
//  CRISIS when any 5-min range >= 1.5%, any 60-min range >= 4%, or 15-min realized sigma (1m closes, annualised) > 2.0x base;
//  clears 20 min (300 s hysteresis + 15 min cooldown) after the last breach. ELEVATED when sigma > 1.5x base.
//  Standing pools: closed in CRISIS and for 2 h after the crisis pull (keeper/standing.ts STANDING_CRISIS_HOLD_SECS).
// Proposed rules add a SURGE tier (cover still sold, re-priced/limited) and fresh-only 60-min breaches.
const YEAR_MIN=525600;
const NORMAL=0, ELEV=1, SURGE=2, HARD=3;
function sigma15(c,w=15){ const n=c.length, s=new Float64Array(n), r2=new Float64Array(n); let acc=0;
  for(let i=1;i<n;i++){ const r=Math.log(c[i].c/c[i-1].c); r2[i]=r*r; acc+=r2[i]; if(i-w>=1) acc-=r2[i-w]; s[i]=Math.sqrt(Math.max(acc,0)/Math.min(i,w)*YEAR_MIN); } return s; }
function ranges(c,i,w){ let h=-Infinity,l=Infinity,hi_i=i,lo_i=i; for(let k=Math.max(0,i-w+1);k<=i;k++){ if(c[k].h>h){h=c[k].h;hi_i=k;} if(c[k].l<l){l=c[k].l;lo_i=k;} } return {pct:(h-l)/l*100, hi_i, lo_i}; }
function trig(t,r5,r60,ratio,i,fresh){ // returns trigger name or null
  if(!t) return null;
  if(r5.pct>=t.x5) return 'move5';
  if(r60.pct>=t.x60 && (!fresh || Math.max(r60.hi_i,r60.lo_i)>=i-4)) return 'move60';
  if(ratio>t.volX) return 'vol';
  return null; }
function modes(c,R){
  const n=c.length, sig=sigma15(c), m=new Uint8Array(n), why=new Array(n).fill(null);
  let lastHard=-1e9, lastSurge=-1e9, hardWhy=null, epStart=-1e9, lastPull=-1e9; const standClosed=new Uint8Array(n);
  const eps=[]; let cur=null;
  // crash guard: rolling 24h high/low (monotonic deques)
  const G=R.crashGuard; const dqH=[], dqL=[]; let hH=0,hL=0;
  for(let i=1;i<n;i++){
    let guard=false;
    if(G){ while(dqH.length>hH && c[dqH[dqH.length-1]].h<=c[i].h) dqH.pop(); dqH.push(i); while(dqL.length>hL && c[dqL[dqL.length-1]].l>=c[i].l) dqL.pop(); dqL.push(i);
      while(dqH[hH]<=i-G.win) hH++; while(dqL[hL]<=i-G.win) hL++; const r24=(c[dqH[hH]].h-c[dqL[hL]].l)/c[dqL[hL]].l*100; guard=r24>=G.x; }
    const HT=guard?G.hard:R.hard, CLR=guard?G.clearHardMin:R.clearHardMin;
    const gap=c[i].t-c[i-1].t>61000*3; // >3 missing minutes = stale feed
    const ratio=sig[i]/R.base; const r5=ranges(c,i,5), r60=ranges(c,i,60);
    const h=gap?'stale':trig(HT,r5,r60,ratio,i,HT.fresh60);
    if(h){ lastHard=i; hardWhy=h; }
    const s=h||trig(R.surge,r5,r60,ratio,i,R.surge&&R.surge.fresh60);
    if(s) lastSurge=i;
    let mode = i-lastHard<CLR ? HARD : (R.surge && i-lastSurge<R.clearSurgeMin ? SURGE : (ratio>R.elevX?ELEV:NORMAL));
    m[i]=mode; if(mode===3) why[i]=hardWhy;
    if(mode===3 && m[i-1]!==3){ cur={s:i,why:hardWhy}; lastPull=i; }
    if(mode!==3 && m[i-1]===3 && cur){ cur.e=i; eps.push(cur); cur=null; }
    standClosed[i]= (mode===3 || i-lastPull<R.standHoldMin) ? 1:0;
  }
  if(cur){cur.e=n; eps.push(cur);}
  return {m, why, sig, eps, standClosed};
}
function stats(c,R){ const {m,why,eps,standClosed,sig}=modes(c,R); const n=c.length; const cnt=[0,0,0,0]; const w={}; let st=0;
  for(let i=1;i<n;i++){ cnt[m[i]]++; if(why[i]) w[why[i]]=(w[why[i]]||0)+1; st+=standClosed[i]; }
  const L=eps.map(e=>e.e-e.s).sort((a,b)=>a-b); const q=(p)=>L.length?L[Math.min(L.length-1,Math.floor(p*L.length))]:0;
  const pc=x=>+(100*x/(n-1)).toFixed(2);
  return { minutes:n-1, hardPct:pc(cnt[3]), surgePct:pc(cnt[2]), elevPct:pc(cnt[1]), normalPct:pc(cnt[0]), standClosedPct:pc(st),
    episodes:eps.length, perWeek:+(eps.length/((n-1)/10080)).toFixed(2), medMin:q(0.5), p90Min:q(0.9), maxMin:L.length?L[L.length-1]:0,
    hardBy:Object.fromEntries(Object.entries(w).map(([k,v])=>[k,+(100*v/Math.max(1,cnt[3])).toFixed(1)])) }; }
module.exports={modes,stats,sigma15,NORMAL,ELEV,SURGE,HARD};
