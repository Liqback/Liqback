/**
 * Liqback for Phoenix: the extension's pure logic. No DOM, no chrome.*, no network.
 *
 * Everything the extension does comes down to this file: check that a pasted string is a Solana
 * address, and build two URLs on the Liqback site from it.
 *
 *   the card  GET /embed?wallet=<Phoenix wallet>&symbol=SOL&theme=dark   (framed, read-only, no script)
 *   the link  /?wallet=<Phoenix wallet>&symbol=SOL&autostart=1           (opened in a new tab)
 *
 * Both mirror the site's own code (src/lib/cover-link.ts, src/app/embed/route.ts, src/config/embed.ts).
 * Neither ever buys: the link opens Liqback on that wallet's position with the quote on screen, and
 * the trader still taps the key there.
 */

/** The origin the extension frames and links to (the manifest's CSP also lets it frame the site's older Vercel address, which serves the same site). */
export const AIRBAG_ORIGIN = "https://liqback.fun";
/** The same origin under the product's name, for code written after the rename. */
export const SITE_ORIGIN = AIRBAG_ORIGIN;

/** The markets Liqback covers, in the order the picker shows them. */
export const SYMBOLS = Object.freeze(["SOL", "BTC", "ETH"]);
export const DEFAULT_SYMBOL = "SOL";

/** The cover windows the cover link accepts (`&window=`). */
export const WINDOWS = Object.freeze(["5m", "15m", "1h", "24h"]);

/** The card's size on the site, CSS px (EMBED.width / EMBED.height). */
export const CARD = Object.freeze({ width: 360, height: 220 });

/**
 * Whether the Liqback site lets an extension page frame the card.
 *
 * It does when /embed answers with `frame-ancestors * chrome-extension:` (next.config.ts, EMBED_CSP):
 * Chrome does not count a chrome-extension:// page under `*` alone. With the older `frame-ancestors *`
 * the frame was refused in the popup and in the panel on Phoenix alike (seen in Chromium with the
 * extension loaded, 2026-12-07); with the scheme named, the card showed (same day, that header put in
 * by a test browser).
 *
 * The switch stays so the card can be turned off again: against a site that does not send that header
 * the popup cannot see the refusal (the frame "loads" either way, onto Chrome's own error page). While
 * this is false the extension makes no frame at all and the popup says the quote is on Liqback.
 */
export const CARD_IN_EXTENSION_PAGES = true;

/** Where the saved address and market live in chrome.storage.local, and their shape's version. */
export const STORAGE_KEY = "airbag";
export const STORAGE_VERSION = 1;

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_INDEX = new Map([...B58].map((c, i) => [c, i]));

/** Base58 (Bitcoin alphabet) to bytes, or null when a character is outside the alphabet. */
export function base58Decode(text) {
  if (typeof text !== "string" || text.length === 0) return null;
  /** Little-endian base-256 digits of the number read so far. */
  const bytes = [];
  for (const ch of text) {
    let carry = B58_INDEX.get(ch);
    if (carry === undefined) return null;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  // Each leading "1" is one leading zero byte.
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1") zeros++;
  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) out[zeros + i] = bytes[bytes.length - 1 - i];
  return out;
}

/** What the trader typed or pasted, without the whitespace around it. Never longer than 64 characters. */
export function cleanWallet(raw) {
  return (typeof raw === "string" ? raw : "").trim().slice(0, 64);
}

/** A Solana address: 32 to 44 base58 characters that decode to exactly 32 bytes. The site's own rule. */
export function isSolanaAddress(raw) {
  const s = cleanWallet(raw);
  if (s.length < 32 || s.length > 44) return false;
  const bytes = base58Decode(s);
  return bytes !== null && bytes.length === 32;
}

/** "empty", "invalid" or "ok": what the popup says under the address field. */
export function walletStatus(raw) {
  const s = cleanWallet(raw);
  if (s.length === 0) return "empty";
  return isSolanaAddress(s) ? "ok" : "invalid";
}

