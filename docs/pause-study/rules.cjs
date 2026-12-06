const CUR_BASE={SOL:0.85,BTC:0.55,ETH:0.65};
const CURRENT=(sym)=>({name:'current e2ac717',base:CUR_BASE[sym],elevX:1.5,hard:{x5:1.5,x60:4,volX:2.0,fresh60:false},clearHardMin:20,surge:null,standHoldMin:120});
const PERIODS={last12:['2025-12-06','2026-12-06T13:25Z'],last90:['2026-09-07','2026-12-06T13:25Z'],last30:['2026-11-06','2026-12-06T13:25Z'],dec1to6:['2026-12-01','2026-12-06T13:25Z'],dec6am:['2026-12-06T11:00Z','2026-12-06T13:25Z'],ftx:['2022-11-06','2022-11-15'],aug24:['2024-08-01','2024-08-11']};
module.exports={CUR_BASE,CURRENT,PERIODS};
const CAL_BASE={SOL:0.85,BTC:0.75,ETH:0.80};
const CALONLY=(sym)=>({...CURRENT(sym),name:'current rules + calibrated base',base:CAL_BASE[sym]});
const P1=(sym)=>({name:'P1 recommended: calibrated base + SURGE tier + fresh 60m + adaptive cooldown',base:CAL_BASE[sym],elevX:1.5,
  hard:{x5:2.5,x60:7,volX:3.0,fresh60:true},clearHardMin:15,
  surge:{x5:1.5,x60:4,volX:2.0,fresh60:true},clearSurgeMin:10,standHoldMin:45});
const P2=(sym)=>({...P1(sym),name:'P2 stricter: hard at 2.0%/5m, 6%/60m, 2.5x vol; 20-min clear; 60-min standing hold',hard:{x5:2.0,x60:6,volX:2.5,fresh60:true},clearHardMin:20,standHoldMin:60});
module.exports.CAL_BASE=CAL_BASE; module.exports.RULESETS={current:CURRENT,calOnly:CALONLY,P1,P2};
// SURGE effect variants (what the keeper does while SURGE is on)
const FX_A={priceMult:1.0,distMult:2,minDist:0.03,haltZone:0.02,sizeMult:0.5,noProducts:[5,1440]};
const FX_B={priceMult:1.0,distMult:2,minDist:0.04,haltZone:0.025,sizeMult:0.5,noProducts:[5,15,1440]};
const FX_C={priceMult:1.15,distMult:2,minDist:0.04,haltZone:0.025,sizeMult:0.33,noProducts:[5,15,1440]};
Object.assign(module.exports.RULESETS,{
  P1a:(s)=>({...P1(s),name:'P1, SURGE without price markup',surgeFx:FX_A}),
  P1b:(s)=>({...P1(s),name:'P1, SURGE: 60m only, strikes >=4%, pull zone 2.5%, half size, no markup',surgeFx:FX_B}),
  P1c:(s)=>({...P1(s),name:'P1, SURGE: as P1b + x1.15 price, one-third size',surgeFx:FX_C}),
  P2b:(s)=>({...P2(s),name:'P2 + P1b surge effects',surgeFx:FX_B}),
});
// Crash guard: when the asset's 24h high-low range is >= 10%, the hard-pause triggers fall back to today's strict ones.
const GUARD={win:1440,x:10,hard:{x5:1.5,x60:4,volX:2.0,fresh60:false},clearHardMin:20};
Object.assign(module.exports.RULESETS,{
  P3:(s)=>({...P1(s),name:'P3 RECOMMENDED: P1 tiers + P1c surge effects + 24h crash guard (>=10% day range -> strict hard triggers)',surgeFx:FX_C,crashGuard:GUARD}),
  P3b:(s)=>({...P1(s),name:'P3 with 8% crash guard',surgeFx:FX_C,crashGuard:{...GUARD,x:8}}),
});
const FX_D={priceMult:1.15,distMult:2,minDist:0.05,haltZone:0.03,sizeMult:0.33,noProducts:[5,15,1440]};
Object.assign(module.exports.RULESETS,{
  P3d:(s)=>({...module.exports.RULESETS.P3(s),name:'P3 with SURGE strikes >=5% and pull zone 3%',surgeFx:FX_D}),
});
Object.assign(module.exports.RULESETS,{
  P3e:(s)=>({...module.exports.RULESETS.P3(s),name:'P3 + 1.5% halt/pull zone while ELEVATED',elevHalt:0.015}),
});
