/**
 * The venue layer (MULTI_VENUE): Phoenix behind the Venue interface, Hyperliquid read-only from recorded answers of
 * its public info API (tests/fixtures/hyperliquid, recorded 2026-12-08), venue-tagged pool names that the readers
 * deployed today ignore, and the trade-candle check for a Hyperliquid pool.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HYPERLIQUID_COVER_HOLD, HYPERLIQUID_LABEL, VENUES } from "../src/config/venues";
import { decodeTouchMemo, encodeTouchMemo } from "../src/lib/engine/proof";
import { decodeMarketName, encodeMarketName } from "../src/lib/market-name";
import type { PerpPosition } from "../src/lib/types";
import { expectedOutcomeFromTrades, HL_TRADE_BAND_REL } from "../src/lib/venues/hyperliquid-check";
import {
  computeHlLiq,
  fetchHlCandles,
  HL_BACKOFF_DEFAULT_SECS,
  HL_BACKOFF_MAX_SECS,
  hlBackoffSecs,
  hlLiqRead,
  parseCandles,
  parseClearinghouse,
  parseMarkets,
  parseTicks,
  readHyperliquidPositions,
  resetHlBackoff,
  type HlClearinghouseState,
  type HlMetaAndAssetCtxs,
} from "../src/lib/venues/hyperliquid";
import { getVenue, hyperliquidVenue, phoenixVenue } from "../src/lib/venues/index";
import { isEvmAddress, positionsUrl, positionVenue, receiptSource, VENUE_META, venueOfAccount, venuesOn } from "../src/lib/venues/meta";
import { decodeVenueMarketName, encodeVenueMarketName, poolVenueName, VENUE_PREFIX } from "../src/lib/venues/pool-name";
import { liqRead } from "../src/lib/venues/types";
import { saleVenue } from "../src/lib/venues/hl-sale";

const fx = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, "fixtures", "hyperliquid", name), "utf8")) as T;
type Recorded = { user: string; response: HlClearinghouseState };

const META = fx<{ response: HlMetaAndAssetCtxs }>("meta-and-asset-ctxs.json").response;
const MARKETS = parseMarkets(META);
const ISOLATED = fx<Recorded>("clearinghouse-isolated.json");
const ISOLATED_TWO = fx<Recorded>("clearinghouse-isolated-two.json");
const CROSS = fx<Recorded>("clearinghouse-cross.json");
const NO_LIQ = fx<Recorded>("clearinghouse-cross-no-liq.json");
const EMPTY = fx<Recorded>("clearinghouse-empty.json");
const ACCOUNTS = [ISOLATED, ISOLATED_TWO, CROSS, NO_LIQ, EMPTY];

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  resetHlBackoff();
});

describe("the switch", () => {
  it("Hyperliquid stays off: the paste flow offers Phoenix only and the registry hands out Phoenix only", () => {
    expect(VENUES.HYPERLIQUID_ENABLED).toBe(false);
    expect(venuesOn()).toEqual(["phoenix"]);
    expect(getVenue("phoenix")).toBe(phoenixVenue);
    expect(getVenue("hyperliquid")).toBeNull();
    expect(getVenue("hyperliquid", { HYPERLIQUID_ENABLED: true })).toBe(hyperliquidVenue);
  });

  it("with it off, a 0x address is no venue's; with it on, it is Hyperliquid's", () => {
    const hl = ISOLATED.user;
    expect(venueOfAccount(hl)).toBeNull();
    expect(venueOfAccount(hl, ["phoenix", "hyperliquid"])).toBe("hyperliquid");
    expect(venueOfAccount("CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5", ["phoenix", "hyperliquid"])).toBe("phoenix");
    expect(isEvmAddress(hl)).toBe(true);
    expect(isEvmAddress(hl.toUpperCase().replace("0X", "0x"))).toBe(true);
    expect(isEvmAddress(hl.slice(0, -1))).toBe(false);
    expect(isEvmAddress("CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5")).toBe(false);
  });

  it("the page reads Phoenix where it always did, and Hyperliquid on its own route", () => {
    expect(positionsUrl("phoenix", "abc")).toBe("/api/phoenix/position?authority=abc");
    expect(positionsUrl("hyperliquid", "0xab")).toBe("/api/venues/hyperliquid/position?user=0xab");
  });

  it("the Hyperliquid route answers 404 while the switch is off", async () => {
    const { GET } = await import("../src/app/api/venues/hyperliquid/position/route");
    globalThis.fetch = vi.fn(async () => {
      throw new Error("must not be called");
    }) as typeof fetch;
    const res = await GET(new Request(`http://x/api/venues/hyperliquid/position?user=${ISOLATED.user}`));
    expect(res.status).toBe(404);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("a cover receipt can only record a Phoenix or simulated position", () => {
    expect(receiptSource("phoenix-live")).toBe("phoenix-live");
    expect(receiptSource("simulated")).toBe("simulated");
    expect(() => receiptSource("hyperliquid-live")).toThrow(/not sold/);
    expect(positionVenue({})).toBe("phoenix");
    expect(positionVenue({ venue: "hyperliquid" })).toBe("hyperliquid");
  });
});

describe("pool names with a venue", () => {
  const base = { symbol: "SOL" as const, dir: "DN" as const, strike: 56.21, endTs: 1796778000, demo: false };

  it("a Phoenix pool keeps its name, and decodes as it always did", () => {
    const name = encodeVenueMarketName({ ...base, venue: "phoenix" });
    expect(name).toBe(encodeMarketName(base));
    expect(name).toBe("ABG:SOL:DN:56.2100:1796778000");
    expect(decodeVenueMarketName(name)).toEqual({ ...decodeMarketName(name), venue: "phoenix" });
    expect(decodeVenueMarketName("ABG:SOL:DN:55.4000:1796509040:D")).toEqual({ ...base, strike: 55.4, endTs: 1796509040, demo: true, venue: "phoenix" });
    expect(poolVenueName(name)).toBe("Phoenix");
  });

  it("a Hyperliquid pool carries its venue in the prefix, and every reader deployed today ignores it", () => {
    const name = encodeVenueMarketName({ ...base, venue: "hyperliquid" });
    expect(name).toBe("ABG-HL:SOL:DN:56.2100:1796778000");
    expect(VENUE_PREFIX.hyperliquid).toBe("ABG-HL");
    expect(decodeVenueMarketName(name)).toEqual({ ...base, venue: "hyperliquid" });
    expect(poolVenueName(name)).toBe("Hyperliquid");
    // The keeper's discover, resolver and verifier, /proof and /safety all go through decodeMarketName or "ABG:".
    expect(decodeMarketName(name)).toBeNull();
    expect(name.startsWith("ABG:")).toBe(false);
    const demo = encodeVenueMarketName({ ...base, demo: true, venue: "hyperliquid" });
    expect(decodeVenueMarketName(demo)?.demo).toBe(true);
    expect(new TextEncoder().encode(encodeVenueMarketName({ ...base, symbol: "BTC", strike: 123456.1234, demo: true, venue: "hyperliquid" })).length).toBeLessThanOrEqual(64);
  });

  it("names that are no venue's do not decode", () => {
    for (const bad of ["ABG-XX:SOL:DN:56.2100:1796778000", "ABGHL:SOL:DN:56.2100:1796778000", "ABG-HL:SOL:DN:56.21:1796778000", "ABG-HL:DOGE:DN:56.2100:1796778000", "nothing"]) {
      expect(decodeVenueMarketName(bad)).toBeNull();
    }
  });

  it("the touch memo carries a Hyperliquid pool's name and source unchanged", () => {
    const name = encodeVenueMarketName({ ...base, venue: "hyperliquid" });
    const proof = { price: 56.2, source: "hyperliquid-mark" as const, ts: 1796777000, mark: 56.2, oracle: 56.25, min: 56.2, max: 60.1, simulated: false, rule: "mark" as const, confirmTs: 1796777002, confirmPx: 56.19 };
    const memo = encodeTouchMemo({ name }, proof);
    expect(memo.startsWith("ABG-TOUCH/1|ABG-HL:SOL:DN:56.2100:1796778000|px=56.2|src=hyperliquid-mark|")).toBe(true);
    const back = decodeTouchMemo(memo);
    expect(back?.name).toBe(name);
    expect(back?.proof.source).toBe("hyperliquid-mark");
    expect(back?.proof.confirmPx).toBe(56.19);
  });
});

describe("Hyperliquid prices (metaAndAssetCtxs)", () => {
  it("marks, oracles and margin tiers for SOL, BTC and ETH, as recorded", () => {
    expect(MARKETS.BTC).toEqual({ mark: 47526, oracle: 47547, maxLeverage: 40, tiers: [{ lowerBound: 0, maxLeverage: 40 }, { lowerBound: 150_000_000, maxLeverage: 20 }] });
    expect(MARKETS.ETH?.maxLeverage).toBe(25);
    expect(MARKETS.SOL?.maxLeverage).toBe(20);
    expect(MARKETS.SOL?.tiers[1]).toEqual({ lowerBound: 70_000_000, maxLeverage: 10 });
    // Read by universe index: each asset context sits at its asset's index.
    const [meta, ctxs] = META;
    const i = meta.universe.findIndex((a) => a.name === "SOL");
    expect(MARKETS.SOL?.mark).toBe(Number(ctxs[i].markPx));
    expect(MARKETS.SOL?.oracle).toBe(Number(ctxs[i].oraclePx));
  });

  it("ticks carry our clock: Hyperliquid's answer has no time of its own", () => {
    const t = parseTicks(META, 1796777400000);
    expect(t.BTC).toEqual({ symbol: "BTC", mark: 47526, oracle: 47547, ts: 1796777400000 });
    expect(Object.keys(t).sort()).toEqual(["BTC", "ETH", "SOL"]);
  });

  it("an asset with no usable mark is left out, never priced at zero", () => {
    const [meta, ctxs] = structuredClone(META);
    ctxs[0].markPx = "0";
    expect(parseMarkets([meta, ctxs]).BTC).toBeUndefined();
  });
});

describe("Hyperliquid positions (clearinghouseState)", () => {
  it("an isolated BTC long: size, entry, margin, leverage and Hyperliquid's own liquidation price", () => {
    const [p] = parseClearinghouse(ISOLATED.user, ISOLATED.response, MARKETS);
    expect(p).toMatchObject({
      id: `${ISOLATED.user}:hl:BTC`,
      source: "hyperliquid-live",
      venue: "hyperliquid",
      authority: ISOLATED.user,
      symbol: "BTC",
      side: "long",
      sizeBase: 0.03968,
      entryPrice: 47527,
      markPrice: 47526,
      oraclePrice: 47547,
      collateralUsd: 43.643233,
      liqPrice: 46970.2482390772,
      unrealizedPnlUsd: -1.74592,
    });
    expect(p.notionalUsd).toBeCloseTo(0.03968 * 47526, 6);
    // Where the position stands (notional over its margin), not the 40x the trader set.
    expect(p.leverage).toBeCloseTo((0.03968 * 47526) / 43.643233, 6);
    expect(p.distanceToLiqPct).toBeCloseTo(((47526 - 46970.2482390772) / 47526) * 100, 6);
    expect(p.marginShared).toBeUndefined();
  });

  it("two isolated positions on one account each keep their own margin", () => {
    const ps = parseClearinghouse(ISOLATED_TWO.user, ISOLATED_TWO.response, MARKETS);
    expect(ps.map((p) => p.symbol).sort()).toEqual(["BTC", "SOL"]);
    for (const p of ps) {
      const raw = ISOLATED_TWO.response.assetPositions.find((a) => a.position.coin === p.symbol)!.position;
      expect(p.collateralUsd).toBe(Number(raw.marginUsed));
      expect(p.liqPrice).toBe(Number(raw.liquidationPx));
      expect(p.marginShared).toBeUndefined();
    }
  });

  it("cross margin: three shorts share the account's value, and say so", () => {
    const ps = parseClearinghouse(CROSS.user, CROSS.response, MARKETS);
    expect(ps.map((p) => `${p.side} ${p.symbol}`).sort()).toEqual(["short BTC", "short ETH", "short SOL"]);
    const s = CROSS.response.crossMarginSummary;
    for (const p of ps) {
      expect(p.collateralUsd).toBe(Number(s.accountValue));
      expect(p.marginShared).toBe(3);
      expect(p.accountLeverage).toBeCloseTo(Number(s.totalNtlPos) / Number(s.accountValue), 9);
      expect(p.leverage).toBe(p.accountLeverage);
    }
  });

  it("a null liquidationPx is no boundary: no liquidation price, no distance", () => {
    const [p] = parseClearinghouse(NO_LIQ.user, NO_LIQ.response, MARKETS);
    expect(p.symbol).toBe("SOL");
    expect(p.liqPrice).toBeNull();
    expect(p.distanceToLiqPct).toBeNull();
  });

  it("an account with nothing open has no positions", () => {
    expect(parseClearinghouse(EMPTY.user, EMPTY.response, MARKETS)).toEqual([]);
  });

  it("only SOL, BTC and ETH are read, and only where a mark is in hand", () => {
    const all = ACCOUNTS.flatMap((a) => parseClearinghouse(a.user, a.response, MARKETS));
    expect(new Set(all.map((p) => p.symbol))).toEqual(new Set(["SOL", "BTC", "ETH"]));
    expect(parseClearinghouse(CROSS.user, CROSS.response, { BTC: MARKETS.BTC }).map((p) => p.symbol)).toEqual(["BTC"]);
  });
});

describe("Hyperliquid liquidation price: ours agrees with Hyperliquid's", () => {
  it("for every SOL, BTC and ETH position recorded, isolated and cross, within 0.01%", () => {
    let checked = 0;
    for (const a of ACCOUNTS) {
      for (const { position } of a.response.assetPositions) {
        if (!["SOL", "BTC", "ETH"].includes(position.coin)) continue;
        const read = hlLiqRead({ position, account: a.response, tiers: MARKETS[position.coin as "SOL"]?.tiers });
        expect(read.agrees, `${a.user} ${position.coin}`).toBe(true);
        expect(read.price).toBe(position.liquidationPx == null ? null : Number(position.liquidationPx));
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(7);
  });

  it("the isolated formula by hand: liq = −rawUsd / (szi − |szi| · l), l = 1 / (2 · 40)", () => {
    const { position } = ISOLATED.response.assetPositions[0];
    expect(computeHlLiq({ position, account: ISOLATED.response })).toBeCloseTo(1840.482207 / (0.03968 * (1 - 1 / 80)), 6);
  });

  it("a position past its first margin tier is not worked out here (Hyperliquid's figure stands)", () => {
    const { position } = ISOLATED.response.assetPositions[0];
    const tiers = [
      { lowerBound: 0, maxLeverage: 40 },
      { lowerBound: 1000, maxLeverage: 20 },
    ];
    expect(computeHlLiq({ position, account: ISOLATED.response, tiers })).toBeUndefined();
    const read = hlLiqRead({ position, account: ISOLATED.response, tiers });
    expect(read).toEqual({ price: 46970.2482390772, reported: 46970.2482390772, computed: null, agrees: null });
  });

  it("liqRead: Phoenix's figure is used as reported, with nothing of ours to compare", () => {
    expect(phoenixVenue.liqPrice({ liqPrice: 56.21 })).toEqual({ price: 56.21, reported: 56.21, computed: null, agrees: null });
    expect(phoenixVenue.liqPrice({ liqPrice: null }).price).toBeNull();
    expect(liqRead(100, 100.5).agrees).toBe(false);
    expect(liqRead(null, null).agrees).toBe(true);
    expect(liqRead(null, -5).agrees).toBe(true);
  });
});

describe("Hyperliquid candles (candleSnapshot)", () => {
  const rec = fx<{ request: { startTime: number; endTime: number }; response: unknown[] }>("candles-sol-1m.json");
  const startSec = Math.floor(rec.request.startTime / 1000);
  const endSec = Math.floor(rec.request.endTime / 1000);

  it("are trade candles, one per minute, oldest first", () => {
    const cs = parseCandles(rec.response, startSec, endSec);
    expect(cs).toHaveLength(41);
    expect(cs.every((c) => c.basis === "trade")).toBe(true);
    expect(cs[0]).toEqual({ time: 1796775060000, open: 59.775, high: 59.883, low: 59.775, close: 59.882, basis: "trade" });
    for (let i = 1; i < cs.length; i++) expect(cs[i].time - cs[i - 1].time).toBe(60_000);
  });

  it("a window keeps only the minutes that overlap it", () => {
    const cs = parseCandles(rec.response, 1796775600, 1796775899);
    expect(cs.map((c) => c.time / 1000)).toEqual([1796775600, 1796775660, 1796775720, 1796775780, 1796775840]);
  });

  it("fetchHlCandles asks candleSnapshot in milliseconds, 1m, by coin", async () => {
    const bodies: unknown[] = [];
    globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(rec.response), { status: 200 });
    }) as typeof fetch;
    const cs = await fetchHlCandles("SOL", startSec, endSec, "http://hl.test");
    expect(bodies).toEqual([{ type: "candleSnapshot", req: { coin: "SOL", interval: "1m", startTime: Math.floor(startSec / 60) * 60 * 1000, endTime: endSec * 1000 } }]);
    expect(cs).toHaveLength(41);
  });

  it("an answer that is not a list is an error, not an empty window", () => {
    expect(() => parseCandles({ error: "x" }, 0, 60)).toThrow(/not a list/);
  });
});

describe("Hyperliquid read on the server (cached, never throws)", () => {
  it("reads state and prices from the info API and answers like the Phoenix read", async () => {
    const seen: string[] = [];
    globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { type: string; user?: string };
      seen.push(body.type);
      const answer = body.type === "metaAndAssetCtxs" ? META : ISOLATED.response;
      return new Response(JSON.stringify(answer), { status: 200 });
    }) as typeof fetch;
    const r = await readHyperliquidPositions(ISOLATED.user);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.positions.map((p) => p.id)).toEqual([`${ISOLATED.user}:hl:BTC`]);
    expect(seen.sort()).toEqual(["clearinghouseState", "metaAndAssetCtxs"]);
    // A second read within five seconds is the cached one.
    const again = await readHyperliquidPositions(ISOLATED.user);
    expect(again).toMatchObject({ ok: true, cached: true });
  });

  it("an address Hyperliquid has never seen is an empty account, said as such", async () => {
    globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { type: string };
      return new Response(JSON.stringify(body.type === "metaAndAssetCtxs" ? META : EMPTY.response), { status: 200 });
    }) as typeof fetch;
    expect(await readHyperliquidPositions(EMPTY.user)).toEqual({ ok: true, positions: [], noAccount: true });
  });

  it("429 is busy (with its wait), anything else a plain failure", async () => {
    globalThis.fetch = vi.fn(async () => new Response("slow down", { status: 429, headers: { "retry-after": "3" } })) as typeof fetch;
    expect(await readHyperliquidPositions("0x0000000000000000000000000000000000000001")).toEqual({ ok: false, busy: true, retryAfterSecs: 3 });
    // Until the wait is over, nothing asks Hyperliquid again (security review L2).
    const asked = vi.fn(async () => new Response("down", { status: 502 }));
    globalThis.fetch = asked as typeof fetch;
    expect(await readHyperliquidPositions("0x0000000000000000000000000000000000000003")).toEqual({ ok: false, busy: true, retryAfterSecs: 3 });
    expect(asked).not.toHaveBeenCalled();
    expect(hlBackoffSecs()).toBeGreaterThan(0);
    resetHlBackoff();
    expect(await readHyperliquidPositions("0x0000000000000000000000000000000000000002")).toEqual({ ok: false, busy: false });
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("a 429 without retry-after waits the default, and no wait is longer than a minute", async () => {
    resetHlBackoff();
    globalThis.fetch = vi.fn(async () => new Response("slow down", { status: 429 })) as typeof fetch;
    await readHyperliquidPositions("0x0000000000000000000000000000000000000004");
    expect(hlBackoffSecs()).toBe(HL_BACKOFF_DEFAULT_SECS);
    resetHlBackoff();
    globalThis.fetch = vi.fn(async () => new Response("slow down", { status: 429, headers: { "retry-after": "3600" } })) as typeof fetch;
    await readHyperliquidPositions("0x0000000000000000000000000000000000000005");
    expect(hlBackoffSecs()).toBe(HL_BACKOFF_MAX_SECS);
    resetHlBackoff();
  });

  it("the venue reads lower-case addresses and has no market-wide liquidation feed", async () => {
    expect(hyperliquidVenue.isAccount(ISOLATED.user)).toBe(true);
    expect(hyperliquidVenue.candleBasis).toBe("trade");
    expect(await hyperliquidVenue.liquidationFills("SOL", 0)).toBeNull();
  });
});

describe("Phoenix behind the venue interface", () => {
  it("candles are Phoenix's MARK candles, the price it liquidates on", async () => {
    const rec = JSON.parse(readFileSync(join(__dirname, "fixtures", "phoenix-candles-window.json"), "utf8")) as { body: { time: number; markLow: number; markHigh: number }[] };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(rec.body), { status: 200 })) as typeof fetch;
    const first = rec.body[1];
    const cs = await phoenixVenue.candles("SOL", first.time / 1000, first.time / 1000 + 59);
    expect(phoenixVenue.candleBasis).toBe("mark");
    expect(cs[0]).toMatchObject({ time: first.time, low: first.markLow, high: first.markHigh, basis: "mark" });
  });

  it("liquidation fills are the Wick Tape's: only liquidation rows count, as the liquidated side", async () => {
    const page = JSON.parse(readFileSync(join(__dirname, "fixtures", "phoenix-fills-recent.json"), "utf8")) as { data: Record<string, string>[] };
    // One recorded market-order row turned into a liquidation that bought back a short (baseQty > 0).
    const liq = { ...page.data[0], instructionType: "LiquidateViaMarketOrder", baseQty: "2", quoteQty: "-118.82", transactionSignature: "LIQSIG" };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ data: [...page.data, liq], hasMore: false }), { status: 200 })) as typeof fetch;
    const out = await phoenixVenue.liquidationFills("SOL", Date.parse("2026-12-08T03:00:00Z") / 1000);
    expect(out).toEqual([{ symbol: "SOL", liquidated: "short", ts: Date.parse(page.data[0].timestamp) / 1000, baseQty: 2, notionalUsd: 118.82, ref: "LIQSIG" }]);
  });

  it("positions are the same cached read the site always used", () => {
    const src = readFileSync(join(__dirname, "..", "src", "lib", "venues", "phoenix.ts"), "utf8");
    expect(src).toContain("positions: (account) => readTraderPositions(account),");
    const route = readFileSync(join(__dirname, "..", "src", "app", "api", "phoenix", "position", "route.ts"), "utf8");
    expect(route).toContain("const r = await phoenixVenue.positions(authority);");
  });
});

describe("the independent check of a Hyperliquid pool (trade candles, with a band)", () => {
  const rec = fx<{ response: unknown[] }>("candles-sol-1m.json");
  const candles = parseCandles(rec.response, 0, 4_000_000_000);
  const createdAt = 1796775100; // inside the first minute: the first whole minute is 1796775120
  const endTs = 1796777460;
  const low = Math.min(...candles.filter((c) => c.time / 1000 >= 1796775120 && c.time / 1000 + 60 <= endTs).map((c) => c.low));
  const pool = (strike: number, touched = false) => ({ dir: "DN" as const, strike, createdAt, endTs, touched });

  it("a receipt is yes, as on Phoenix", () => {
    expect(expectedOutcomeFromTrades(pool(10, true), null).verdict).toBe("yes");
  });

  it("no: every minute is there and none traded within the band of the strike", () => {
    expect(expectedOutcomeFromTrades(pool(low * (1 - HL_TRADE_BAND_REL) * 0.999), candles).verdict).toBe("no");
  });

  it("unknown: trades came within the band, whichever side of the strike", () => {
    expect(expectedOutcomeFromTrades(pool(low * 0.999), candles)).toMatchObject({ verdict: "unknown" });
    expect(expectedOutcomeFromTrades(pool(low * 1.001), candles)).toMatchObject({ verdict: "unknown" });
  });

  it("yes: a whole minute traded through the strike by more than the band", () => {
    const r = expectedOutcomeFromTrades(pool(low * (1 + HL_TRADE_BAND_REL) * 1.002), candles);
    expect(r.verdict).toBe("yes");
    expect(r.reason).toMatch(/traded .* through/);
  });

  it("unknown on a gap, a failed read, or candles that are not trades", () => {
    const strike = low * 0.9;
    expect(expectedOutcomeFromTrades(pool(strike), candles.filter((_, i) => i !== 10)).verdict).toBe("unknown");
    expect(expectedOutcomeFromTrades(pool(strike), null).verdict).toBe("unknown");
    expect(expectedOutcomeFromTrades(pool(strike), candles.map((c) => ({ ...c, basis: "mark" as const }))).verdict).toBe("unknown");
  });

  it("an UP pool is the mirror", () => {
    const high = Math.max(...candles.filter((c) => c.time / 1000 >= 1796775120 && c.time / 1000 + 60 <= endTs).map((c) => c.high));
    expect(expectedOutcomeFromTrades({ ...pool(high * 1.01), dir: "UP" }, candles).verdict).toBe("no");
    expect(expectedOutcomeFromTrades({ ...pool(high * 0.99), dir: "UP" }, candles).verdict).toBe("yes");
  });
});

describe("with the switch off, a Hyperliquid position is never sold cover by the page", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8").replace(/\s+/g, " ");
  it("the venue that sells a position's cover: Phoenix's own, Hyperliquid's and Jupiter's only with their switch on, no other", () => {
    expect(VENUES.HYPERLIQUID_ENABLED).toBe(false);
    expect(saleVenue({ source: "hyperliquid-live" })).toBeNull();
    expect(saleVenue({ source: "hyperliquid-live" }, { HYPERLIQUID_ENABLED: true })).toBe("hyperliquid");
    expect(saleVenue({ source: "phoenix-live" })).toBe("phoenix");
    expect(saleVenue({ source: "simulated" })).toBe("phoenix");
    expect(saleVenue({ source: "pacifica-live" }, { HYPERLIQUID_ENABLED: true, PACIFICA_ENABLED: true, JUPITER_ENABLED: true })).toBeNull();
    expect(saleVenue({ source: "jupiter-live" }, { HYPERLIQUID_ENABLED: true, PACIFICA_ENABLED: true })).toBeNull();
    expect(saleVenue({ source: "jupiter-live" }, { JUPITER_ENABLED: true })).toBe("jupiter");
    expect(() => receiptSource("hyperliquid-live")).toThrow("Cover is not sold on this venue's positions yet.");
    expect(receiptSource("hyperliquid-live", { HYPERLIQUID_ENABLED: true })).toBe("hyperliquid-live");
  });

  it("the cover card gets no position for a venue that sells none, and says why", () => {
    const view = read("src/components/ProtectView.tsx");
    expect(view).toContain("const offVenue = position != null && saleVenue(position) == null;");
    expect(view).toContain("const cover = useCover(policy ? null : coverPosition, saleDuration, coverPct, trigger);");
    expect(view).toContain("venueHold={offVenue && position ? VENUE_META[positionVenue(position)].coverHold : null}");
    expect(VENUE_META.hyperliquid.coverHold).toBe(HYPERLIQUID_COVER_HOLD);
    // Guardian watches a Hyperliquid account only where its cover is sold.
    expect(view).toContain('venue === "hyperliquid" && venues.includes("hyperliquid") && saleVenue({ source: "hyperliquid-live" }) && isEvmAddress(authority)');
  });

  it("both purchase paths refuse a venue that sells no cover before buying", () => {
    expect(read("src/lib/use-cover.ts")).toContain("if (!venue) return null;");
    expect(read("src/lib/guardian/buy.ts")).toContain(`if (!venue) return { ok: false, reason: "Cover is not sold on this venue's positions yet." };`);
  });

  it("every Hyperliquid position carries the honest label", () => {
    const card = read("src/components/PositionCard.tsx");
    expect(card).toContain('<p className="mono mx-3 mt-3 text-[11.5px] leading-snug text-ink-2" data-part="venue-label"> {VENUE_META[positionVenue(pos)].label} </p>');
    expect(VENUE_META.hyperliquid.label).toBe(HYPERLIQUID_LABEL);
    expect(read("src/config/venues.ts")).toContain('"Hyperliquid mainnet, read-only; cover on Solana devnet, test money"');
  });
});

describe("with the switch off, the keeper and the API take no Hyperliquid request", () => {
  const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8").replace(/\s+/g, " ");
  const HL_USER = "0x98cfe73b3f1e5c4b2d66f3a2c1c6a0d5e3b7f9a1";
  const live = { symbol: "SOL", side: "long", duration: "1h", liqPrice: 55 };

  it("POST /market and /quote refuse a Hyperliquid request or a 0x account, as before", async () => {
    const { coverMarketSchema, coverQuoteSchema } = await import("../src/lib/server/schemas");
    expect(coverMarketSchema.safeParse({ ...live, venue: "hyperliquid", authority: HL_USER }).success).toBe(false);
    expect(coverMarketSchema.safeParse({ ...live, authority: HL_USER }).success).toBe(false);
    expect(coverMarketSchema.safeParse({ ...live, authority: "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5" }).success).toBe(true);
    const quote = { buyer: "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5", symbol: "SOL", side: "long", duration: "1h", strike: 55, payoutUsdc: 10 };
    expect(coverQuoteSchema.safeParse({ ...quote, venue: "hyperliquid", authority: HL_USER }).success).toBe(false);
    expect(coverQuoteSchema.safeParse({ ...quote, authority: "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5" }).success).toBe(true);
    // A Jupiter request too, while VENUES.JUPITER_ENABLED is off.
    expect(coverMarketSchema.safeParse({ ...live, venue: "jupiter", authority: "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5" }).success).toBe(false);
    expect(coverQuoteSchema.safeParse({ ...quote, venue: "jupiter", authority: "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5" }).success).toBe(false);
  });

  it("the keeper opens no ABG-HL pool, and reads Hyperliquid only for one of its own still open", () => {
    const core = read("keeper/core.ts");
    // Its own ABG-HL pools are adopted and guarded either way (security review L3): the switch stops new pools only.
    expect(core).toContain("const venued = phoenix ? null : decodeVenueMarketName(name);");
    // The open path refuses on the venue's own switch (`on`): Hyperliquid's is VENUES.HYPERLIQUID_ENABLED.
    expect(core).toContain('if (!v.on()) return { ok: false, code: "unconfigured", error: `${v.name} cover is switched off on this deployment.` };');
    expect(core).toContain('venue: "hyperliquid", name: "Hyperliquid", on: () => VENUES.HYPERLIQUID_ENABLED,');
    expect(core).toContain('if (venue === "hyperliquid" && (!VENUES.HYPERLIQUID_ENABLED || demo)) throw new Error("Hyperliquid cover is switched off on this deployment.");');
    expect(core).toContain('if (VENUES.HYPERLIQUID_ENABLED || openOn(markets, "hyperliquid")) { try { const hl = await hlMarksNow(0);');
    expect(core).toContain('if (VENUES.HYPERLIQUID_ENABLED || markets.some((m) => m.venue === "hyperliquid")) { const hl = await crossCheckHlPools(markets, now);');
    expect(core).toContain('const openOn = (markets: StoredMarket[], venue: "hyperliquid" | "jupiter"): boolean => markets.some((m) => m.venue === venue && !m.resolved);');
    expect(VENUES.HYPERLIQUID_ENABLED).toBe(false);
  });

  it("every Phoenix protection step runs before any venue read in the pass (security review M1)", () => {
    const core = read("keeper/core.ts");
    const at = (s: string) => {
      const i = core.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    };
    const venue = at('if (VENUES.HYPERLIQUID_ENABLED || openOn(markets, "hyperliquid")) {');
    expect(at('if (VENUES.JUPITER_ENABLED || openOn(markets, "jupiter")) {')).toBeGreaterThan(venue);
    for (const phoenixStep of ["await sampleOpenMarkets(markets, now);", "await guardOpenPools(markets, ticks, now);", "await killTick(markets, now);", "await pullUnsoldSandbox(markets, now);"]) {
      expect(at(phoenixStep)).toBeLessThan(venue);
    }
  });

  it("Phoenix pools never meet a Hyperliquid one: the watcher, the guard, the verifier and the pool match are per venue", () => {
    expect(read("keeper/watcher.ts")).toContain('const open = markets.filter((m) => !m.resolved && nowSecs < m.endTs && (m.venue ?? "phoenix") === "phoenix");');
    expect(read("keeper/pull.ts")).toContain('if ((m.venue ?? "phoenix") !== "phoenix") continue;');
    expect(read("keeper/core.ts")).toContain("const pools = poolsToVerify(markets.filter((m) => !isVenuePool(m)), now);");
    expect(read("keeper/hl-watch.ts")).toContain('export const isVenuePool = (m: Pick<StoredMarket, "venue">): boolean => m.venue === "hyperliquid" || m.venue === "jupiter";');
    expect(read("keeper/core.ts")).toContain('mayWrite(m) && (m.venue ?? "phoenix") === venue).map((m) => ({');
    expect(read("keeper/resolver.ts")).toContain('if (m.venue === "hyperliquid") { const hl = await weighHlWindow(m, nowSecs);');
  });
});

// Types only: a Hyperliquid position is a PerpPosition the page already knows how to show.
const _shape: PerpPosition["source"] = "hyperliquid-live";
void _shape;
