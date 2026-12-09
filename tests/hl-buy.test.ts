/**
 * Buying cover on a Hyperliquid position (VENUES.HYPERLIQUID_ENABLED, off in the build): the page's side.
 *
 * - src/lib/venues/hl-sale.ts: which venue sells a position's cover, the account sent, and the price, holds, σ and
 *   multiplier a Hyperliquid cover is checked on (Hyperliquid's, from /state `hlRisk`, never Phoenix's).
 * - keeper/hl-risk.ts `hlRiskView`: what /state carries for it, on a recorded Hyperliquid read.
 * - Guardian's buy (src/lib/guardian/buy.ts) end to end on a Hyperliquid position, against stubbed keeper routes, a
 *   stubbed pool account and a stubbed swap: what it asks the keeper, what it refuses, and the receipt it writes.
 * - The receipt afterwards: its position rebuilt on Hyperliquid's read and price, and the policy's words.
 *
 * Nothing here reads Hyperliquid, Phoenix or a chain: every request is answered by the test or fails it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";
import { GUARDIAN } from "@/config/guardian";
import { floorMultFrom, MODEL_FLOOR_TEXT, sigmaEffFrom } from "@/lib/engine/model-floor";
import { policyPosition, recordedPosition, type PolicyPositionRecord } from "@/lib/engine/liq";
import { syntheticMarket } from "@/lib/engine/quote";
import { guardianBuy, type BuyDeps } from "@/lib/guardian/buy";
import { coveredByPolicy } from "@/lib/guardian/engine";
import { HL_TOUCH_RULE, keeperWatchLine, policyVenue, realPoolLine } from "@/lib/policy-face";
import { verifyMargin } from "@/lib/risk/margin";
import { floorMult } from "@/lib/risk/pricing";
import type { HlAssetRisk, KeeperMarket, KeeperState, PerpPosition, Sym } from "@/lib/types";
import {
  floorInputs,
  HL_NO_DAY_COVER,
  hlFeedBlocker,
  hlSaleHold,
  hlSigma,
  hlTick,
  saleAuthority,
  saleVenue,
} from "@/lib/venues/hl-sale";
import { parseClearinghouse, parseMarkets, type HlClearinghouseState, type HlMetaAndAssetCtxs } from "@/lib/venues/hyperliquid";

vi.mock("@pm-amm/sdk", () => ({ mapAnchorError: () => null }));
// The switch on for this file (it is off in the build: tests/venues.test.ts). Cases that need it off pass flags.
vi.mock("@/config/venues", async (orig) => {
  const real = await orig<typeof import("@/config/venues")>();
  return { ...real, VENUES: { ...real.VENUES, HYPERLIQUID_ENABLED: true } };
});

const fx = <T,>(name: string): T => JSON.parse(readFileSync(join(__dirname, "fixtures", "hyperliquid", name), "utf8")) as T;
const META = fx<{ response: HlMetaAndAssetCtxs }>("meta-and-asset-ctxs.json").response;
const ISOLATED = fx<{ user: string; response: HlClearinghouseState }>("clearinghouse-isolated.json");
/** A recorded isolated 40x BTC long, read as the page reads it. */
const BTC_LONG: PerpPosition = parseClearinghouse(ISOLATED.user, ISOLATED.response, parseMarkets(META))[0];
const USER = ISOLATED.user;
const BUYER = Keypair.generate().publicKey;

const hlRisk = (over: Partial<HlAssetRisk> = {}): HlAssetRisk => ({
  sigmaEff: 0.9,
  realizedSigma: 0.5,
  block: null,
  mark: BTC_LONG.markPrice,
  oracle: BTC_LONG.markPrice * 1.0002,
  hlTs: 1796775000,
  feedAgeSecs: 2,
  ...over,
});
const keeperWith = (btc: Partial<HlAssetRisk> | null, extra: Partial<KeeperState> = {}) =>
  ({ hlRisk: btc ? { BTC: hlRisk(btc) } : {}, ...extra }) as Pick<KeeperState, "risk" | "hlRisk">;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the recorded position", () => {
  it("is a 40x BTC long on a 0x account, with Hyperliquid's own liquidation price", () => {
    expect(BTC_LONG).toMatchObject({ source: "hyperliquid-live", venue: "hyperliquid", symbol: "BTC", side: "long", authority: USER });
    expect(BTC_LONG.liqPrice).toBeGreaterThan(0);
  });
});

