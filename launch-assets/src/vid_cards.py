#!/usr/bin/env python3
"""Render the title / still / end cards for the launch clip at 1920x1080 and 1080x1080 -> _work/vidcards/"""
import json, pathlib
from playwright.sync_api import sync_playwright
SRC=pathlib.Path(__file__).parent; ROOT=SRC.parent; OUT=ROOT/"_work"/"vidcards"; OUT.mkdir(parents=True,exist_ok=True)
cfg=json.loads((SRC/'config.json').read_text())
cards={"title":{"kind":"title"},"end":{"kind":"end"},
 "still4":{"kind":"still","n":"4","cap":"Activate Airbag: one signed devnet swap arms your cover · UI still","img":(ROOT/"data"/"activate-ui-crop.png").as_uri()},
 "still5":{"kind":"still","n":"5","cap":"Claim: if price touched your line · illustration","img":(ROOT/"05-locked-at-the-touch-1200x675@2x.png").as_uri()}}
with sync_playwright() as p:
    b=p.chromium.launch()
    for (w,h,tag) in ((1920,1080,"169"),(1080,1080,"11")):
        for k,d in cards.items():
            ctx=b.new_context(viewport={"width":w,"height":h}); ctx.add_init_script("window.__CFG__="+json.dumps(cfg)+";window.__DATA__="+json.dumps(d))
            pg=ctx.new_page(); pg.goto((SRC/"vid-card.html").as_uri()); pg.wait_for_timeout(600)
            pg.screenshot(path=str(OUT/f"{k}_{tag}.png")); ctx.close()
    b.close()
