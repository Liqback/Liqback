/**
 * Liqback for Phoenix: the pill and the position card on Phoenix's trading app (https://www.phoenix.trade).
 *
 * It adds one small "Liqback" pill in a corner of the page. A tap opens the extension's own panel
 * (popup.html, an extension page in a frame) above it. When the wallet the trader pasted into the
 * extension holds an open Phoenix position, a small card above the pill gives that position's
 * liquidation price, whether a Liqback cover pool sits at that line, and a "Cover this position" link
 * to Liqback. The card can be closed; it stays closed for that position.
 *
 * Where the position comes from: the extension's service worker reads it from the Liqback site
 * (lib/watch.js), for the address the trader pasted. Nothing is read from Phoenix's page.
 *
 * What it does not do: it runs in the extension's isolated world and adds no script to the page; it
 * reads nothing from the page except the path in the address bar (to pick the SOL, BTC or ETH market
 * being viewed); it listens to no keys; it never looks for a wallet, an address, a cookie or anything
 * the page has stored, and it makes no network request of its own. The page cannot read the pill,
 * the card or the panel: they sit in a closed shadow root, and the panel is a frame of another origin.
 */
(() => {
  const HOST_ID = "airbag-for-phoenix";
  if (window.top !== window || document.getElementById(HOST_ID)) return;

  /** Pages of the same site that are not the trading app: the pill stays off them. */
  const NOT_THE_APP = /^\/(terms-of-service|privacy-policy)(\/|$)/;
  const PANEL_URL = chrome.runtime.getURL("popup.html");
  const SVG = "http://www.w3.org/2000/svg";

  const CSS = `
:host { all: initial; }
.root { position: fixed; left: 12px; bottom: 44px; z-index: 2147483000; display: flex; flex-direction: column; align-items: flex-start; gap: 8px;
  font: 700 13px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
.root[hidden] { display: none; }
.pill { display: flex; align-items: center; height: 32px; border-radius: 999px; border: 1px solid #6b665e; background: #1c1b19; color: #f4f1ea;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45); overflow: hidden; }
.pill button { all: unset; box-sizing: border-box; display: flex; align-items: center; cursor: pointer; height: 100%; color: inherit; font: inherit; }
.pill .open { gap: 7px; padding: 0 6px 0 6px; letter-spacing: -0.01em; }
.pill .open svg { display: block; flex: none; }
.pill .open small { font: 600 10px/1 ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; letter-spacing: 0.06em; text-transform: uppercase; color: #a8a196; }
.pill .open .count { min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; border-radius: 999px; background: #ff4d00; color: #111111;
  font: 700 11px/18px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; text-align: center; }
.pill .open .count[hidden] { display: none; }
.pill .hide { padding: 0 11px 0 7px; color: #a8a196; font-size: 15px; border-left: 1px solid #3a3733; }
.pill button:hover, .pill .hide:hover { color: #ffffff; }
.pill button:focus-visible { outline: 2px solid #f4f1ea; outline-offset: -3px; border-radius: 999px; }
.panel { width: 394px; max-width: calc(100vw - 24px); height: min(586px, calc(100vh - 96px)); border: 1px solid #6b665e; border-radius: 14px; overflow: hidden;
  background: #1c1b19; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6); }
.panel[hidden] { display: none; }
.panel iframe { display: block; width: 100%; height: 100%; border: 0; background: #1c1b19; }
.card { width: 292px; max-width: calc(100vw - 24px); box-sizing: border-box; padding: 12px 12px 10px; border: 1px solid #6b665e; border-left: 3px solid #ff4d00;
  border-radius: 12px; background: #1c1b19; color: #f4f1ea; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55);
  font: 400 12px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; display: flex; flex-direction: column; gap: 7px; }
.card[hidden] { display: none; }
.card .head { display: flex; align-items: center; gap: 7px; }
.card .head b { font: 700 13px/1 ui-sans-serif, system-ui, sans-serif; letter-spacing: -0.01em; }
.card .head small { flex: 1; font: 600 9.5px/1.2 ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; letter-spacing: 0.05em; text-transform: uppercase; color: #c8c2b6; }
.card .x { all: unset; cursor: pointer; color: #a8a196; font-size: 16px; line-height: 1; padding: 2px 4px; border-radius: 6px; }
.card .x:hover { color: #ffffff; }
.card .x:focus-visible, .card .key:focus-visible { outline: 2px solid #f4f1ea; outline-offset: 2px; }
.card .title { font: 700 15px/1.2 ui-sans-serif, system-ui, sans-serif; }
.card .title span { font: 500 11px/1 ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; color: #a8a196; margin-left: 6px; }
.card .liq { font: 600 12.5px/1.3 ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; color: #f4f1ea; }
.card .status { display: flex; flex-direction: column; gap: 4px; }
.card .chip { align-self: flex-start; font: 700 10px/1 ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; letter-spacing: 0.06em; text-transform: uppercase;
  padding: 5px 7px; border-radius: 6px; border: 1px solid #6b665e; color: #f4f1ea; }
.card .chip[data-status="not-covered"] { border-color: #ff4d00; color: #ff4d00; }
.card .sub { color: #c8c2b6; font-size: 11.5px; }
.card .est { color: #f4f1ea; font: 600 11.5px/1.3 ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; }
.card .est[hidden] { display: none; }
.card .key[hidden] { display: none; }
.card .key { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; height: 36px; border-radius: 8px;
  background: #ff4d00; color: #111111; font: 700 13px/1 ui-sans-serif, system-ui, sans-serif; }
.card .key:hover { background: #e04300; }
.card .fine { color: #a8a196; font-size: 10.5px; line-height: 1.35; }
`;

  const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);

  function logo(size) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 128 128");
    svg.setAttribute("aria-hidden", "true");
    const add = (tag, attrs) => {
      const node = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.append(node);
    };
    // The site's mark (src/lib/logo.ts): orange tile, a white Return arrow (down, then back).
    add("rect", { width: "128", height: "128", rx: "22", fill: "#FF4D00" });
    add("path", { d: "M88 24L104 24L104 88L56 88L56 106L24 80L56 54L56 72L88 72Z", fill: "#FFFFFF" });
    return svg;
  }

  const host = el("div", { id: HOST_ID });
  const shadow = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  shadow.adoptedStyleSheets = [sheet];

  const root = el("div", { className: "root" });
  const panel = el("div", { className: "panel", hidden: true });
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Liqback for Phoenix traders");

  // ---- the position card ----
  const card = el("section", { className: "card", hidden: true });
  card.setAttribute("aria-label", "Liqback: your Phoenix position");
  const cardX = el("button", { className: "x", type: "button", textContent: "×", title: "Close this card for this position" });
  cardX.setAttribute("aria-label", "Close the Liqback card for this position");
  const cardHead = el("div", { className: "head" });
  cardHead.append(logo(16), el("b", { textContent: "Liqback" }), el("small", { textContent: "Public Beta · Devnet · test money" }), cardX);
  const cardTitle = el("div", { className: "title" });
  const cardSize = el("span");
  const cardTitleText = document.createTextNode("");
  cardTitle.append(cardTitleText, cardSize);
  const cardLiq = el("div", { className: "liq" });
  const cardStatus = el("div", { className: "status" });
  const cardChip = el("span", { className: "chip" });
  const cardSub = el("span", { className: "sub" });
  const cardEst = el("span", { className: "est" });
  cardStatus.append(cardChip, cardSub, cardEst);
  const cardKey = el("a", { className: "key", target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" });
  cardKey.append(el("span", { textContent: "Cover this position" }), el("span", { textContent: "↗" }));
  const cardFine = el("p", {
    className: "fine",
    textContent:
      "Position read on Phoenix mainnet, read-only. Cover runs on Solana devnet with test money; the price is on Liqback. Payout locks at the touch, claimable when the window ends. Not affiliated with Phoenix.",
  });
  card.append(cardHead, cardTitle, cardLiq, cardStatus, cardKey, cardFine);

  // ---- the pill ----
  const pill = el("div", { className: "pill" });
  const open = el("button", { className: "open", type: "button", title: "Liqback: cover for your Phoenix position. Public Beta · Devnet · test money. Not affiliated with Phoenix." });
  open.setAttribute("aria-expanded", "false");
  const count = el("span", { className: "count", hidden: true });
  open.append(logo(20), el("span", { textContent: "Liqback" }), el("small", { textContent: "cover" }), count);
  const hide = el("button", { className: "hide", type: "button", title: "Hide until this page is reloaded", textContent: "×" });
  hide.setAttribute("aria-label", "Hide Liqback until this page is reloaded");
  pill.append(open, hide);
  root.append(panel, card, pill);
  shadow.append(root);

  let frame = null;
  let framePath = "";
  /** lib/watch.js and lib/airbag.js, loaded from the extension's own files. */
  let lib = null;
  let watch = null;
  let dismissed = [];
  let shown = null;

  // A tap on the page itself closes the panel; the trader is back at the trading app. This is the
  // only thing the script ever listens for on the page, and only while the panel is open.
  const onPageTap = (e) => {
    if (e.target !== host) close();
  };

  function close() {
    panel.hidden = true;
    open.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onPageTap, true);
    drawCard();
  }

  function show() {
    // The panel is told the page's path and nothing else; it opens on that market when it is SOL, BTC or ETH.
    const path = location.pathname.slice(0, 64);
    if (!frame || framePath !== path) {
      if (frame) frame.remove();
      frame = el("iframe", { title: "Liqback for Phoenix traders" });
      frame.src = `${PANEL_URL}#${new URLSearchParams({ panel: "1", path }).toString()}`;
      framePath = path;
      panel.append(frame);
    }
    panel.hidden = false;
    card.hidden = true;
    open.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onPageTap, true);
  }

  /** Bring the card and the pill's count in line with the last read. */
  function drawCard() {
    if (!lib) return;
    const n = watch && watch.ok ? watch.uncovered : 0;
    count.hidden = !(n > 0);
    count.textContent = lib.watch.badgeText(n);
    count.title = n > 0 ? `${n} Phoenix position${n === 1 ? "" : "s"} not covered` : "";

    const entry = lib.watch.pickCardEntry(watch, lib.core.symbolFromPhoenixPath(location.pathname), dismissed);
    shown = entry;
    if (!entry || !panel.hidden) {
      card.hidden = true;
      return;
    }
    cardTitleText.data = entry.title;
    cardSize.textContent = entry.size;
    cardLiq.textContent = entry.liqText;
    cardChip.textContent = entry.chip;
    cardChip.dataset.status = entry.status;
    cardSub.textContent = entry.sub;
    cardEst.textContent = entry.estimateText ?? "";
    cardEst.hidden = !entry.estimateText;
    // A position too small to cover keeps its card (chip and why) but has no cover key.
    if (entry.coverUrl) cardKey.href = entry.coverUrl;
    else cardKey.removeAttribute("href");
    cardKey.hidden = !entry.coverUrl;
    card.hidden = false;
  }

  cardX.addEventListener("click", async () => {
    if (!shown || !lib) return;
    dismissed = lib.watch.addDismissed(dismissed, shown.dismissKey);
    drawCard();
    await chrome.storage.local.set({ [lib.watch.DISMISS_KEY]: dismissed });
  });

  open.addEventListener("click", () => (panel.hidden ? show() : close()));
  hide.addEventListener("click", () => {
    close();
    host.remove();
    clearInterval(watchPlace);
    clearInterval(watchRead);
  });

  /** Ask the service worker for a read (it reads again only when the last one is 15 s old or more). */
  async function ask() {
    if (document.visibilityState !== "visible" || !host.isConnected) return;
    try {
      const got = await chrome.runtime.sendMessage({ type: "liqback-watch" });
      if (got) watch = lib.watch.readWatch(got);
      drawCard();
    } catch {
      // The extension was reloaded or updated under this page: the card stays as it was until a reload.
    }
  }

  async function start() {
    const [core, watchLib] = await Promise.all([import(chrome.runtime.getURL("lib/airbag.js")), import(chrome.runtime.getURL("lib/watch.js"))]);
    lib = { core, watch: watchLib };
    const got = await chrome.storage.local.get([watchLib.WATCH_KEY, watchLib.DISMISS_KEY]);
    watch = watchLib.readWatch(got[watchLib.WATCH_KEY]);
    dismissed = watchLib.readDismissed(got[watchLib.DISMISS_KEY]);
    drawCard();
    chrome.storage.onChanged.addListener((changes, where) => {
      if (where !== "local") return;
      if (changes[watchLib.WATCH_KEY]) watch = watchLib.readWatch(changes[watchLib.WATCH_KEY].newValue);
      if (changes[watchLib.DISMISS_KEY]) dismissed = watchLib.readDismissed(changes[watchLib.DISMISS_KEY].newValue);
      if (changes[watchLib.WATCH_KEY] || changes[watchLib.DISMISS_KEY]) drawCard();
    });
    ask();
  }

  // Phoenix moves between its pages without reloading, so the path is checked again now and then.
  // The same check puts the pill back if the app redrew the page and dropped it.
  let lastPath = "";
  const place = () => {
    const off = NOT_THE_APP.test(location.pathname);
    if (off) close();
    root.hidden = off;
    if (!host.isConnected) (document.body ?? document.documentElement).append(host);
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      drawCard();
    }
  };
  place();
  const watchPlace = setInterval(place, 1500);
  // While this tab is in view, a new position shows within about REFRESH.visibleMs (lib/watch.js).
  const watchRead = setInterval(ask, 20_000);
  document.addEventListener("visibilitychange", ask);
  start();
})();
