// Binance spot 1m klines (data.binance.vision monthly zips, sha256-checked; Nov 1-Dec 6 2026 from data-api.binance.vision).
const fs=require('fs'); const D=__dirname+'/data/'; const cache={};
function loadFile(f){ if(cache[f]) return cache[f]; const rows=[]; for(const l of fs.readFileSync(D+f,'utf8').split('\n')){ if(!l) continue; const a=l.split(','); let t=+a[0]; if(t>1e14) t=Math.floor(t/1000); rows.push([t,+a[1],+a[2],+a[3],+a[4]]);} return cache[f]=rows; }
function load(sym,startISO,endISO){ const s=Date.parse(startISO), e=Date.parse(endISO); const m=new Map();
  for(const f of fs.readdirSync(D).filter(f=>f.startsWith(sym+'USDT-1m-')&&f.endsWith('.csv')).sort()) for(const r of loadFile(f)) if(r[0]>=s&&r[0]<e) m.set(r[0],r);
  return [...m.values()].sort((a,b)=>a[0]-b[0]).map(r=>({t:r[0],o:r[1],h:r[2],l:r[3],c:r[4]})); }
module.exports={load};