describe("which venue sells a position's cover, and the account it sends", () => {
  it("Hyperliquid's only with the switch on; the 0x account in lower case", () => {
    expect(saleVenue(BTC_LONG, { HYPERLIQUID_ENABLED: false })).toBeNull();
    expect(saleVenue(BTC_LONG)).toBe("hyperliquid");
    expect(saleAuthority({ source: "hyperliquid-live", authority: " 0xC7248c27ef69B5970E498Dbd23ac2fdda1Efb6a1 " })).toBe(USER);
    expect(saleAuthority({ source: "hyperliquid-live", authority: "CEepXMbRYRhAGjpKbedkH7zqSTY9TXaEMcL1YePHULU5" })).toBeNull();
    expect(saleAuthority({ source: "phoenix-live", authority: USER })).toBeNull();
    expect(saleAuthority({ source: "simulated", authority: "demo" })).toBeNull();
  });
});

describe("the price, holds and floor a Hyperliquid cover is checked on: Hyperliquid's, from /state", () => {
  it("Hyperliquid's tick; the mark alone stands for a missing oracle", () => {
    expect(hlTick(keeperWith({}), "BTC")).toEqual({ mark: BTC_LONG.markPrice, oracle: BTC_LONG.markPrice * 1.0002 });
    expect(hlTick(keeperWith({ oracle: null }), "BTC")).toEqual({ mark: BTC_LONG.markPrice, oracle: BTC_LONG.markPrice });
    expect(hlTick(keeperWith({ mark: null }), "BTC")).toBeNull();
    expect(hlTick(undefined, "BTC")).toBeNull();
  });

  it("no sale without a fresh Hyperliquid price, or from a keeper that does not sell it", () => {
    expect(hlFeedBlocker(keeperWith({}), "BTC")).toBeNull();
    expect(hlFeedBlocker(keeperWith({ feedAgeSecs: 10 }), "BTC")).toBeNull();
    expect(hlFeedBlocker(keeperWith({ feedAgeSecs: 11 }), "BTC")).toBe("The BTC price from Hyperliquid is more than 10 s old.");
    expect(hlFeedBlocker(keeperWith({ mark: null, feedAgeSecs: null }), "BTC")).toBe("No live BTC price from Hyperliquid right now.");
    expect(hlFeedBlocker(undefined, "BTC")).toBe("No live BTC price from Hyperliquid right now.");
    // A keeper with the switch off sends no `hlRisk` at all.
    expect(hlFeedBlocker({ risk: {} } as KeeperState, "BTC")).toBe("The keeper is not selling Hyperliquid cover right now.");
  });

  it("the keeper's own refusal word for word, and no 24-hour window", () => {
    const held = "Cover on BTC (Hyperliquid) is paused: volatility is far over its usual level.";
    expect(hlSaleHold(keeperWith({ block: held }), "BTC", "1h")).toBe(held);
    expect(hlSaleHold(keeperWith({}), "BTC", "1h")).toBeNull();
    expect(hlSaleHold(keeperWith({}), "BTC", "24h")).toBe(HL_NO_DAY_COVER);
    expect(HL_NO_DAY_COVER).toBe("24-hour cover is not offered on Hyperliquid positions yet. Pick a shorter window.");
  });

  it("σ is Hyperliquid's, never under the asset's base", () => {
    expect(hlSigma(keeperWith({ sigmaEff: 1.4 }), "BTC")).toBe(1.4);
    expect(hlSigma(keeperWith({ sigmaEff: 0.1 }), "BTC")).toBe(0.75);
    expect(hlSigma(undefined, "BTC")).toBe(0.75);
  });

  it("a Hyperliquid pool's floor reads Hyperliquid's price and σ, and none of Phoenix's surcharges; a Phoenix pool's is unchanged", () => {
    // Phoenix in a SURGE with a busy long side, and a Phoenix price far from Hyperliquid's.
    const keeper = {
      hlRisk: { BTC: hlRisk({ sigmaEff: 1.1 }) },
      risk: { BTC: { sigmaEff: 2.5, realizedSigma: 2, crisis: null, busy: { long: { mult: 2 }, short: { mult: 1 } }, mode: { mode: "SURGE" } } },
    } as unknown as KeeperState;
    const prices = { BTC: { mark: 30_000, oracle: 30_010 } } as Partial<Record<Sym, { mark: number; oracle: number }>>;
    const hlPool = { symbol: "BTC" as const, dir: "DN" as const, demo: false, venue: "hyperliquid" as const };
    expect(floorInputs(hlPool, keeper, prices)).toEqual({ spot: BTC_LONG.markPrice, sigma: 1.1, mult: floorMult(false, 1, 1) });
    const phoenixPool = { symbol: "BTC" as const, dir: "DN" as const, demo: false };
    expect(floorInputs(phoenixPool, keeper, prices)).toEqual({ spot: 30_000, sigma: sigmaEffFrom(keeper, "BTC"), mult: floorMultFrom(keeper, phoenixPool) });
    expect(floorMultFrom(keeper, phoenixPool)).toBeGreaterThan(floorMult(false, 1, 1));
  });
});

