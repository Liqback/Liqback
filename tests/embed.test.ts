/**
 * F6 Cover Link + Embed: the framing headers, the cover link, the embed card's states and HTML, its
 * cache and its rate limit. No network: positions are built inline, and the one reader the cache
 * test needs is a counter handed in through the reader option.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildCustomRoute } from "next/dist/lib/build-custom-route";
import nextConfig from "../next.config";
import { EMBED } from "@/config/embed";
import { reportOnlyCsp, STATIC_SECURITY_HEADERS } from "@/config/headers";
import { SEARCH_INDEXING } from "@/config/launch";
import { coverLinkHref, linkedPositionId, linkSymbol, parseCoverLink } from "@/lib/cover-link";
import { DEFAULT_VOL } from "@/lib/engine/barrier";
import { openingPriceBps } from "@/lib/engine/model-floor";
import { CREATE_PAD_SECS } from "@/lib/engine/strikes";
import { seedMult } from "@/lib/risk/pricing";
import {
  EMBED_FOOT,
  EMBED_FOOT_QUOTE,
  embedCacheable,
  embedQuote,
  embedState,
  embedStrike,
  liqAwayWords,
  pickPosition,
  renderEmbedHtml,
  type EmbedState,
} from "@/lib/embed/card";
import { readEmbedPositions, resetEmbedCache } from "@/lib/embed/service";
import { embedLimits, resetEmbedLimits, takeEmbedSlot } from "@/lib/server/embed-limit";
import type { PositionsRead } from "@/lib/server/phoenix-positions";
import type { PerpPosition } from "@/lib/types";
import { GET as embedGET } from "@/app/embed/route";

const HUB = "HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU";

function pos(over: Partial<PerpPosition> = {}): PerpPosition {
  return {
    id: "p1",
    source: "phoenix-live",
    authority: HUB,
    symbol: "SOL",
    side: "short",
    sizeBase: 4.8,
    notionalUsd: 271,
    entryPrice: 56.73,
    markPrice: 56.53,
    oraclePrice: 56.52,
    leverage: 22,
    collateralUsd: 12.08,
    liqPrice: 57.97,
    distanceToLiqPct: 2.5,
    unrealizedPnlUsd: 0.9,
    ...over,
  };
}

const ok = (positions: PerpPosition[]): PositionsRead => ({ ok: true, positions });

afterEach(() => {
  resetEmbedCache();
  resetEmbedLimits();
});

// ---- headers ----------------------------------------------------------------------------------

type Rule = { source: string; headers: { key: string; value: string }[] };

async function headersFor(pathname: string): Promise<Record<string, string>> {
  const rules = ((await nextConfig.headers?.()) ?? []) as Rule[];
  const out: Record<string, string> = {};
  for (const r of rules) {
    const { regex } = buildCustomRoute("header", r) as { regex: string };
    // As Next applies them: every matching rule, in order, a later one overriding the same key.
    if (new RegExp(regex, "i").test(pathname)) for (const h of r.headers) out[h.key.toLowerCase()] = h.value;
  }
  return out;
}

describe("framing headers", () => {
  it("/embed may be framed from anywhere, an extension page included, and runs no script", async () => {
    const h = await headersFor("/embed");
    // Chrome does not count a chrome-extension:// page under `*`, so the scheme is named beside it.
    expect(h["content-security-policy"]).toMatch(/(^|;\s*)frame-ancestors \* chrome-extension:(;|$)/);
    expect(h["content-security-policy"]).toMatch(/script-src 'none'/);
    expect(h["x-frame-options"]).toBeUndefined();
  });

  it("every other route denies framing, the embed docs included", async () => {
    for (const p of ["/", "/earn", "/replay", "/embed/docs", "/embed/fonts/inter.woff2", "/embedx", "/api/replay", "/cover/abc", "/icon"]) {
      const h = await headersFor(p);
      expect(h["content-security-policy"], p).toBe("frame-ancestors 'none'");
      expect(h["x-frame-options"], p).toBe("DENY");
    }
  });

  it("no path matches both framing rules, so a deny can never land on /embed", async () => {
    const all = ((await nextConfig.headers?.()) ?? []) as Rule[];
    const framing = (r: Rule) => r.headers.some((h) => /^(content-security-policy|x-frame-options)$/i.test(h.key));
    // Any other rule (nosniff, the referrer policy, and P0-7's noindex while SEARCH_INDEXING is off) sets
    // no framing header, so it can never carry a deny; and nothing else rides on those rules.
    const others = all.filter((r) => !framing(r)).flatMap((r) => r.headers.map((h) => h.key));
    const robots = SEARCH_INDEXING ? [] : ["X-Robots-Tag"];
    expect([...new Set(others)].sort()).toEqual(["Referrer-Policy", "X-Content-Type-Options", ...robots]);
    const rules = all.filter(framing);
    expect(rules).toHaveLength(2);
    const [embed, rest] = rules.map((r) => new RegExp((buildCustomRoute("header", r) as { regex: string }).regex, "i"));
    for (const p of ["/embed", "/embed/", "/EMBED", "/", "/embed/docs", "/replay", "/extension/privacy"]) {
      expect(embed.test(p) && rest.test(p), p).toBe(false);
      expect(embed.test(p) || rest.test(p), p).toBe(true);
    }
  });
});

describe("security headers (review P1): nosniff, referrer policy, a report-only CSP", () => {
  const PATHS = ["/", "/earn", "/safety", "/replay", "/stats", "/embed/docs", "/cover/abc", "/api/health", "/icon", "/extension/privacy"];

  it("every response, /embed included, sends nosniff and strict-origin-when-cross-origin", async () => {
    for (const p of [...PATHS, "/embed"]) {
      const h = await headersFor(p);
      expect(h["x-content-type-options"], p).toBe("nosniff");
      expect(h["referrer-policy"], p).toBe("strict-origin-when-cross-origin");
    }
  });

  it("every route but /embed carries the report-only policy; /embed keeps its enforced one alone", async () => {
    for (const p of PATHS) {
      const ro = (await headersFor(p))["content-security-policy-report-only"];
      expect(ro, p).toBeDefined();
      for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-src 'self'", "form-action 'self'"]) expect(ro, `${p}: ${d}`).toContain(d);
      expect(ro, p).toMatch(/connect-src 'self' [^;]*https:\/\/pm-amm-devnet\.vercel\.app/);
    }
    const embed = await headersFor("/embed");
    expect(embed["content-security-policy-report-only"]).toBeUndefined();
    expect(embed["content-security-policy"]).toBe("frame-ancestors * chrome-extension:; script-src 'none'; object-src 'none'; base-uri 'none'");
  });

  it("the report-only policy names the browser RPC by origin only (https + its websocket), never its path or key", () => {
    const p = reportOnlyCsp({ rpcUrl: "https://devnet.example-rpc.test/v1/?api-key=SECRET" });
    expect(p).toContain("connect-src 'self' https://devnet.example-rpc.test wss://devnet.example-rpc.test https://pm-amm-devnet.vercel.app");
    expect(p).not.toMatch(/SECRET|api-key|\/v1/);
    expect(reportOnlyCsp({})).toContain("https://api.devnet.solana.com wss://api.devnet.solana.com");
    // A faucet override is added beside the burner kit's fixed one; junk is ignored.
    expect(reportOnlyCsp({ faucetUrl: "https://faucet.example.test/api/faucet" })).toContain("https://pm-amm-devnet.vercel.app https://faucet.example.test");
    expect(reportOnlyCsp({ rpcUrl: "not a url", faucetUrl: "javascript:alert(1)" })).toContain("connect-src 'self' https://api.devnet.solana.com wss://api.devnet.solana.com https://pm-amm-devnet.vercel.app;");
    // Eval only under `next dev`.
    expect(reportOnlyCsp({ dev: false })).toMatch(/script-src 'self' 'unsafe-inline';/);
    expect(reportOnlyCsp({ dev: true })).toMatch(/script-src 'self' 'unsafe-inline' 'unsafe-eval';/);
    expect(STATIC_SECURITY_HEADERS.map((h) => h.key)).toEqual(["X-Content-Type-Options", "Referrer-Policy"]);
  });
});

// ---- cover link ---------------------------------------------------------------------------------

describe("cover link", () => {
  it("reads wallet, symbol and autostart; only autostart=1 focuses", () => {
    expect(parseCoverLink(`?wallet=${HUB}&symbol=sol&autostart=1`)).toEqual({ wallet: HUB, symbol: "SOL", autostart: true, window: null });
    expect(parseCoverLink(`?wallet=${HUB}&autostart=true`)).toEqual({ wallet: HUB, symbol: null, autostart: false, window: null });
    expect(parseCoverLink(`?wallet=%20${HUB}%20&symbol=DOGE`)?.symbol).toBeNull();
    expect(parseCoverLink("?symbol=SOL")).toBeNull();
    expect(parseCoverLink("?wallet=")).toBeNull();
  });

  it("keeps a malformed wallet for the paste flow to refuse in its own words, at most 64 characters", () => {
    const l = parseCoverLink(`?wallet=${"x".repeat(200)}`);
    expect(l?.wallet).toHaveLength(64);
  });

  it("builds links the parser reads back", () => {
    const href = coverLinkHref({ wallet: HUB, symbol: "BTC", autostart: true }, "https://airbag.example");
    expect(href).toBe(`https://airbag.example/?wallet=${HUB}&symbol=BTC&autostart=1`);
    expect(parseCoverLink(new URL(href).search)).toEqual({ wallet: HUB, symbol: "BTC", autostart: true, window: null });
    expect(coverLinkHref({ wallet: HUB })).toBe(`/?wallet=${HUB}`);
  });

  it("carries a cover window: Replay's link opens on 1h, the window its costs are modelled on", () => {
    expect(coverLinkHref({ wallet: HUB, window: "1h" })).toBe(`/?wallet=${HUB}&window=1h`);
    expect(parseCoverLink(`?wallet=${HUB}&window=1h`)?.window).toBe("1h");
    expect(parseCoverLink(`?wallet=${HUB}&window=24H`)?.window).toBe("24h");
    for (const bad of ["2h", "", "1hour", "60"]) expect(parseCoverLink(`?wallet=${HUB}&window=${bad}`)?.window, bad).toBeNull();
    const back = parseCoverLink(new URL(coverLinkHref({ wallet: HUB, symbol: "SOL", window: "15m" }, "https://airbag.example")).search);
    expect(back).toEqual({ wallet: HUB, symbol: "SOL", autostart: false, window: "15m" });
  });

  it("picks the first position of the linked symbol, else leaves the choice to the view", () => {
    const list = [pos({ id: "a", symbol: "BTC" }), pos({ id: "b", symbol: "SOL" }), pos({ id: "c", symbol: "SOL" })];
    expect(linkedPositionId(list, "SOL")).toBe("b");
    expect(linkedPositionId(list, "ETH")).toBeNull();
    expect(linkedPositionId(list, null)).toBeNull();
    expect(linkSymbol(" eth ")).toBe("ETH");
    expect(linkSymbol("SOL-PERP")).toBeNull();
  });
});

// ---- the card's quote ------------------------------------------------------------------------------

describe("embed estimate", () => {
  it("strikes half a percent before liquidation, on the grid, on the safe side", () => {
    expect(embedStrike("SOL", "short", 57.97)).toBe(57.68); // 57.68015 rounded down for a short
    expect(embedStrike("SOL", "long", 100)).toBe(100.5);
    expect(embedStrike("BTC", "long", 40_000.4)).toBe(40_201); // ceil for a long
  });

  it("prices 100% of the margin at a new live pool's opening price over 1h, fee grossed up", () => {
    const p = pos();
    const q = embedQuote(p)!;
    const price =
      openingPriceBps({
        dir: "DN",
        tick: { mark: p.markPrice, oracle: p.oraclePrice },
        strike: 57.68,
        sigma: DEFAULT_VOL.SOL,
        secs: EMBED.windowSecs + CREATE_PAD_SECS,
        mult: seedMult(false),
      }) / 10_000;
    expect(q.strike).toBe(57.68);
    expect(q.pricePerDollar).toBe(price);
    expect(q.payoutUsdc).toBe(12.08);
    expect(q.premiumUsdc).toBe(Math.ceil(((12.08 * price) / 0.98) * 100) / 100);
    expect(q.capped).toBe(false);
  });

  it("caps the payout at the per-policy limit", () => {
    const q = embedQuote(pos({ collateralUsd: 2_000 }))!;
    expect(q.payoutUsdc).toBe(EMBED.maxPayoutUsdc);
    expect(q.capped).toBe(true);
  });

  it("sizes cross-margin cover on this position's loss to liquidation, never the account's collateral", () => {
    const p = pos({ marginShared: 3, collateralUsd: 394_000, sizeBase: 2, markPrice: 56.53, liqPrice: 57.97 });
    const q = embedQuote(p)!;
    expect(q.payoutUsdc).toBeCloseTo(2 * (57.97 - 56.53), 2);
  });

  it("picks the linked symbol, nearest liquidation first", () => {
    const list = [
      pos({ id: "far", liqPrice: 60, markPrice: 56 }),
      pos({ id: "near", liqPrice: 57, markPrice: 56 }),
      pos({ id: "btc", symbol: "BTC", liqPrice: 44_000, markPrice: 43_500 }),
    ];
    expect(pickPosition(list, "SOL")?.id).toBe("near");
    expect(pickPosition(list, "BTC")?.id).toBe("btc");
    expect(pickPosition(list, "ETH")).toBeNull();
  });
});

// ---- the card's states -----------------------------------------------------------------------------

describe("embed states", () => {
  it("a quote, with the other positions counted", () => {
    const s = embedState(HUB, "SOL", ok([pos(), pos({ id: "x", symbol: "BTC" })]));
    expect(s.kind).toBe("quote");
    if (s.kind === "quote") expect(s.others).toBe(1);
  });

  it("calm empty states: no account, nothing open, nothing of that symbol", () => {
    expect(embedState(HUB, null, { ok: true, positions: [], noAccount: true }).kind).toBe("no-account");
    expect(embedState(HUB, null, ok([])).kind).toBe("no-position");
    expect(embedState(HUB, "ETH", ok([pos()]))).toEqual({ kind: "no-position", wallet: HUB, symbol: "ETH" });
  });

  it('liquidationPrice "-1" (null) is its own calm state, not a quote', () => {
    const s = embedState(HUB, "SOL", ok([pos({ liqPrice: null, distanceToLiqPct: null })]));
    expect(s.kind).toBe("no-liq");
  });

  it("too far for liquidation cover, or too close to strike before it", () => {
    expect(embedState(HUB, "SOL", ok([pos({ liqPrice: 80 })]))).toMatchObject({ kind: "out-of-range", reason: "far" });
    expect(embedState(HUB, "SOL", ok([pos({ liqPrice: 56.7 })]))).toMatchObject({ kind: "out-of-range", reason: "close" });
    expect(liqAwayWords(1546.2)).toBe("liq >100% away");
    expect(liqAwayWords(2.46)).toBe("liq 2.5% away");
  });

  it("Phoenix busy or down: a wait, never cached", () => {
    const busy = embedState(HUB, null, { ok: false, busy: true, retryAfterSecs: 400 });
    expect(busy).toEqual({ kind: "busy", wallet: HUB, retryAfterSecs: 60 });
    expect(embedState(HUB, null, { ok: false, busy: true }).kind).toBe("busy");
    const down = embedState(HUB, null, { ok: false, busy: false });
    expect(down.kind).toBe("unavailable");
    expect(embedCacheable(busy)).toBe(false);
    expect(embedCacheable(down)).toBe(false);
    expect(embedCacheable({ kind: "rate-limited", retryAfterSecs: 5 })).toBe(false);
    expect(embedCacheable(embedState(HUB, null, ok([])))).toBe(true);
  });
});

// ---- the card's HTML -------------------------------------------------------------------------------

const ALL_STATES: EmbedState[] = [
  embedState(HUB, "SOL", ok([pos()])),
  embedState(HUB, "SOL", ok([pos({ liqPrice: null })])),
  embedState(HUB, "SOL", ok([pos({ liqPrice: 80 })])),
  embedState(HUB, "SOL", ok([pos({ liqPrice: 56.7 })])),
  embedState(HUB, "ETH", ok([])),
  { kind: "no-account", wallet: HUB },
  { kind: "invalid" },
  { kind: "busy", wallet: HUB, retryAfterSecs: 12 },
  { kind: "rate-limited", retryAfterSecs: 9 },
  { kind: "unavailable", wallet: HUB },
];

describe("embed HTML", () => {
  it("every state: no script, the release label, a new-tab button, nothing called a demo", () => {
    for (const s of ALL_STATES) {
      for (const theme of ["light", "dark"] as const) {
        const html = renderEmbedHtml(s, { theme });
        expect(html, s.kind).not.toMatch(/<script|javascript:|\son[a-z]+=|localStorage/i);
        expect(html, s.kind).toContain("Public Beta · Devnet");
        expect(html, s.kind).toMatch(/<a class="cta" data-part="embed-cta" href="[^"]+" target="_blank" rel="noopener">/);
        expect(html, s.kind).not.toMatch(/\bdemo\b/i);
        expect(html.includes('data-theme="dark"'), s.kind).toBe(theme === "dark");
      }
    }
  });

  it("the quote reads as an estimate, and its button opens the cover link with autostart", () => {
    const s = embedState(HUB, "SOL", ok([pos()]));
    const html = renderEmbedHtml(s);
    expect(html).toContain(EMBED_FOOT_QUOTE);
    expect(html).toContain(">ESTIMATE<");
    expect(html).toMatch(/Cover this for <b class="mono">\$\d+\.\d\d<\/b> → pays up to <b class="mono pay">\$12\.08<\/b> <span class="win">\(1h window\)<\/span>/);
    expect(html).toContain(`href="/?wallet=${HUB}&amp;symbol=SOL&amp;autostart=1"`);
    expect(html).toContain("Get cover on Liqback");
    expect(html).not.toMatch(/would have saved/i);
  });

  it("empty states say why and never show an estimate", () => {
    for (const s of ALL_STATES.filter((x) => x.kind !== "quote")) {
      const html = renderEmbedHtml(s);
      expect(html, s.kind).toContain('data-part="embed-empty"');
      expect(html, s.kind).toContain(EMBED_FOOT);
      expect(html, s.kind).not.toContain("ESTIMATE");
      expect(html, s.kind).not.toMatch(/autostart/);
    }
  });

  it("waits reload themselves; nothing else does", () => {
    expect(renderEmbedHtml({ kind: "busy", wallet: HUB, retryAfterSecs: 12 })).toContain('<meta http-equiv="refresh" content="12">');
    expect(renderEmbedHtml({ kind: "unavailable", wallet: HUB })).toContain('content="30"');
    expect(renderEmbedHtml(embedState(HUB, "SOL", ok([pos()])))).not.toContain("http-equiv");
  });

  it("escapes what it is given", () => {
    const html = renderEmbedHtml({ kind: "no-position", wallet: `"><img src=x>`, symbol: null });
    expect(html).not.toContain("<img");
    expect(html).toContain("&quot;&gt;&lt;i"); // shortened, and escaped
  });
});

// ---- route, cache, limit ---------------------------------------------------------------------------

describe("embed route", () => {
  it("refuses a bad wallet calmly, before any Phoenix read", async () => {
    for (const w of ["nope", "<script>alert(1)</script>", HUB.slice(0, 31), `${HUB}zz`, ""]) {
      const res = await embedGET(new Request(`http://localhost/embed?wallet=${encodeURIComponent(w)}`));
      const body = await res.text();
      expect(res.status, w).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe(`public, max-age=0, s-maxage=${EMBED.cacheSecs}`);
      expect(body, w).toContain('data-state="invalid"');
      expect(body, w).not.toContain("<script");
    }
  });

  it("holds each wallet's read for 30 s and asks Phoenix once for concurrent loads", async () => {
    let reads = 0;
    let now = 1_000_000;
    const read = async () => {
      reads += 1;
      return ok([pos()]);
    };
    const clock = () => now;
    await Promise.all([1, 2, 3].map(() => readEmbedPositions(HUB, { read, now: clock })));
    expect(reads).toBe(1);
    now += (EMBED.cacheSecs - 1) * 1000;
    await readEmbedPositions(HUB, { read, now: clock });
    expect(reads).toBe(1);
    now += 2000;
    await readEmbedPositions(HUB, { read, now: clock });
    expect(reads).toBe(2);
  });

  it("does not keep a refusal, and turns a thrown read into 'unavailable'", async () => {
    let reads = 0;
    const busy = async (): Promise<PositionsRead> => {
      reads += 1;
      return { ok: false, busy: true };
    };
    await readEmbedPositions(HUB, { read: busy });
    await readEmbedPositions(HUB, { read: busy });
    expect(reads).toBe(2);
    const thrown = await readEmbedPositions("other", { read: async () => Promise.reject(new Error("boom")) });
    expect(thrown).toEqual({ ok: false, busy: false });
  });

  it("allows 30 uncached loads a minute per visitor, then a wait; the operator is not capped", () => {
    const visitor = { ipKey: "abc", operator: false };
    for (let i = 0; i < EMBED.perIpPerMinute; i++) expect(takeEmbedSlot(visitor, 1000).ok).toBe(true);
    const r = takeEmbedSlot(visitor, 1000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryAfter).toBeGreaterThan(0);
    expect(takeEmbedSlot(visitor, 1061).ok).toBe(true);
    expect(embedLimits({ ipKey: "x", operator: true })).toEqual([]);
    expect(embedLimits({ ipKey: "x", operator: true }, 30, true)).toEqual([]);
  });

  it("L7: every visitor together gets EMBED.allPerMinute reads that reach Phoenix; rotating addresses cannot add more", () => {
    resetEmbedLimits();
    for (let i = 0; i < EMBED.allPerMinute; i++) expect(takeEmbedSlot({ ipKey: `ip${i}`, operator: false }, 2000).ok).toBe(true);
    const r = takeEmbedSlot({ ipKey: "a-new-address", operator: false }, 2000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryAfter).toBeGreaterThan(0);
    // An answer already in hand (no Phoenix read) is not held to the shared bucket, only to the visitor's own.
    expect(takeEmbedSlot({ ipKey: "a-new-address", operator: false }, 2000, { upstream: false }).ok).toBe(true);
    // The operator is not capped; the minute passes.
    expect(takeEmbedSlot({ ipKey: "op", operator: true }, 2000).ok).toBe(true);
    expect(takeEmbedSlot({ ipKey: "a-new-address", operator: false }, 2061).ok).toBe(true);
    expect(EMBED.allPerMinute).toBeLessThanOrEqual(60);
    resetEmbedLimits();
  });

  it("the route answers 429 with a calm card and Retry-After when a visitor is over the limit", async () => {
    const req = () => new Request(`http://localhost/embed?wallet=${HUB}`, { headers: { "x-forwarded-for": "203.0.113.78" } });
    const now = Math.floor(Date.now() / 1000);
    const caller = { ipKey: "", operator: false };
    // Fill the visitor's minute through the limiter itself, with the key the route derives.
    const { callerFromRequest } = await import("@/lib/server/request");
    caller.ipKey = callerFromRequest(req()).ipKey;
    for (let i = 0; i < EMBED.perIpPerMinute; i++) takeEmbedSlot(caller, now);
    const res = await embedGET(req());
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain('data-state="rate-limited"');
  });
});

// ---- the embed bundle ----------------------------------------------------------------------------

describe("embed bundle", () => {
  it("the card's code never touches wallets or browser storage, and is not client code", () => {
    const files = [
      "src/app/embed/route.ts",
      "src/app/embed/fonts/[face]/route.ts",
      "src/lib/embed/card.ts",
      "src/lib/embed/service.ts",
      "src/lib/server/embed-limit.ts",
      "src/lib/cover-link.ts",
      "src/config/embed.ts",
    ];
    for (const f of files) {
      const src = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
      expect(src, f).not.toMatch(/localStorage|sessionStorage|use client|Keypair|useBurnerWallet|app-context|signTransaction/);
    }
  });
});
