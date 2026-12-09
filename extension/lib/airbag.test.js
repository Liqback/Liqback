import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AIRBAG_ORIGIN,
  CARD,
  CARD_IN_EXTENSION_PAGES,
  STORAGE_KEY,
  base58Decode,
  cleanWallet,
  coverLinkUrl,
  embedUrl,
  isSolanaAddress,
  panelHash,
  parsePanelHash,
  pickSymbol,
  pickWindow,
  readStored,
  sandboxUrl,
  shortWallet,
  symbolFromPhoenixPath,
  toStored,
  walletStatus,
} from "./airbag.js";

const here = dirname(fileURLToPath(import.meta.url));
const ext = (...p) => join(here, "..", ...p);
const read = (...p) => readFileSync(ext(...p), "utf8");

// A public Phoenix mainnet wallet the site itself lists (src/config/replayExamples.ts).
const WALLET = "HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

describe("address validation", () => {
  it("decodes base58 to bytes, leading 1s as zero bytes", () => {
    expect([...base58Decode("2g")]).toEqual([0x61]);
    expect([...base58Decode("StV1DL6CwTryKyV")]).toEqual([...new TextEncoder().encode("hello world")]);
    expect([...base58Decode("112g")]).toEqual([0, 0, 0x61]);
    expect(base58Decode("0OIl")).toBeNull();
    expect(base58Decode("")).toBeNull();
    expect(base58Decode(undefined)).toBeNull();
  });

  it("accepts 32-byte addresses and nothing else", () => {
    expect(isSolanaAddress(WALLET)).toBe(true);
    expect(isSolanaAddress(`  ${WALLET}\n`)).toBe(true);
    expect(isSolanaAddress(SYSTEM_PROGRAM)).toBe(true);
    expect(base58Decode(WALLET)).toHaveLength(32);

    expect(isSolanaAddress("")).toBe(false);
    expect(isSolanaAddress(null)).toBe(false);
    expect(isSolanaAddress(WALLET.slice(0, 31))).toBe(false);
    expect(isSolanaAddress(`${WALLET}1`)).toBe(false); // 45 characters
    expect(isSolanaAddress(WALLET.replace("H", "0"))).toBe(false); // not base58
    expect(isSolanaAddress("1".repeat(33))).toBe(false); // 33 bytes
    expect(isSolanaAddress("z".repeat(44))).toBe(false); // base58, but more than 32 bytes
    expect(isSolanaAddress("0x52908400098527886E0F7030069857D2E4169EE7")).toBe(false);
    expect(isSolanaAddress(`https://solscan.io/account/${WALLET}`)).toBe(false);
  });

  it("names the field's state", () => {
    expect(walletStatus("   ")).toBe("empty");
    expect(walletStatus("abc")).toBe("invalid");
    expect(walletStatus(WALLET)).toBe("ok");
    expect(cleanWallet(` ${"x".repeat(80)} `)).toHaveLength(64);
    expect(shortWallet(WALLET)).toBe("HUBy…T1WU");
  });
});

describe("the two URLs", () => {
  it("builds the card URL the site's /embed route reads", () => {
    expect(embedUrl({ wallet: WALLET, symbol: "SOL" })).toBe(`${AIRBAG_ORIGIN}/embed?wallet=${WALLET}&symbol=SOL&theme=dark`);
    expect(embedUrl({ wallet: WALLET, symbol: "btc", theme: "light" })).toBe(`${AIRBAG_ORIGIN}/embed?wallet=${WALLET}&symbol=BTC`);
    expect(embedUrl({ wallet: ` ${WALLET} `, symbol: "DOGE" })).toBe(`${AIRBAG_ORIGIN}/embed?wallet=${WALLET}&symbol=SOL&theme=dark`);
  });

  it("builds the cover link the site's parseCoverLink reads", () => {
    expect(coverLinkUrl({ wallet: WALLET, symbol: "ETH" })).toBe(`${AIRBAG_ORIGIN}/?wallet=${WALLET}&symbol=ETH&autostart=1`);
    expect(coverLinkUrl({ wallet: WALLET, symbol: "SOL", window: "1H" })).toBe(`${AIRBAG_ORIGIN}/?wallet=${WALLET}&symbol=SOL&autostart=1&window=1h`);
    expect(coverLinkUrl({ wallet: WALLET, symbol: "SOL", window: "2h" })).toBe(`${AIRBAG_ORIGIN}/?wallet=${WALLET}&symbol=SOL&autostart=1`);
    const q = new URL(coverLinkUrl({ wallet: WALLET, symbol: "SOL" })).searchParams;
    expect([...q.keys()]).toEqual(["wallet", "symbol", "autostart"]);
  });

  it("builds no URL for anything that is not an address", () => {
    for (const bad of ["", "abc", `${WALLET}&symbol=BTC`, `${WALLET}#x`, "javascript:alert(1)", `"><script>`, null, undefined, 42]) {
      expect(embedUrl({ wallet: bad, symbol: "SOL" })).toBeNull();
      expect(coverLinkUrl({ wallet: bad, symbol: "SOL" })).toBeNull();
    }
    expect(embedUrl()).toBeNull();
    expect(coverLinkUrl()).toBeNull();
  });

  it("only ever points at the Liqback origin, over https", () => {
    const urls = [embedUrl({ wallet: WALLET, symbol: "SOL" }), coverLinkUrl({ wallet: WALLET, symbol: "BTC", window: "24h" }), sandboxUrl()];
    for (const u of urls) {
      const parsed = new URL(u);
      expect(parsed.origin).toBe("https://liqback.fun");
      expect(parsed.username + parsed.password).toBe("");
    }
    expect(sandboxUrl()).toBe(`${AIRBAG_ORIGIN}/#protect`);
  });

  it("picks symbols and windows the way the site does", () => {
    expect(pickSymbol(" sol ")).toBe("SOL");
    expect(pickSymbol("TSLA")).toBeNull();
    expect(pickSymbol(undefined)).toBeNull();
    expect(pickWindow("15M")).toBe("15m");
    expect(pickWindow("1d")).toBeNull();
  });
});