describe("what /state carries for it (keeper/hl-risk.ts hlRiskView)", () => {
  it("only with the switch on, from the keeper's last read in hand: a page load never calls Hyperliquid", () => {
    const core = readFileSync(join(__dirname, "..", "keeper", "core.ts"), "utf8").replace(/\s+/g, " ");
    expect(core).toContain("...(VENUES.HYPERLIQUID_ENABLED ? { hlRisk: hlRiskView(hlMarksCached()) } : {}),");
    const watch = readFileSync(join(__dirname, "..", "keeper", "hl-watch.ts"), "utf8").replace(/\s+/g, " ");
    expect(watch).toContain("export const hlMarksCached = (): Partial<Record<Sym, HlMarkTick>> => marks.data ?? {};");
  });
});

describe("the margin check names the venue it read", () => {
  it("Hyperliquid's words on a Hyperliquid read; Phoenix's by default", () => {
    const wrongSide = verifyMargin({ positions: [BTC_LONG], symbol: "BTC", side: "short", payoutUsdc: 10, venueName: "Hyperliquid" });
    expect(wrongSide).toMatchObject({ ok: false, code: "side" });
    expect(!wrongSide.ok && wrongSide.error).toBe("Hyperliquid shows a long BTC position, not a short. Cover has to protect the side the position is on.");
    const none = verifyMargin({ positions: [], symbol: "SOL", side: "long", payoutUsdc: 10 });
    expect(!none.ok && none.error).toBe("Phoenix shows no open SOL long position for this account, so there is nothing to cover.");
    const over = verifyMargin({ positions: [BTC_LONG], symbol: "BTC", side: "long", payoutUsdc: 10_000, venueName: "Hyperliquid" });
    expect(!over.ok && over.error).toMatch(/^Cover is capped at (your verified Hyperliquid margin|\$)/);
  });
});

// ---- Guardian's buy, end to end on a Hyperliquid position ---------------------------------------------

const NOW = Math.floor(Date.now() / 1000);
const STRIKE = Number((BTC_LONG.liqPrice! * 1.001).toFixed(2));
const pool = (over: Partial<KeeperMarket> = {}): KeeperMarket =>
  ({
    pda: "HLPooL1111111111111111111111111111111111111",
    marketId: 7,
    name: `ABG-HL:BTC:DN:${STRIKE}:${NOW + 3600}:R`,
    symbol: "BTC",
    dir: "DN",
    strike: STRIKE,
    endTs: NOW + 3600,
    demo: false,
    venue: "hyperliquid",
    ...over,
  }) as KeeperMarket;

