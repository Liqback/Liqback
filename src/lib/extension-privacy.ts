/**
 * The privacy policy of the "Liqback for Phoenix" browser extension (extension/), served at
 * /extension/privacy (src/app/extension/privacy/route.ts). The Chrome Web Store asks for one because the
 * extension handles a wallet address, and the extension's popup links to it.
 *
 * A plain document: no app layout, no script, no wallet. Every page under the app layout makes a devnet
 * test wallet and funds it on the first visit; a policy page must not do that to whoever reads it (a store
 * reviewer included), so it is a route handler like /embed.
 *
 * Every sentence here is checked against the extension's code by tests/extension-privacy.test.ts: what
 * extension/background.js reads, what extension/lib/watch.js and lib/airbag.js store, what
 * extension/content/pill.js reads on Phoenix, and what the site's routes do with the address
 * (src/app/api/portfolio/route.ts, src/lib/server/phoenix-positions.ts). Change the code, change this.
 */
import { REPO, SITE_URL, X_HANDLE, X_URL } from "./brand";

export const PRIVACY_PATH = "/extension/privacy";
export const PRIVACY_URL = `${SITE_URL}${PRIVACY_PATH}`;
/** The day this text last changed. */
export const PRIVACY_UPDATED = "December 8, 2026";
/** The extension version the text describes (extension/manifest.json). */
export const PRIVACY_VERSION = "0.3.0";

export const ISSUES_URL = `https://github.com/${REPO}/issues`;

export interface PrivacySection {
  id: string;
  title: string;
  /** Paragraphs and lists, as trusted HTML fragments written here (no outside text ever goes in). */
  body: string[];
}

const li = (items: string[]) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
const code = (s: string) => `<code>${s}</code>`;

