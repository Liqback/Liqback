/*
 * Liqback launch kit v2: what every card and the clip share.
 *
 * window.__DATA__ is written by render.mjs into data/data.js before a page is opened:
 *   config   config.json (the name, the wordmark, the tagline, the X handle and the site address: one place)
 *   brand    a drawn logo dropped into brand/ (mark.svg, lockup.svg), or nulls: the site's own mark is drawn
 *   theme    the site's colour tokens, read from src/styles/globals.css ({ light, dark })
 *   repo     repo-data.ts: brand words, logo geometry, the story illustration's candles, the simulated
 *            result, the worked example
 *   live     /api/stats and /api/health as read at render time, with the read time
 *
 * ?theme=light draws a page on the site's light "bone" theme; the default is the control room (dark),
 * as on the site.
 */
(function () {
  const D = window.__DATA__;
  if (!D) {
    document.body.textContent = "No data: run render.mjs first (it writes data/data.js).";
    return;
  }
  const params = new URLSearchParams(location.search);
  const themeName = params.get("theme") === "light" ? "light" : "dark";
  const theme = D.theme[themeName];
  const root = document.documentElement;
  root.dataset.theme = themeName;
  for (const [k, v] of Object.entries(theme)) root.style.setProperty(k, v);
  // The dark theme rounds a key to 12px, the light one to 10px (globals.css .key).
  root.style.setProperty("--key-radius", themeName === "dark" ? "12px" : "10px");

  // ---- formatting: the site's own (src/lib/format.ts fmtUsd / fmtNum) -----------------------------
  const usd = (v, d = 2) => `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  const num = (v, d = 0) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  /** "$322.9K" */
  const usdShort = (v) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : usd(v, 0));
  /** "11:17 AM CST, Dec 7": Chicago time, the zone the site's own copy uses (fmtCstDateTime). */
  const cst = (secs) => {
    const d = new Date(secs * 1000);
    const t = d.toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    const day = d.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric" });
    return `${t}, ${day}`;
  };
  /** Seconds as the proof strip says them (src/components/ProofStrip.tsx fmtLag). */
  const lag = (s) => (s < 90 ? `${Number.isInteger(s) ? s : s.toFixed(1)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);

  // ---- the logo: the one place the kit draws it ----------------------------------------------------
  // The name and the wordmark are config.json's `name` and `wordmark`. The mark is brand/mark.svg (lib.mjs
  // readBrand): logo C, "Return", chosen Dec 7, 2026. The wordmark beside it is set here in the page's own
  // Space Grotesk, so it follows the theme. A brand/lockup.svg, if one is ever dropped in, takes the place of
  // both and should draw its letters in currentColor. With no brand/mark.svg the site's mark is drawn from
  // src/lib/logo.ts: its one outline (LOGO_MARK_PATH, the same arrow), or on an older tree its bar and dome.
  const dropped = (svg, size, square) => `<span class="logo-file" role="img" aria-label="${D.config.name}" style="height:${size}px${square ? `;width:${size}px` : ""}">${svg}</span>`;
  function logoSvg(size) {
    if (D.brand?.mark) return dropped(D.brand.mark, size, true);
    const L = D.repo.logo;
    const tile = (inner) => `<svg width="${size}" height="${size}" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${D.config.name}"><rect width="128" height="128" rx="${L.rx}" fill="${L.orange}"/>${inner}</svg>`;
    if (L?.mark) return tile(`<path d="${L.mark}" fill="#FFFFFF"/>`);
    if (!L?.bar || !L.dome) throw new Error("no logo to draw: brand/mark.svg is missing and src/lib/logo.ts has no mark shapes");
    return tile(`<rect x="${L.bar.x}" y="${L.bar.y}" width="${L.bar.width}" height="${L.bar.height}" rx="${L.bar.rx}" fill="#FFFFFF"/><path d="${L.dome}" fill="#FFFFFF"/>`);
  }
  const lockup = (size = 40) =>
    D.brand?.lockup
      ? `<span class="lockup">${dropped(D.brand.lockup, size, false)}</span>`
      : `<span class="lockup">${logoSvg(size)}<span class="word" style="font-size:${Math.round(size * 0.56)}px">${D.config.wordmark}</span></span>`;

  /** The header every card carries: the lockup, and the release label with what money it is. */
  function head(size) {
    return `${lockup(size)}<span class="badges"><span class="badge badge-strong">${D.repo.brand.release}</span><span class="badge badge-muted">Test money</span></span>`;
  }
  /** The footer: who (handle and site, from config.json) and a note on the right. */
  function foot(noteHtml) {
    return `<span class="who mono"><b>${D.config.handle}</b> &nbsp;·&nbsp; ${D.config.siteUrl}</span><span class="note mono">${noteHtml || ""}</span>`;
  }

  // ---- the candle chart: the home page's own illustration (src/lib/home/story.ts) -------------------
  /**
   * Draws the story's candles into an SVG string.
   *   upTo        how many candles to draw (all 27 by default); the clip animates this
   *   crop        the viewBox, [x, y, w, h], in the story chart's own units (820 x 320)
   *   liqLabel    the words on the liquidation line ("" for none)
   *   touch       draw the ring where the wick touches the line
   *   touchLabel  the words under the ring
   *   fadeAfter   candles after the wick are drawn faint (the "without Liqback" panel: price recovers without you)
   *   stroke      line weight in chart units
   *   font        label size in chart units
   *   yScale      stretches the candles away from the liquidation line (1 = the site's drawing), so the same
   *               candles fill a taller box; grid and mark positions are given in the stretched units
   *   touchSide   "right" puts the touch label beside the ring, on the liquidation label's line
   */
  function chart(o = {}) {
    const S = D.repo.story;
    const C = S.chart;
    const all = [...S.candles[1], ...S.candles[2], ...S.candles[3]];
    const wickAt = S.candles[1].length + S.candles[2].length - 1;
    const upTo = o.upTo == null ? all.length : o.upTo;
    const crop = o.crop || [0, 40, C.w, 250];
    const sw = o.stroke || 1.5;
    const font = o.font || 12;
    const x = (i) => Math.round((C.x0 + C.dx * i) * 10) / 10;
    const k = o.yScale || 1;
    const Y = (y) => Math.round((C.liqY + (y - C.liqY) * k) * 10) / 10;
    // Rules run past the crop on both sides: a box wider than the crop shows them edge to edge.
    const X1 = -1200;
    const X2 = C.w + 1200;
    const labelX = o.labelX == null ? crop[0] + 3 : o.labelX;
    let s = `<svg viewBox="${crop.join(" ")}" width="100%" height="100%" preserveAspectRatio="${o.par || "xMidYMid meet"}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Illustration of a candle chart">`;
    for (const y of o.grid || C.gridY) s += `<line x1="${X1}" y1="${y}" x2="${X2}" y2="${y}" stroke="var(--chart-grid)" stroke-width="1"/>`;
    if (o.liq !== false) {
      s += `<line x1="${X1}" y1="${C.liqY}" x2="${X2}" y2="${C.liqY}" stroke="var(--orange)" stroke-width="${o.liqStroke || sw}" stroke-dasharray="7 6"/>`;
      if (o.liqLabel) s += `<text x="${labelX}" y="${C.liqY + font + 9}" fill="var(--orange)" font-size="${font}">${o.liqLabel}</text>`;
    }
    all.slice(0, Math.ceil(upTo)).forEach((cd, i) => {
      const cx = x(i);
      const ink = cd.up ? "var(--ink)" : "var(--ink-3)";
      const lo = cd.lo == null ? C.wickLow : cd.lo; // the wick candle's low is the chart's own (JSON turns NaN into null)
      const faint = o.fadeAfter && i > wickAt ? ' opacity="0.28"' : "";
      // The last candle grows in while the clip draws it.
      const part = i === Math.ceil(upTo) - 1 ? Math.min(1, upTo - i) : 1;
      const grow = part < 1 ? ` opacity="${(0.25 + 0.75 * part).toFixed(2)}"` : faint;
      s += `<g${grow}><line x1="${cx}" y1="${Y(cd.hi)}" x2="${cx}" y2="${Y(cd.hi + (lo - cd.hi) * part)}" stroke="${ink}" stroke-width="${sw}"/>`;
      s += `<rect x="${cx - C.body / 2}" y="${Y(cd.top)}" width="${C.body}" height="${Math.round(cd.h * k * 10) / 10}" rx="1.5" fill="${cd.up ? "var(--card)" : "var(--ink-3)"}" stroke="${ink}" stroke-width="${sw}"/></g>`;
    });
    if (o.touch && upTo > wickAt + 0.9) {
      const tx = x(wickAt);
      const ringR = o.ringR || C.ringR;
      if (o.ping) s += `<circle cx="${tx}" cy="${C.liqY}" r="${ringR * (1 + 1.4 * o.ping)}" fill="none" stroke="var(--orange)" stroke-width="${sw}" opacity="${(0.9 * (1 - o.ping)).toFixed(2)}"/>`;
      s += `<circle cx="${tx}" cy="${C.liqY}" r="${ringR}" fill="none" stroke="var(--orange)" stroke-width="${sw}"/><circle cx="${tx}" cy="${C.liqY}" r="${ringR * 0.3}" fill="var(--orange)"/>`;
      if (o.touchLabel && o.touchSide === "right") s += `<text x="${tx + ringR + 10}" y="${C.liqY + font + 9}" fill="${o.touchColor || "var(--ink)"}" font-size="${font}">${o.touchLabel}</text>`;
      else if (o.touchLabel) s += `<text x="${tx}" y="${C.liqY + ringR + font + 14}" text-anchor="middle" fill="${o.touchColor || "var(--ink)"}" font-size="${font}">${o.touchLabel}</text>`;
    }
    for (const m of o.marks || []) {
      if (upTo <= m.at) continue;
      const mx = x(m.at);
      s += `<line x1="${mx}" y1="${m.y1}" x2="${mx}" y2="${m.y2}" stroke="${m.color || "var(--ink-3)"}" stroke-width="1"/><text x="${mx}" y="${m.textY}" text-anchor="middle" fill="${m.color || "var(--ink)"}" font-size="${font}">${m.text}</text>`;
    }
    return s + "</svg>";
  }

  // ---- fill the page -------------------------------------------------------------------------------
  const get = (path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), D);
  function fill(scope = document) {
    scope.querySelectorAll("[data-head]").forEach((el) => (el.innerHTML = head(Number(el.dataset.head) || 40)));
    scope.querySelectorAll("[data-foot]").forEach((el) => (el.innerHTML = foot(el.innerHTML)));
    scope.querySelectorAll("[data-logo]").forEach((el) => (el.innerHTML = logoSvg(Number(el.dataset.logo) || 40)));
    scope.querySelectorAll("[data-bind]").forEach((el) => {
      const v = get(el.dataset.bind);
      if (v == null) throw new Error(`no data for ${el.dataset.bind}`);
      const f = el.dataset.fmt;
      el.textContent = f === "usd" ? usd(v) : f === "usd0" ? usd(v, 0) : f === "num" ? num(v) : f === "usdShort" ? usdShort(v) : f === "cst" ? cst(v) : f === "lag" ? lag(v) : f === "hyphen" ? String(v).replace(" ", "-") : String(v);
    });
  }

  window.AB = { D, themeName, usd, num, usdShort, cst, lag, logoSvg, lockup, head, foot, chart, fill, get };
})();
