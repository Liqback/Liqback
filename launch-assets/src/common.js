// shared helpers for the launch assets
const LOGO = (s)=>`<svg width="${s}" height="${s}" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Airbag"><rect width="128" height="128" rx="22" fill="#FF4D00"/><rect x="56" y="16" width="16" height="40" rx="3" fill="#FFFFFF"/><path d="M20 108A44 44 0 0 1 108 108Z" fill="#FFFFFF"/></svg>`;
function lockup(el,size,fs){el.innerHTML=`<span class="logo">${LOGO(size)}<span class="wm" style="font-size:${fs}px">AIRBAG</span></span>`;}
function plus(){document.querySelectorAll('.bp:not(.noplus)').forEach(b=>{['tl','tr','bl','br'].forEach(c=>{const i=document.createElement('b');i.className='pl '+c;i.textContent='+';b.appendChild(i);});});}
// Wick illustration (NOT live data): price drifts, wicks through the liquidation line, payout zone hatched.
function wick(el,w,h,o={}){
  const liqY=o.liq??0.62, sw=o.sw??3.5, pts=[];
  const xs=[0,.05,.1,.15,.2,.25,.3,.35,.4,.45,.5,.55,.6,.65];
  const ys=[.34,.31,.35,.30,.33,.28,.31,.27,.30,.26,.29,.25,.28,.27];
  xs.forEach((x,i)=>pts.push([x*w,ys[i]*h]));
  const tx=0.745*w, ty=liqY*h;           // touch point
  pts.push([.70*w,.28*h],[tx,ty]);
  const bx=.775*w, by=.92*h;             // wick low
  pts.push([bx,by],[.80*w,.50*h],[.85*w,.40*h],[.90*w,.36*h],[1.0*w,.34*h]);   // rebound
  const path='M'+pts.map(p=>p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' L');
  const fs=o.fs??14;
  el.innerHTML=`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
   <defs><pattern id="hp${w}" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="14" fill="#FF4D00" opacity=".30"/></pattern></defs>
   <rect x="0" y="${ty}" width="${w}" height="${h-ty}" fill="url(#hp${w})"/>
   <line x1="0" y1="${ty}" x2="${w}" y2="${ty}" stroke="#FF4D00" stroke-width="${sw}"/>
   <path d="${path}" fill="none" stroke="#111" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"/>
   <circle cx="${tx}" cy="${ty}" r="${o.r??24}" fill="#FF4D00" stroke="#111" stroke-width="${sw}"/>
   <circle cx="${tx}" cy="${ty}" r="${(o.r??24)*0.66}" fill="#fff"/>
   <circle cx="${tx}" cy="${ty}" r="${(o.r??24)*0.30}" fill="#FF4D00"/>
   ${o.labels===false?'':`<text x="14" y="${ty-12}" font-family="JetBrains Mono" font-weight="700" font-size="${fs}" fill="#FF4D00" letter-spacing="1">LIQ PRICE</text>
   <text x="14" y="${ty+fs+16}" font-family="JetBrains Mono" font-weight="700" font-size="${fs}" fill="#B93800" letter-spacing="1">AIRBAG PAYOUT ZONE</text>`}
  </svg>`;
}

// config (handle etc.) is injected by render.py as window.__CFG__ from config.json; one-line swap there.
window.addEventListener('DOMContentLoaded',()=>{const C=window.__CFG__||{handle:'@AirBagTrade',displayName:'Airbag for Phoenix',siteUrl:'airbag-seven.vercel.app'};
 document.querySelectorAll('[data-handle]').forEach(e=>e.textContent=C.handle);
 document.querySelectorAll('[data-site]').forEach(e=>e.textContent=C.siteUrl);});