export const PRIVACY_SECTIONS: readonly PrivacySection[] = Object.freeze([
  {
    id: "short",
    title: "In short",
    body: [
      li([
        "The extension keeps the Phoenix wallet address you paste, on your device.",
        `It sends that address to the Liqback site (${code("liqback.fun")}) and to no one else, to read that wallet's open Phoenix positions.`,
        "It never connects to a wallet, never asks for a private key or seed phrase, and has no code that can sign or send a transaction.",
        "Nothing is sold or shared. No ads, no analytics, no tracking.",
      ]),
    ],
  },
  {
    id: "stored",
    title: "What the extension stores, on your device",
    body: [
      `In the extension's own storage in your browser (${code("chrome.storage.local")}). It is not synced to your browser account, and the extension does not upload it anywhere.`,
      li([
        "The Phoenix wallet address you pasted, and the market you picked (SOL, BTC or ETH). Only a valid Solana address is ever saved.",
        "The last read of that wallet: its open positions (market, side, size, leverage, liquidation price and distance), the cover status of each, the estimated price of cover where there is one, and when it was read.",
        "The cards you closed on phoenix.trade, so a closed card stays closed: at most 50, each named by a position id and its entry price.",
      ]),
      "<b>Forget</b> in the popup clears the address and the stored read with it. Removing the extension deletes everything it stored.",
    ],
  },
  {
    id: "sent",
    title: "What it sends, and where",
    body: [
      `Everything goes to the Liqback site, ${code("https://liqback.fun")}, over HTTPS:`,
      li([
        `<b>The position read.</b> The address, in the URL of ${code("GET /api/portfolio?wallet=…")}: every 2 minutes in the background, about every 20 seconds while a phoenix.trade tab is in view, and when you open the popup, at most every 15 seconds; plus once, at once, when you paste a new address, and once when the browser starts or the extension is installed or updated. <b>Forget</b> sends nothing: with no address saved, nothing is read. Where the site does not answer that route, the extension reads ${code("GET /api/phoenix/position?authority=…")} and the public list of cover pools, ${code("GET /api/keeper/state")}, instead. These reads carry no cookies.`,
        `<b>The cover card.</b> While the popup is open, it shows Liqback's cover card, loaded from ${code("liqback.fun/embed")} with the address and market in its URL.`,
        "<b>Links you click.</b> <b>Cover</b>, <b>Cover this position</b> and <b>Open in Liqback</b> open the Liqback site in a new tab with the address, the market and the cover window in the URL. Nothing is bought by a link.",
      ]),
      "Nothing else leaves your device: no browsing history, no page content, no data from any other site.",
    ],
  },
  {
    id: "site",
    title: "What the Liqback site does with the address",
    body: [
      li([
        `It asks Phoenix's public API (${code("perp-api.phoenix.trade")}) for that address's open positions, which is public data anyone can read, and answers with each position's cover status. That request is how Phoenix receives the address.`,
        "It keeps the last read of an address in the server's memory for at most two minutes, then drops it, so repeated reads do not ask Phoenix again, and the content network keeps an answer for 5 seconds. It writes no record of the address to a database or a file.",
        "To limit how often one visitor can read, it counts requests per visitor for one minute, in memory, under a hash of the IP address, never the address itself.",
        "The site's host, Vercel, keeps standard request logs for a short time, as any web host does; they include the URL (and so the address) and your IP address. Liqback uses them only to run and fix the site.",
      ]),
      "Opening liqback.fun from a link is visiting the website, not the extension: the site makes a devnet test wallet in that tab's browser storage so cover can be tried with test money. The site describes this itself.",
    ],
  },
  {
    id: "phoenix",
    title: "What it reads on phoenix.trade",
    body: [
      `Its content script runs only on ${code("https://www.phoenix.trade")}. It reads one thing from the page: the path in the address bar (for example ${code("/SOL")}), to pick the market whose position to show. It does not read the page's content, the positions Phoenix draws, cookies, stored data, the keys you press or your wallet. The pill and card it draws sit in a closed shadow root that the page cannot read.`,
    ],
  },
  {
    id: "never",
    title: "What it never collects",
    body: [
      li([
        "Private keys, seed phrases or passwords. It never asks for one.",
        "Balances, signatures or transactions. It never touches a wallet.",
        "Browsing history, or anything from sites other than phoenix.trade and liqback.fun.",
        "Your name, email, location or any account. It has no sign-in.",
      ]),
    ],
  },
  {
    id: "sharing",
    title: "Sale and sharing",
    body: [
      "Nothing the extension handles is sold, rented or shared with anyone, used for advertising, or used to decide credit or lending. It is used for one thing: showing your Phoenix positions and whether a Liqback cover pool sits at their liquidation line. Besides Liqback, two parties see the address: Phoenix, as the source of the position data, and the site's host, Vercel, in its request logs (above).",
      "The use of information received through the extension adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements.",
    ],
  },
  {
    id: "beta",
    title: "Public Beta · Devnet · test money",
    body: [
      "Positions are read on Phoenix mainnet, read-only. Cover is bought on the Liqback site, on Solana devnet, with test money. No real funds move anywhere. Liqback is not affiliated with Phoenix.",
    ],
  },
  {
    id: "changes",
    title: "Changes and contact",
    body: [
      "If what the extension stores or sends changes, this page changes first, with a new date, and the extension's version goes up.",
      `Questions: open an issue at <a href="${ISSUES_URL}">github.com/${REPO}</a> or write to <a href="${X_URL}">${X_HANDLE}</a> on X.`,
    ],
  },
]);