/** The keeper's two routes, answered here; every request is kept so the test can read what was asked. */
function keeperRoutes(market: KeeperMarket) {
  const asked: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    asked.push({ url: String(url), body });
    if (String(url) === "/api/cover/quote") {
      return new Response(JSON.stringify({ ok: true, quote: "signed-quote", payoutUsdc: body.payoutUsdc, capUsdc: 500, collateralUsd: BTC_LONG.collateralUsd, exempt: null, exp: NOW + 60 }));
    }
    if (String(url) === "/api/cover/market") return new Response(JSON.stringify({ ok: true, created: false, market, spot: BTC_LONG.markPrice }));
    throw new Error(`unexpected request ${String(url)}`);
  }) as typeof fetch;
  return asked;
}

/** A pool account at `priceBps`, a swap that lands, and a YES balance that rises by what it bought. */
function deps(keeper: Pick<KeeperState, "risk" | "hlRisk">, priceBps: number) {
  const swaps: unknown[][] = [];
  let yes = 0;
  const account = { ...syntheticMarket({ seedUsdc: 2000, priceBps, durationSecs: 3600 }), yesMint: new PublicKey(new Uint8Array(32).fill(9)) };
  const client = {
    fetchMarket: async () => account,
    send: {
      swap: async (...args: unknown[]) => {
        swaps.push(args);
        yes += 1_000_000;
        return "SWAP-SIG";
      },
    },
  } as unknown as PmAmmClient;
  const d: BuyDeps = {
    client,
    owner: BUYER,
    connection: { getTokenAccountBalance: async () => ({ value: { amount: String(yes) } }) } as unknown as BuyDeps["connection"],
    balanceUsd: 1000,
    maxPayoutUsdc: 500,
    keeper,
    // Phoenix's BTC price, far from Hyperliquid's: a Hyperliquid pool's floor must not read it.
    prices: { BTC: { symbol: "BTC", mark: 90_000, oracle: 90_000, ts: NOW, source: "phoenix-mark" } } as unknown as BuyDeps["prices"],
    premiumCheck: () => null,
  };
  return { d, swaps };
}

describe("Guardian buys cover on a Hyperliquid position the way Activate does (switch on)", () => {
  it("asks for Hyperliquid's pools on its 0x account, buys once, and writes a Hyperliquid receipt", async () => {
    const asked = keeperRoutes(pool());
    const { d, swaps } = deps(keeperWith({}), 4000);
    const r = await guardianBuy({ ...BTC_LONG, authority: USER.toUpperCase().replace("0X", "0x") }, d);
    expect(r.ok, r.ok ? "" : r.reason).toBe(true);
    expect(asked.map((a) => a.url)).toEqual(["/api/cover/market", "/api/cover/quote", "/api/cover/market"]);
    for (const a of asked) expect(a.body).toMatchObject({ venue: "hyperliquid", authority: USER, symbol: "BTC", side: "long", duration: GUARDIAN.DURATION, demo: false });
    expect(asked[0].body.findOnly).toBe(true);
    expect(asked[2].body).toMatchObject({ buyer: BUYER.toBase58(), quote: "signed-quote" });
    expect(swaps).toHaveLength(1);
    if (!r.ok) return;
    expect(r.receipt).toMatchObject({
      positionSource: "hyperliquid-live",
      positionAuthority: USER,
      positionId: BTC_LONG.id,
      market: pool().pda,
      symbol: "BTC",
      side: "long",
      strike: STRIKE,
      buySig: "SWAP-SIG",
      yesRaw: 1_000_000,
      liqPrice: BTC_LONG.liqPrice,
    });
  });

  it("refuses a pool that settles on Phoenix's price, before any swap", async () => {
    keeperRoutes(pool({ venue: undefined, name: `ABG:BTC:DN:${STRIKE}:${NOW + 3600}:R` }));
    const { d, swaps } = deps(keeperWith({}), 4000);
    const r = await guardianBuy(BTC_LONG, d);
    expect(r).toEqual({ ok: false, reason: "The keeper named a pool on another venue's price. Nothing was bought." });
    expect(swaps).toHaveLength(0);
  });

  it("asks nothing and buys nothing on a stale Hyperliquid price, a keeper hold, or from a keeper that does not sell it", async () => {
    for (const [keeper, why] of [
      [keeperWith({ feedAgeSecs: 30 }), "The BTC price from Hyperliquid is more than 10 s old."],
      [keeperWith({ block: "Cover on BTC (Hyperliquid) opens once the keeper has measured its volatility (about 4 min)." }), "Cover on BTC (Hyperliquid) opens once the keeper has measured its volatility (about 4 min)."],
      [{ risk: {} } as KeeperState, "The keeper is not selling Hyperliquid cover right now."],
    ] as const) {
      const asked = keeperRoutes(pool());
      const { d, swaps } = deps(keeper, 4000);
      expect(await guardianBuy(BTC_LONG, d)).toEqual({ ok: false, reason: why });
      expect(asked).toHaveLength(0);
      expect(swaps).toHaveLength(0);
    }
  });

  it("the model floor reads Hyperliquid's price: a pool priced under the odds of a touch at Hyperliquid's mark is not bought", async () => {
    keeperRoutes(pool());
    // Hyperliquid's mark just above the strike: a touch is near certain, and a 1% pool is far under the floor. Phoenix's
    // BTC price in `deps` is 90,000, where the same pool would look fair.
    const { d, swaps } = deps(keeperWith({ mark: STRIKE * 1.0005, oracle: STRIKE * 1.0005 }), 100);
    expect(await guardianBuy(BTC_LONG, d)).toEqual({ ok: false, reason: MODEL_FLOOR_TEXT });
    expect(swaps).toHaveLength(0);
  });
});

