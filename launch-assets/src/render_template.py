#!/usr/bin/env python3
"""Fill an editable template from JSON and render a PNG (and @2x).
  python3 render_template.py <template.html> <data.json> <out-basename-without-.png> [W H]
Example:
  python3 render_template.py 04-wick-tape.html ../data/wick-tape.json ../out-wick-tape 1200 675
The JSON is exposed to the template as window.__DATA__ and overrides the template's defaults.
The X handle comes from config.json (one line). Numbers are NEVER invented: any key you omit stays a [placeholder] or the template default.
"""
import sys, json, pathlib
from playwright.sync_api import sync_playwright
SRC=pathlib.Path(__file__).parent
tpl,data,out=sys.argv[1],sys.argv[2],sys.argv[3]
W=int(sys.argv[4]) if len(sys.argv)>4 else 1200; H=int(sys.argv[5]) if len(sys.argv)>5 else 675
cfg=json.loads((SRC/'config.json').read_text()); d=json.loads(pathlib.Path(data).read_text())
with sync_playwright() as p:
    b=p.chromium.launch()
    for scale,suf in ((1,""),(2,"@2x")):
        ctx=b.new_context(viewport={"width":W,"height":H},device_scale_factor=scale)
        ctx.add_init_script("window.__CFG__="+json.dumps(cfg)+";window.__DATA__="+json.dumps(d))
        pg=ctx.new_page(); pg.goto((SRC/tpl).as_uri()); pg.wait_for_timeout(500)
        pg.screenshot(path=f"{out}{suf}.png",clip={"x":0,"y":0,"width":W,"height":H}); ctx.close()
    b.close()
print("wrote",out+".png")