const CSS = `@font-face{font-family:"Space Grotesk";src:url(/embed/fonts/space-grotesk.woff2) format("woff2");font-weight:500 700;font-display:swap}
@font-face{font-family:Inter;src:url(/embed/fonts/inter.woff2) format("woff2");font-weight:400 600;font-display:swap}
@font-face{font-family:"JetBrains Mono";src:url(/embed/fonts/jetbrains-mono.woff2) format("woff2");font-weight:500 700;font-display:swap}
:root{color-scheme:dark;--bone:#1C1B19;--card:#252420;--ink:#F4F1EA;--ink-2:#C8C2B6;--ink-3:#A8A196;--line:#3A3733;--orange:#FF4D00;--on-orange:#111111}
*{box-sizing:border-box}
::selection{background:var(--orange);color:var(--on-orange)}
html{background:var(--bone)}
body{margin:0;background:var(--bone);color:var(--ink);font:400 16px/1.6 Inter,ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:720px;margin:0 auto;padding:40px 20px 64px}
.brand{display:inline-flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none;font:700 18px/1 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.01em}
.beta{display:inline-block;margin:18px 0 0;font:600 12px/1 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;color:var(--ink);border:1px solid var(--orange);border-radius:999px;padding:6px 10px}
h1{font:700 34px/1.15 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.02em;margin:18px 0 8px}
.meta{color:var(--ink-3);font-size:14px;margin:0 0 8px}
.lead{color:var(--ink-2);margin:16px 0 0}
section{border-top:1px solid var(--line);margin-top:28px;padding-top:20px}
h2{font:700 21px/1.25 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;margin:0 0 10px}
p{margin:0 0 12px}
ul{margin:0 0 12px;padding-left:22px}
li{margin:0 0 8px;color:var(--ink-2)}
li b,p b{color:var(--ink)}
code{font:500 .86em/1 "JetBrains Mono",ui-monospace,monospace;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:2px 5px;overflow-wrap:anywhere}
a{color:var(--ink);text-decoration-color:var(--orange);text-underline-offset:3px}
a:hover{color:var(--orange)}
a:focus-visible{outline:2px solid var(--orange);outline-offset:2px;border-radius:2px}
footer{border-top:1px solid var(--line);margin-top:36px;padding-top:16px;color:var(--ink-3);font-size:14px}
@media (max-width:480px){h1{font-size:28px}main{padding-top:28px}}`;

const LOGO = `<svg width="28" height="28" viewBox="0 0 128 128" aria-hidden="true"><rect width="128" height="128" rx="22" fill="#FF4D00"/><path d="M88 24L104 24L104 88L56 88L56 106L24 80L56 54L56 72L88 72Z" fill="#FFFFFF"/></svg>`;

/** The whole policy as one HTML document. No script; one inline stylesheet; fonts from /embed/fonts. */
export function renderPrivacyHtml(): string {
  const sections = PRIVACY_SECTIONS.map(
    (s) => `<section id="${s.id}" aria-labelledby="${s.id}-h"><h2 id="${s.id}-h">${s.title}</h2>${s.body.map((b) => (b.startsWith("<ul>") ? b : `<p>${b}</p>`)).join("")}</section>`,
  ).join("\n");
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy policy · Liqback for Phoenix extension</title>
<meta name="description" content="What the Liqback for Phoenix browser extension stores, what it sends and to whom. Nothing is sold or shared.">
<link rel="canonical" href="${PRIVACY_URL}">
<link rel="icon" href="/icon">
<style>${CSS}</style>
</head>
<body>
<main>
<a class="brand" href="/">${LOGO}<span>Liqback</span></a>
<p class="beta">Public Beta · Devnet · test money</p>
<h1>Liqback for Phoenix: privacy policy</h1>
<p class="meta">The browser extension, version ${PRIVACY_VERSION}. Last updated ${PRIVACY_UPDATED}.</p>
<p class="lead">Liqback for Phoenix is a browser extension for Phoenix perp traders. You paste a Phoenix wallet address; it lists that wallet's open Phoenix positions, marks those with no Liqback cover pool at their liquidation line, and links to the Liqback site, where cover is bought on Solana devnet with test money. This page says what the extension keeps, what it sends, and to whom.</p>
${sections}
<footer>Liqback is not affiliated with Phoenix. <a href="/">liqback.fun</a></footer>
</main>
</body>
</html>
`;
}
