const {load}=require('./load.cjs'); const {stats}=require('./modes.cjs'); const {CURRENT,PERIODS}=require('./rules.cjs');
const out={};
for(const [p,[s,e]] of Object.entries(PERIODS)) for(const sym of ['SOL','BTC','ETH']){ const c=load(sym,s,e); out[p+'.'+sym]=stats(c,CURRENT(sym)); console.log(p,sym,JSON.stringify(out[p+'.'+sym])); }
require('fs').writeFileSync(__dirname+'/results-current.json',JSON.stringify(out,null,1));
