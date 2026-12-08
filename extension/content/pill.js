/**
 * Liqback for Phoenix: the pill on Phoenix's trading app (https://www.phoenix.trade).
 *
 * It adds one small "Liqback" pill in a corner of the page. A tap opens the extension's own panel
 * (popup.html, an extension page in a frame) above it. That is all this file does.
 *
 * What it does not do: it runs in the extension's isolated world and adds no script to the page; it
 * reads nothing from the page except the path in the address bar (to open the panel on the SOL, BTC
 * or ETH market being viewed); it listens to no keys; it never looks for a wallet, an address, a
 * cookie or anything the page has stored, and it sends nothing anywhere. The page cannot read the
 * panel: it is a frame of another origin inside a closed shadow root.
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
.pill .hide { padding: 0 11px 0 7px; color: #a8a196; font-size: 15px; border-left: 1px solid #3a3733; }
.pill button:hover, .pill .hide:hover { color: #ffffff; }
.pill button:focus-visible { outline: 2px solid #f4f1ea; outline-offset: -3px; border-radius: 999px; }
.panel { width: 394px; max-width: calc(100vw - 24px); height: min(586px, calc(100vh - 96px)); border: 1px solid #6b665e; border-radius: 14px; overflow: hidden;
  background: #1c1b19; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6); }
.panel[hidden] { display: none; }
.panel iframe { display: block; width: 100%; height: 100%; border: 0; background: #1c1b19; }
`;

  const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);

  function logo() {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("width", "20");
    svg.setAttribute("height", "20");
    svg.setAttribute("viewBox", "0 0 128 128");
    svg.setAttribute("aria-hidden", "true");
    const add = (tag, attrs) => {
      const node = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.append(node);
    };
    // The site's mark (src/lib/logo.ts): orange tile, a bar falling onto a dome.
    add("rect", { width: "128", height: "128", rx: "22", fill: "#FF4D00" });
    add("rect", { x: "56", y: "16", width: "16", height: "40", rx: "3", fill: "#FFFFFF" });
    add("path", { d: "M20 108A44 44 0 0 1 108 108Z", fill: "#FFFFFF" });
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

  const pill = el("div", { className: "pill" });
  const open = el("button", { className: "open", type: "button", title: "Liqback: what cover costs for your Phoenix position. Public Beta · Devnet · test money. Not affiliated with Phoenix." });
  open.setAttribute("aria-expanded", "false");
  open.append(logo(), el("span", { textContent: "Liqback" }), el("small", { textContent: "cover" }));
  const hide = el("button", { className: "hide", type: "button", title: "Hide until this page is reloaded", textContent: "×" });
  hide.setAttribute("aria-label", "Hide the Liqback pill until this page is reloaded");
  pill.append(open, hide);
  root.append(panel, pill);
  shadow.append(root);

  let frame = null;
  let framePath = "";

  // A tap on the page itself closes the panel; the trader is back at the trading app. This is the
  // only thing the script ever listens for on the page, and only while the panel is open.
  const onPageTap = (e) => {
    if (e.target !== host) close();
  };

  function close() {
    panel.hidden = true;
    open.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onPageTap, true);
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
    open.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onPageTap, true);
  }

  open.addEventListener("click", () => (panel.hidden ? show() : close()));
  hide.addEventListener("click", () => {
    close();
    host.remove();
    clearInterval(watch);
  });

  // Phoenix moves between its pages without reloading, so the path is checked again now and then.
  // The same check puts the pill back if the app redrew the page and dropped it.
  const place = () => {
    const off = NOT_THE_APP.test(location.pathname);
    if (off) close();
    root.hidden = off;
    if (!host.isConnected) (document.body ?? document.documentElement).append(host);
  };
  place();
  const watch = setInterval(place, 1500);
})();
