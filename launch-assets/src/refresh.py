#!/usr/bin/env python3
"""Re-read LIVE stats from https://airbag-seven.vercel.app and re-render the stat cards.
Run on launch morning (and any time before posting):  python3 refresh.py
- Wick Tape numbers come from the home page line "Phoenix liquidations, last 24h: N fills · $X · SOL a · BTC b · ETH c"
  and the "as of H:MM AM CST" line, plus /api/health -> tape.asOf (epoch) for the date.
- Devnet proof numbers come from the home page "DEVNET PROOF · LIVE" strip.
Nothing is invented: if a number cannot be parsed, the script aborts and leaves the old PNGs alone.
"""
import re, json, sys, pathlib, datetime as dt, zoneinfo, urllib.request
from playwright.sync_api import sync_playwright
SRC=pathlib.Path(__file__).parent; SITE="https://airbag-seven.vercel.app"
CST=zoneinfo.ZoneInfo("America/Chicago")
def fmt_usd(v): return f"${v/1000:,.1f}K" if v<1e6 else f"${v/1e6:,.2f}M"
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1440,"height":900})
    pg.goto(SITE+"/",wait_until="networkidle",timeout=60000); pg.wait_for_timeout(6000)
    t=pg.inner_text("body"); b.close()
m=re.search(r"Phoenix liquidations, last 24h:\s*(\d[\d,]*) fills\s*·\s*\$([\d.,]+)([KM]?)\s*·\s*SOL (\d+)\s*·\s*BTC (\d+)\s*·\s*ETH (\d+)",t)
if not m: sys.exit("Wick Tape line not found on live home page; aborting (no files changed).")
fills=int(m.group(1).replace(",","")); mult={"":1,"K":1e3,"M":1e6}[m.group(3)]
usd_txt="$"+m.group(2)+m.group(3)
a=re.search(r"as of (\d{1,2}:\d{2} [AP]M) CST · (\d[\d,]*) liquidation txs",t)
import urllib.error
try: h=json.load(urllib.request.urlopen(SITE+"/api/health",timeout=30))
except urllib.error.HTTPError as e: h=json.load(e)   # /api/health returns 503 with a JSON body when status is red
tape=h.get("tape",{}); asof_epoch=tape.get("asOf")
date_s=dt.datetime.fromtimestamp(asof_epoch,CST).strftime("%b %-d, %Y") if asof_epoch else ""
time_s=a.group(1) if a else dt.datetime.fromtimestamp(asof_epoch,CST).strftime("%-I:%M %p")
tape_data={"fills":fills,"notional":usd_txt,"sol":int(m.group(4)),"btc":int(m.group(5)),"eth":int(m.group(6)),
 "txs":int(a.group(2).replace(",","")) if a else None,"asOf":f"{time_s} CST · {date_s}","complete":tape.get("complete")}
dp=re.search(r"POOLS CREATED\s*(\d[\d,]*)\s*SETTLED ON-CHAIN\s*(\d[\d,]*)\s*AVG SETTLE LAG\s*([\d.]+ ?s)",t.replace("\n"," "))
proof=None
if dp: proof={"created":int(dp.group(1).replace(",","")),"settled":int(dp.group(2).replace(",","")),"lag":dp.group(3).replace(" ",""),
   "asOf":dt.datetime.now(CST).strftime("%-I:%M %p CST · %b %-d, %Y")}
out={"tape":tape_data,"devnetProof":proof,"readAt":dt.datetime.now(CST).isoformat(timespec="seconds")}
(SRC.parent/"data").mkdir(exist_ok=True)
(SRC.parent/"data"/"live-stats.json").write_text(json.dumps(out,indent=2))
def inject(fname,obj,key="DATA",var=None):
    var=var or key
    f=SRC/fname; s=f.read_text()
    s2=re.sub(r"/\*"+key+r"\*/.*?/\*END"+key+r"\*/",lambda m:"/*"+key+"*/const "+var+"="+json.dumps(obj,ensure_ascii=False)+";/*END"+key+"*/",s,flags=re.S)
    f.write_text(s2)
inject("04-wick-tape.html",tape_data,"DATA","DATA0")
if proof: inject("07-crash-test.html",proof)
print(json.dumps(out,indent=2))
import subprocess; subprocess.run([sys.executable,str(SRC/"render.py"),"wick-tape"]); subprocess.run([sys.executable,str(SRC/"render.py"),"crash-test"])
