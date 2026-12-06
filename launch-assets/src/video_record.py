#!/usr/bin/env python3
"""Record the REAL live-site walkthrough (steps 1-3) with Playwright, burning captions in via an injected overlay.
Step 4 (Activate) is recorded only if the button is enabled; otherwise the caller uses a captioned still.
usage: python3 video_record.py 1920 1080 out_dir"""
import sys, time, json, pathlib
from playwright.sync_api import sync_playwright
W,H=int(sys.argv[1]),int(sys.argv[2]); OUT=pathlib.Path(sys.argv[3]); OUT.mkdir(parents=True,exist_ok=True)
OVERLAY="""
(()=>{ if(document.getElementById('abx'))return; const d=document.createElement('div'); d.id='abx';
d.innerHTML=`<div id="abx-top">PUBLIC BETA · DEVNET <span>· test funds only</span></div><div id="abx-cap"><b id="abx-n"></b><span id="abx-t"></span></div>`;
const s=document.createElement('style'); s.textContent=`
#abx{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:'Space Grotesk','Inter',sans-serif}
#abx-top{position:absolute;left:50%;transform:translateX(-50%);top:16px;white-space:nowrap;background:#FF4D00;color:#111;border:3px solid #111;border-radius:999px;padding:8px 20px;font:700 ${Math.round(innerWidth/70)}px 'JetBrains Mono',monospace;letter-spacing:.06em;box-shadow:0 4px 0 #111}
#abx-top span{font-weight:500;opacity:.8}
#abx-cap{position:absolute;left:24px;right:24px;bottom:28px;background:#111;color:#F4F1EA;border-radius:22px;padding:18px 26px;display:flex;gap:18px;align-items:center;box-shadow:0 6px 0 #FF4D00;font-size:${Math.round(innerWidth/38)}px;font-weight:700;letter-spacing:-.01em;line-height:1.15}
#abx-cap b{background:#FF4D00;color:#111;border-radius:14px;min-width:1.6em;text-align:center;padding:2px 12px;font-family:'JetBrains Mono',monospace}
#abx-cap span{font-weight:500}`; document.head.appendChild(s); document.body.appendChild(d);})();
"""
def cap(pg,n,t): pg.evaluate("([n,t])=>{document.getElementById('abx-n').textContent=n;document.getElementById('abx-t').textContent=t}",[n,t])
def smooth(pg,el,off):
    y=el.evaluate("(e)=>e.getBoundingClientRect().top+window.scrollY")
    pg.evaluate("(y)=>window.scrollTo({top:y,behavior:'smooth'})",y+off)
marks={}
with sync_playwright() as p:
    b=p.chromium.launch(); t0=time.time()
    ctx=b.new_context(viewport={"width":W,"height":H},record_video_dir=str(OUT),record_video_size={"width":W,"height":H})
    pg=ctx.new_page(); pg.goto("https://airbag-seven.vercel.app/",wait_until="networkidle"); pg.wait_for_timeout(2500)
    # close the guided tour if it opened
    for txt in ("Skip","Skip tour","Close","Got it"):
        try: pg.get_by_role("button",name=txt).first.click(timeout=800)
        except Exception: pass
    pg.evaluate(OVERLAY); pg.evaluate("window.scrollTo(0,0)")
    cap(pg,"1","Open the site: airbag-seven.vercel.app"); marks["s1"]=time.time()-t0; pg.wait_for_timeout(3600)
    # step 2
    inst=pg.get_by_text("Try a real trader").first
    smooth(pg,inst,-520); pg.wait_for_timeout(900)
    cap(pg,"2","Try a real trader: a live Phoenix position, read-only"); marks["s2"]=time.time()-t0
    inst.click(); pg.wait_for_timeout(5500)
    # step 3
    chip=pg.get_by_role("button",name="5m Fast").first
    smooth(pg,chip,-300); pg.wait_for_timeout(900)
    cap(pg,"3","Pick 5m Fast: the shortest cover window"); marks["s3"]=time.time()-t0
    chip.click(); pg.wait_for_timeout(3600); marks["s3end"]=time.time()-t0
    # step 4 only if honestly possible
    act=pg.get_by_role("button",name="Activate Airbag").first
    marks["activate_enabled"]=bool(act.is_enabled())
    marks["end"]=time.time()-t0
    ctx.close(); b.close()
vid=sorted(OUT.glob("*.webm"))[-1]; vid.rename(OUT/"live.webm")
json.dump(marks,open(OUT/"marks.json","w"),indent=1); print(marks)