// ---- the receipt afterwards ---------------------------------------------------------------------------

const RECEIPT: PolicyPositionRecord = {
  id: "SWAP-SIG",
  positionSource: "hyperliquid-live",
  positionAuthority: USER,
  positionId: BTC_LONG.id,
  sizeBase: BTC_LONG.sizeBase,
  symbol: "BTC",
  side: "long",
  leverage: BTC_LONG.leverage,
  collateralUsd: BTC_LONG.collateralUsd,
  entryPrice: BTC_LONG.entryPrice,
  liqPrice: BTC_LONG.liqPrice!,
  createdAt: NOW,
};

describe("a Hyperliquid policy's position and words", () => {
  const HL_TICK = { mark: 47_000, oracle: 47_010 };

  it("is rebuilt as a Hyperliquid position on Hyperliquid's price: the live read while it lists it, the record after", () => {
    const rec = recordedPosition(RECEIPT, HL_TICK, "gone");
    expect(rec).toMatchObject({ source: "hyperliquid-live", venue: "hyperliquid", authority: USER, markPrice: 47_000, recorded: "gone", liqPrice: BTC_LONG.liqPrice });
    const live = policyPosition({ policy: RECEIPT, live: [BTC_LONG], tick: HL_TICK, anchor: null });
    expect(live).toMatchObject({ id: BTC_LONG.id, source: "hyperliquid-live", markPrice: 47_000 });
    expect(live?.recorded).toBeUndefined();
    expect(policyPosition({ policy: RECEIPT, live: [], tick: HL_TICK, anchor: null })?.recorded).toBe("gone");
    expect(policyPosition({ policy: RECEIPT, live: null, tick: null, anchor: null })).toBeNull();
  });

  it("covers that Hyperliquid position only: never a Phoenix position with the same id", () => {
    const policy = { exitSig: undefined, endTs: NOW + 3600, symbol: "BTC" as const, side: "long" as const, positionSource: "hyperliquid-live" as const, positionId: BTC_LONG.id };
    expect(coveredByPolicy(BTC_LONG, [policy], NOW)).toBe(true);
    expect(coveredByPolicy({ ...BTC_LONG, source: "phoenix-live" }, [policy], NOW)).toBe(false);
    expect(coveredByPolicy(BTC_LONG, [{ ...policy, positionSource: "phoenix-live" as const }], NOW)).toBe(false);
  });

  it("says Hyperliquid's mark is watched, and how its pool resolves and is checked", () => {
    expect(policyVenue({ positionSource: "hyperliquid-live" })).toBe("hyperliquid");
    expect(policyVenue({ positionSource: "phoenix-live" })).toBe("phoenix");
    expect(keeperWatchLine(true, "hyperliquid")).toBe("The keeper is watching Hyperliquid's mark. Nothing to do for now.");
    expect(keeperWatchLine(true)).toBe("The keeper is watching Phoenix mark and oracle and Pyth. Nothing to do for now.");
    expect(realPoolLine("hyperliquid")).toBe(
      "This is a real pool: it resolves from the keeper's recorded Hyperliquid mark samples, with any stretch the keeper missed judged from Hyperliquid's trade candles, and pays NO only when those trades agree. /proof checks each result against Hyperliquid's trades. There is no simulator on it.",
    );
    expect(realPoolLine("phoenix")).toBe("This is a real pool: it resolves from recorded Phoenix prices only. There is no simulator on it.");
  });

  it("its policy page states Hyperliquid's touch rule, and the numbers in it are the keeper's own", async () => {
    const page = readFileSync(join(__dirname, "..", "src", "app", "cover", "[market]", "policy-page.tsx"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain('{market?.venue === "hyperliquid" ? ( // A Hyperliquid pool');
    expect(page).toContain('sub={market?.venue === "hyperliquid" ? "Hyperliquid mark" : market?.venue === "jupiter" ? "Jupiter oracle" : "mark + oracle"}');
    const { HL_GAP_SECS } = await import("../keeper/hl-watch");
    const { HL_TRADE_BAND_REL } = await import("../src/lib/venues/hyperliquid-check");
    expect(HL_GAP_SECS).toBe(10);
    expect(HL_TOUCH_RULE).toContain(`more than ${HL_GAP_SECS} seconds without samples`);
    // Every percentage the rule states is the band the keeper uses.
    expect(HL_TOUCH_RULE.match(/[\d.]+%/g)).toEqual(Array(2).fill(`${(HL_TRADE_BAND_REL * 100).toFixed(1)}%`));
    expect(HL_TOUCH_RULE).toContain("two minutes through the strike");
    expect(HL_TOUCH_RULE).toContain("in answers Hyperliquid sent on different seconds");
    expect(HL_TOUCH_RULE).toContain("holds the pool for review instead of paying NO");
  }, 30_000); // the first import of keeper/hl-watch builds it cold, which under a full parallel run can pass 5 s
});

describe("the hero and footer name the venue of the position on screen", () => {
  it("Liqback for Phoenix by default, Liqback for Hyperliquid while a Hyperliquid position is loaded", async () => {
    const { brandFor, BRAND_LONG } = await import("../src/lib/brand");
    const { clusterLabelFor, CLUSTER_LABEL } = await import("../src/lib/config");
    expect(brandFor("Phoenix")).toBe(BRAND_LONG);
    expect(brandFor("Hyperliquid")).toBe("Liqback for Hyperliquid");
    expect(clusterLabelFor("Phoenix")).toBe(CLUSTER_LABEL);
    expect(clusterLabelFor("Hyperliquid")).toBe("Position: Hyperliquid mainnet (read-only) · Cover: Solana devnet (mUSDC)");
    const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8").replace(/\s+/g, " ");
    expect(read("src/components/ProtectView.tsx")).toContain('const shownVenue: VenueId = position ? positionVenue(position) : "phoenix";');
    expect(read("src/components/ProtectView.tsx")).toContain('return () => setShownVenue("phoenix");');
    expect(read("src/components/Footer.tsx")).toContain("<VenueClusterLine />");
    expect(read("src/app/cover/[market]/policy-page.tsx")).toContain('const poolVenue = market?.venue ?? "phoenix";');
    expect(read("src/components/Footer.tsx")).toContain("<VenueBrandName />");
  });

  it("a /proof row says 'trades cannot settle it' once", async () => {
    const { expectedOutcomeFromTrades } = await import("../src/lib/venues/hyperliquid-check");
    const t0 = 1_800_000_000 - (1_800_000_000 % 60);
    const candles = [0, 1, 2].map((i) => ({ time: (t0 + i * 60) * 1000, open: 100, high: 100.2, low: 99.9, close: 100, basis: "trade" as const }));
    const v = expectedOutcomeFromTrades({ dir: "UP", strike: 100.3, createdAt: t0, endTs: t0 + 180, touched: false }, candles);
    expect(v.verdict).toBe("unknown");
    expect(v.reason).not.toMatch(/cannot settle/);
  });
});