describe("the Phoenix page's market", () => {
  it("reads SOL, BTC or ETH from the path, and nothing from any other page", () => {
    expect(symbolFromPhoenixPath("/SOL")).toBe("SOL");
    expect(symbolFromPhoenixPath("/btc/")).toBe("BTC");
    expect(symbolFromPhoenixPath("/ETH/anything")).toBe("ETH");
    expect(symbolFromPhoenixPath("/")).toBeNull();
    expect(symbolFromPhoenixPath("/TSLA")).toBeNull();
    expect(symbolFromPhoenixPath("/leaderboard")).toBeNull();
    expect(symbolFromPhoenixPath(undefined)).toBeNull();
  });

  it("round-trips the panel hash", () => {
    expect(parsePanelHash(panelHash("/BTC"))).toEqual({ panel: true, symbol: "BTC" });
    expect(parsePanelHash(panelHash("/markets"))).toEqual({ panel: true, symbol: null });
    expect(parsePanelHash("")).toEqual({ panel: false, symbol: null });
    expect(parsePanelHash("#path=%2FSOL")).toEqual({ panel: false, symbol: "SOL" });
  });
});

describe("what is stored", () => {
  it("saves a valid address and a market, and nothing else", () => {
    expect(STORAGE_KEY).toBe("airbag");
    expect(toStored({ wallet: ` ${WALLET} `, symbol: "eth" })).toEqual({ v: 1, wallet: WALLET, symbol: "ETH" });
    expect(toStored({ wallet: "not an address", symbol: "SOL" })).toEqual({ v: 1, wallet: "", symbol: "SOL" });
    expect(Object.keys(toStored({ wallet: WALLET, symbol: "SOL", secret: "x" }))).toEqual(["v", "wallet", "symbol"]);
  });

  it("reads anything unexpected as the defaults", () => {
    const blank = { v: 1, wallet: "", symbol: "SOL" };
    for (const raw of [undefined, null, "x", 7, [], {}, { wallet: 5, symbol: [] }, { wallet: "abc", symbol: "DOGE" }]) {
      expect(readStored(raw)).toEqual(blank);
    }
    expect(readStored({ v: 99, wallet: WALLET, symbol: "BTC" })).toEqual({ v: 1, wallet: WALLET, symbol: "BTC" });
  });
});

