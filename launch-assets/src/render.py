#!/usr/bin/env python3
"""Render Airbag launch assets: HTML -> PNG with headless Chromium (Playwright).
Usage: python3 render.py            # render everything (1x exact size + @2x)
       python3 render.py wick-tape  # only files whose name contains the substring
       python3 refresh.py           # re-read live stats from the site, then re-render stat cards
"""
import sys, pathlib, json
from playwright.sync_api import sync_playwright
SRC=pathlib.Path(__file__).parent; OUT=SRC.parent
CFG=json.loads((SRC/'config.json').read_text())   # <- change the handle in config.json (one line)
ASSETS={ # html -> (png name, w, h)
 "01-launch-card.html":("01-launch-card-1600x900",1600,900),
 "02-x-header.html":("02-x-header-1500x500",1500,500),
 "03-og-link-preview.html":("03-og-link-preview-1200x630",1200,630),
 "04-wick-tape.html":("04-wick-tape-1200x675",1200,675),
 "05-locked-at-the-touch.html":("05-locked-at-the-touch-1200x675",1200,675),
 "06-safe-boost.html":("06-safe-boost-yield-and-max-loss-1200x675",1200,675),
 "07-crash-test.html":("07-crash-test-safety-1200x675",1200,675),
 "08-how-it-works.html":("08-how-it-works-1200x675",1200,675),
 "09-avatar.html":("09-avatar-400x400",400,400),
 "10-launch-card-1200.html":("10-launch-card-1200x675",1200,675),
 "11-tester-cta.html":("11-tester-cta-5-steps-1200x675",1200,675),
}
def main(flt=None):
    with sync_playwright() as p:
        b=p.chromium.launch()
        for f,(name,w,h) in ASSETS.items():
            if not (SRC/f).exists() or (flt and flt not in f and flt not in name): continue
            for scale,suffix in ((1,""),(2,"@2x")):
                ctx=b.new_context(viewport={"width":w,"height":h},device_scale_factor=scale)
                ctx.add_init_script('window.__CFG__='+json.dumps(CFG)); pg=ctx.new_page(); pg.goto((SRC/f).as_uri()); pg.wait_for_timeout(400)
                pg.evaluate("document.fonts.ready"); pg.wait_for_timeout(200)
                pg.screenshot(path=str(OUT/f"{name}{suffix}.png"),clip={"x":0,"y":0,"width":w,"height":h})
                ctx.close()
            print("rendered",name)
        b.close()
if __name__=="__main__": main(sys.argv[1] if len(sys.argv)>1 else None)