/** SOL / BTC / ETH in any case, else null. */
export function pickSymbol(raw) {
  const s = (typeof raw === "string" ? raw : "").trim().toUpperCase();
  return SYMBOLS.includes(s) ? s : null;
}

/** 5m / 15m / 1h / 24h in any case, else null. */
export function pickWindow(raw) {
  const w = (typeof raw === "string" ? raw : "").trim().toLowerCase();
  return WINDOWS.includes(w) ? w : null;
}

/**
 * The cover card's URL for this wallet, or null when the wallet is not a Solana address
 * (the extension never frames a card it knows the site would refuse).
 */
export function embedUrl({ wallet, symbol, theme = "dark" } = {}) {
  const w = cleanWallet(wallet);
  if (!isSolanaAddress(w)) return null;
  const q = new URLSearchParams({ wallet: w, symbol: pickSymbol(symbol) ?? DEFAULT_SYMBOL });
  if (theme === "dark") q.set("theme", "dark");
  return `${AIRBAG_ORIGIN}/embed?${q.toString()}`;
}

/**
 * The cover link for this wallet, or null when the wallet is not a Solana address.
 * `autostart=1` only puts keyboard focus on Liqback's Activate key; nothing is bought by the link.
 */
export function coverLinkUrl({ wallet, symbol, window: win } = {}) {
  const w = cleanWallet(wallet);
  if (!isSolanaAddress(w)) return null;
  const q = new URLSearchParams({ wallet: w, symbol: pickSymbol(symbol) ?? DEFAULT_SYMBOL });
  q.set("autostart", "1");
  const picked = pickWindow(win);
  if (picked) q.set("window", picked);
  return `${AIRBAG_ORIGIN}/?${q.toString()}`;
}

/** The site's sandbox: a simulated position on test funds, for someone with no Phoenix position. */
export function sandboxUrl() {
  return `${AIRBAG_ORIGIN}/#protect`;
}

/** "HUBy…T1WU" for a line of text; the full address is never cut anywhere it is used. */
export function shortWallet(raw) {
  const s = cleanWallet(raw);
  return s.length <= 9 ? s : `${s.slice(0, 4)}…${s.slice(-4)}`;
}

/**
 * The market a Phoenix page is on, from its path alone: phoenix.trade serves a market at
 * `/<SYMBOL>` (`/SOL`, `/BTC`, `/ETH`). Any other page, or a market Liqback does not cover, is null.
 */
export function symbolFromPhoenixPath(pathname) {
  const first = (typeof pathname === "string" ? pathname : "").split("/").filter(Boolean)[0] ?? "";
  return /^[A-Za-z]{2,10}$/.test(first) ? pickSymbol(first) : null;
}

/**
 * What the in-page panel was opened with: `#panel` marks the panel, `path=` carries the Phoenix
 * page's path (nothing else about the page is passed in).
 */
export function parsePanelHash(hash) {
  const raw = (typeof hash === "string" ? hash : "").replace(/^#/, "");
  const q = new URLSearchParams(raw);
  return { panel: q.has("panel"), symbol: symbolFromPhoenixPath(q.get("path") ?? "") };
}

/** The hash the content script opens the panel with. */
export function panelHash(pathname) {
  const q = new URLSearchParams({ panel: "1", path: (typeof pathname === "string" ? pathname : "").slice(0, 64) });
  return `#${q.toString()}`;
}

/** What is saved: `{ v, wallet, symbol }`. Anything else that was stored is read as the defaults. */
export function readStored(raw) {
  const o = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const wallet = cleanWallet(o.wallet);
  return {
    v: STORAGE_VERSION,
    wallet: isSolanaAddress(wallet) ? wallet : "",
    symbol: pickSymbol(o.symbol) ?? DEFAULT_SYMBOL,
  };
}

/** What to save for this address and market. Only a valid address is ever stored. */
export function toStored({ wallet, symbol } = {}) {
  return readStored({ wallet, symbol });
}