describe("the shipped files keep the promises in the README", () => {
  const manifest = JSON.parse(read("manifest.json"));
  const shipped = ["popup.html", "popup.css", "popup.js", "content/pill.js", "background.js", "lib/airbag.js", "lib/watch.js"].map((f) => [f, read(f)]);

  it("asks for storage, alarms, the Liqback origin and Phoenix's app, nothing more", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(["storage", "alarms"]);
    // The service worker's two reads (lib/watch.js); Phoenix's app is reached by the content script's match only.
    expect(manifest.host_permissions).toEqual(["https://liqback.fun/*"]);
    expect(manifest.optional_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.background).toEqual({ service_worker: "background.js", type: "module" });
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.content_scripts).toHaveLength(1);
    expect(manifest.content_scripts[0].matches).toEqual(["https://www.phoenix.trade/*"]);
    expect(manifest.content_scripts[0].world).toBeUndefined(); // the isolated world, never the page's own
    expect(manifest.content_scripts[0].all_frames ?? false).toBe(false);
    for (const war of manifest.web_accessible_resources) expect(war.matches).toEqual(["https://www.phoenix.trade/*"]);
    // The panel only (it is framed on Phoenix). No script is web-accessible: the content script imports none.
    expect(manifest.web_accessible_resources.flatMap((w) => w.resources)).toEqual(["popup.html"]);
    expect(manifest.author).toBe("Liqback contributors");
    expect(manifest.description.length).toBeLessThanOrEqual(132);
  });

  it("lets extension pages frame Liqback and reach no other network address", () => {
    const csp = manifest.content_security_policy.extension_pages;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("connect-src https://liqback.fun;");
    // The site's own domain, and its older Vercel address (the same site), and no other host.
    expect(csp).toContain("frame-src https://liqback.fun https://liqback.vercel.app;");
    expect(AIRBAG_ORIGIN).toBe("https://liqback.fun");
    expect(csp).not.toMatch(/unsafe|https?:\/\/(?!(liqback\.fun|liqback\.vercel\.app)[;\s])|\*/);
  });

  it("every file the manifest names exists", () => {
    const named = [
      manifest.action.default_popup,
      ...Object.values(manifest.icons),
      ...Object.values(manifest.action.default_icon),
      manifest.background.service_worker,
      ...manifest.content_scripts.flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
      ...manifest.web_accessible_resources.flatMap((w) => w.resources),
    ];
    for (const f of named) expect(() => readFileSync(ext(f))).not.toThrow();
  });

  it("never touches a wallet or the page's own context, and reads the network in one place", () => {
    const banned = /window\.solana|solflare|phantom|backpack|signTransaction|signMessage|signAllTransactions|\.cookie|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|sendBeacon|EventSource|eval\(|new Function|importScripts|chrome\.scripting|chrome\.tabs|chrome\.cookies|chrome\.webRequest|innerHTML|outerHTML|insertAdjacentHTML|document\.write/;
    for (const [name, text] of shipped) expect(text, name).not.toMatch(banned);
    // One fetch, in the service worker, without cookies, and only on the three URLs lib/watch.js builds.
    for (const [name, text] of shipped) if (name !== "background.js") expect(text, name).not.toMatch(/fetch\(/);
    const bg = read("background.js");
    expect(bg.match(/fetch\(/g)).toHaveLength(1);
    expect(bg).toContain('credentials: "omit"');
    expect([...bg.matchAll(/getJson\(([a-zA-Z]+)\(/g)].map((m) => m[1]).sort()).toEqual(["poolsUrl", "portfolioUrl", "positionsUrl"]);
    expect(bg).toMatch(/sender\.id !== chrome\.runtime\.id/);
    // The content script adds no <script> to the page, listens to no keys, and reads the page's path only.
    const pill = read("content/pill.js");
    expect(pill).not.toMatch(/createElement\(\s*["']script["']\s*\)/);
    expect(pill).not.toMatch(/key(down|up|press)|querySelector|getElementsBy|innerText|textContent\s*\)|postMessage|document\.title|\.value\b/);
    expect([...pill.matchAll(/document\.addEventListener\("(\w+)"/g)].map((m) => m[1]).sort()).toEqual(["pointerdown", "visibilitychange"]);
    expect(new Set([...pill.matchAll(/location\.(\w+)/g)].map((m) => m[1]))).toEqual(new Set(["pathname"]));
    // It imports nothing: its card comes from the service worker by message (lib/watch.js cardView).
    expect(pill).not.toMatch(/\bimport\s*\(|\bimport\s+[{*\w]/);
    expect([...pill.matchAll(/getURL\("([^"]+)"\)/g)].map((m) => m[1])).toEqual(["popup.html"]);
    expect([...pill.matchAll(/type: "(liqback-[a-z]+)"/g)].map((m) => m[1]).sort()).toEqual(["liqback-card", "liqback-dismiss"]);
  });

  it("names no other host anywhere", () => {
    const allowed = new Set(["liqback.fun", "liqback.vercel.app", "www.phoenix.trade", "www.w3.org"]);
    for (const [name, text] of [...shipped, ["manifest.json", JSON.stringify(manifest)]]) {
      for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) expect(allowed.has(m[1].toLowerCase()), `${name}: ${m[0]}`).toBe(true);
    }
  });

  it("frames the card at the site's size, and says what the site's rules require", () => {
    expect(CARD).toEqual({ width: 360, height: 220 });
    const html = read("popup.html");
    expect(html).toContain("Public Beta · Devnet · test money");
    expect(html).toMatch(/not affiliated with Phoenix/i);
    expect(html).toMatch(/estimate/i);
    expect(html).toMatch(/final quote/i);
    const words = /\b(tokens?|airdrops?|rewards?|instant(ly)?|guarantee[ds]?|risk-free|insur(ance|ed|er)|money is safe)\b/i;
    for (const [name, text] of [...shipped, ["README.md", read("README.md")], ["manifest.json", JSON.stringify(manifest)]]) {
      expect(text, name).not.toMatch(words);
    }
  });

  it("frames the card behind one switch, and has words for both cases", () => {
    // On since the site's /embed policy names extension pages (README, "The live card").
    expect(CARD_IN_EXTENSION_PAGES).toBe(true);
    const js = read("popup.js");
    // One place makes the frame, and the switch is read before it.
    expect(js.match(/createElement\("iframe"\)/g)).toHaveLength(1);
    expect(js.indexOf("if (!CARD_IN_EXTENSION_PAGES) {")).toBeGreaterThan(-1);
    expect(js.indexOf("if (!CARD_IN_EXTENSION_PAGES) {")).toBeLessThan(js.indexOf('createElement("iframe")'));
    const html = read("popup.html");
    expect(html).toContain('id="note-on-airbag"');
    expect(html).toMatch(/class="[^"]*\bno-card\b/);
    expect(html).toMatch(/class="[^"]*\bwith-card\b/);
  });
});
