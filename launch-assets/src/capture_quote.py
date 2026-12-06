#!/usr/bin/env python3
"""Re-capture the real cover/quote card from the live site -> data/quote-ui.png. Run when cover is LIVE (not 'paused'), then render 15-quote-card."""
from playwright.sync_api import sync_playwright
import pathlib
OUT=pathlib.Path(__file__).parent.parent/"data"/"quote-ui.png"
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1440,'height':1000})
    pg.goto("https://airbag-seven.vercel.app/",wait_until="networkidle",timeout=60000); pg.wait_for_timeout(6000)
    pg.get_by_text("Try a real trader").first.click(); pg.wait_for_timeout(6000)
    pg.evaluate("""()=>{document.querySelectorAll('*').forEach(e=>{const s=getComputedStyle(e).position;if(s==='fixed'||s==='sticky')e.style.display='none'})}""")
    el=pg.locator("text=Activate Airbag").first.locator("xpath=ancestor::*[contains(@class,'bp') or contains(@class,'card')][1]").first
    bb=el.bounding_box(); sy=pg.evaluate("window.scrollY")
    print(bb)
    pg.screenshot(path=str(OUT),full_page=True,clip={'x':bb['x'],'y':bb['y']+sy,'width':bb['width'],'height':bb['height']}); b.close()
print("saved",OUT)
