/**
 * Buying cover on a Jupiter Perps position (VENUES.JUPITER_ENABLED, off in the build): the page's side.
 *
 * - src/lib/venues/hl-sale.ts with `venue = "jupiter"`: which venue sells a position's cover, the account sent, and the
 *   price, holds, σ and multiplier a Jupiter cover is checked on (Jupiter's oracle, from /state `jupRisk`, never
 *   Phoenix's or Hyperliquid's).
 * - The request schemas: a Jupiter request names a Solana wallet, and only with the switch on.
 * - Guardian's buy (src/lib/guardian/buy.ts) end to end on a recorded Jupiter position, against stubbed keeper routes,
 *   a stubbed pool account and a stubbed swap: what it asks the keeper, what it refuses, and the receipt it writes.
 * - The receipt afterwards: its position rebuilt on Jupiter's oracle, and the policy's words.
 *
 * The position is the recorded 49x SOL long in tests/fixtures/jupiter/positions.json, parsed as the route parses it.
 * Nothing here reads Jupiter, Phoenix or a chain: every request is answered by the test or fails it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";
import { GUARDIAN } from "@/config/guardian";
import { MODEL_FLOOR_TEXT } from "@/lib/engine/model-floor";
import { policyPosition, recordedPosition, type PolicyPositionRecord } from "@/lib/engine/liq";
import { syntheticMarket } from "@/lib/engine/quote";
import { guardianBuy, type BuyDeps } from "@/lib/guardian/buy";
import { coveredByPolicy } from "@/lib/guardian/engine";
import { JUP_TOUCH_RULE, keeperWatchLine, policyVenue, realPoolLine } from "@/lib/policy-face";
import { verifyMargin } from "@/lib/risk/margin";
import { floorMult } from "@/lib/risk/pricing";
import type { HlAssetRisk, KeeperMarket, KeeperState, PerpPosition } from "@/lib/types";
import { floorInputs, hlFeedBlocker, hlSaleHold, hlSigma, hlTick, JUP_NO_DAY_COVER, saleAuthority, saleVenue, saleVenueName } from "@/lib/venues/hl-sale";
import { decodeJupCustody, decodeJupOracle, JUP_CUSTODIES, jupPositionSlots, parseJupPositions, type JupCustody, type JupCustodyName } from "@/lib/venues/jupiter";
import { receiptSource } from "@/lib/venues/meta";
import { VENUE_PREFIX } from "@/lib/venues/pool-name";

vi.mock("@pm-amm/sdk", () => ({ mapAnchorError: () => null }));
// The switch on for this file (it is off in the build: tests/jupiter.test.ts). Cases that need it off pass flags.
vi.mock("@/config/venues", async (orig) => {
  const real = await orig<typeof import("@/config/venues")>();
  return { ...real, VENUES: { ...real.VENUES, JUPITER_ENABLED: true } };
});

type Rpc = { body: { result: { value: ({ data: [string, string] } | null)[] } } };
const REC = JSON.parse(readFileSync(join(__dirname, "fixtures", "jupiter", "positions.json"), "utf8")) as {
  wallets: Record<string, { positions: Rpc }>;
  custodies: { read: Rpc };
  oracles: { read: Rpc };
};
const bytes = (a: { data: [string, string] } | null) => (a ? Uint8Array.from(Buffer.from(a.data[0], "base64")) : null);
const NAMES = Object.keys(JUP_CUSTODIES) as JupCustodyName[];
const CUSTODIES = Object.fromEntries(NAMES.map((n, i) => [n, decodeJupCustody(bytes(REC.custodies.read.body.result.value[i])!)!])) as Record<JupCustodyName, JupCustody>;
const ORACLES = REC.oracles.read.body.result.value.map((a) => decodeJupOracle(bytes(a)!)!);
const WALLET = "HRvTmGuf9JfksCKU32QJCkfMKNsryUEJo7B2J6KfR3Yy";
/** The recorded 49x SOL long, read as the route reads it. */
const SOL_LONG: PerpPosition = parseJupPositions(
  WALLET,
  jupPositionSlots(WALLET),
  REC.wallets[WALLET].positions.body.result.value.map(bytes),
  CUSTODIES,
  { SOL: ORACLES[0], ETH: ORACLES[1], BTC: ORACLES[2] },
)[0];
const BUYER = Keypair.generate().publicKey;
const MARK = SOL_LONG.markPrice;

const jupRisk = (over: Partial<HlAssetRisk> = {}): HlAssetRisk => ({ sigmaEff: 0.9, realizedSigma: 0.5, block: null, mark: MARK, oracle: MARK, hlTs: 1796783125, feedAgeSecs: 2, ...over });
const keeperWith = (sol: Partial<HlAssetRisk> | null, extra: Partial<KeeperState> = {}) =>
  ({ jupRisk: sol ? { SOL: jupRisk(sol) } : {}, ...extra }) as Pick<KeeperState, "risk" | "hlRisk" | "jupRisk">;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the recorded position", () => {
  it("is a SOL long on a Solana wallet, with our liquidation price from Jupiter's accounts", () => {
    expect(SOL_LONG).toMatchObject({ source: "jupiter-live", venue: "jupiter", symbol: "SOL", side: "long", authority: WALLET });
    expect(SOL_LONG.liqPrice).toBeGreaterThan(0);
    expect(SOL_LONG.liqPrice!).toBeLessThan(MARK);
  });
});

describe("which venue sells a position's cover, and the account it sends", () => {
  it("Jupiter's only with the switch on; the base58 wallet as it is", () => {
    expect(saleVenue(SOL_LONG, { JUPITER_ENABLED: false })).toBeNull();
    expect(saleVenue(SOL_LONG, { HYPERLIQUID_ENABLED: true })).toBeNull();
    expect(saleVenue(SOL_LONG)).toBe("jupiter");
    expect(saleVenueName("jupiter")).toBe("Jupiter");
    expect(saleAuthority({ source: "jupiter-live", authority: ` ${WALLET} ` })).toBe(WALLET);
    expect(saleAuthority({ source: "jupiter-live", authority: "0xc7248c27ef69b5970e498dbd23ac2fdda1efb6a1" })).toBeNull();
    expect(receiptSource("jupiter-live")).toBe("jupiter-live");
    expect(() => receiptSource("jupiter-live", { JUPITER_ENABLED: false })).toThrow("Cover is not sold on this venue's positions yet.");
    expect(VENUE_PREFIX.jupiter).toBe("ABG-JP");
  });

  it("a Jupiter request names a Solana wallet, and is refused with the switch off", async () => {
    const { coverMarketSchema, coverQuoteSchema } = await import("../src/lib/server/schemas");
    const live = { symbol: "SOL", side: "long", duration: "1h", demo: false, liqPrice: SOL_LONG.liqPrice, movePct: 3 };
    expect(coverMarketSchema.safeParse({ ...live, venue: "jupiter", authority: WALLET }).success).toBe(true);
    expect(coverMarketSchema.safeParse({ ...live, venue: "jupiter", authority: "0xc7248c27ef69b5970e498dbd23ac2fdda1efb6a1" }).success).toBe(false);
    const quote = { buyer: BUYER.toBase58(), symbol: "SOL", side: "long", duration: "1h", strike: 120, payoutUsdc: 10 };
    expect(coverQuoteSchema.safeParse({ ...quote, venue: "jupiter", authority: WALLET }).success).toBe(true);
    expect(coverQuoteSchema.safeParse({ ...quote, venue: "jupiter", authority: "0xc7248c27ef69b5970e498dbd23ac2fdda1efb6a1" }).success).toBe(false);
    // With the switch off (the build: tests/venues.test.ts) the same request is refused.
    const src = readFileSync(join(__dirname, "..", "src", "lib", "server", "schemas.ts"), "utf8").replace(/\s+/g, " ");
    expect(src).toContain('VENUES.JUPITER_ENABLED && (v.authority == null || !v.authority.startsWith("0x"))');
  });
});

describe("the price, holds and floor a Jupiter cover is checked on: Jupiter's oracle, from /state", () => {
  it("Jupiter's tick, never Hyperliquid's", () => {
    const both = { ...keeperWith({}), hlRisk: { SOL: jupRisk({ mark: 1, oracle: 1 }) } };
    expect(hlTick(both, "SOL", "jupiter")).toEqual({ mark: MARK, oracle: MARK });
    expect(hlTick(both, "SOL")).toEqual({ mark: 1, oracle: 1 });
  });

  it("no sale without a fresh oracle read, or from a keeper that does not sell it, in Jupiter's name", () => {
    expect(hlFeedBlocker(keeperWith({}), "SOL", "jupiter")).toBeNull();
    expect(hlFeedBlocker(keeperWith({ feedAgeSecs: 11 }), "SOL", "jupiter")).toBe("The SOL price from Jupiter is more than 10 s old.");
    expect(hlFeedBlocker(keeperWith({ mark: null, feedAgeSecs: null }), "SOL", "jupiter")).toBe("No live SOL price from Jupiter right now.");
    expect(hlFeedBlocker({ risk: {} } as KeeperState, "SOL", "jupiter")).toBe("The keeper is not selling Jupiter cover right now.");
  });

  it("the keeper's own refusal word for word, and no 24-hour window", () => {
    const held = "Cover on SOL (Jupiter) is paused: volatility is far over its usual level.";
    expect(hlSaleHold(keeperWith({ block: held }), "SOL", "1h", "jupiter")).toBe(held);
    expect(hlSaleHold(keeperWith({}), "SOL", "24h", "jupiter")).toBe(JUP_NO_DAY_COVER);
    expect(JUP_NO_DAY_COVER).toBe("24-hour cover is not offered on Jupiter positions yet. Pick a shorter window.");
  });

  it("σ and the floor are Jupiter's, with none of Phoenix's surcharges", () => {
    expect(hlSigma(keeperWith({ sigmaEff: 1.4 }), "SOL", "jupiter")).toBe(1.4);
    const keeper = {
      jupRisk: { SOL: jupRisk({ sigmaEff: 1.1 }) },
      risk: { SOL: { sigmaEff: 2.5, realizedSigma: 2, crisis: null, busy: { long: { mult: 2 }, short: { mult: 1 } }, mode: { mode: "SURGE" } } },
    } as unknown as KeeperState;
    const pool = { symbol: "SOL" as const, dir: "DN" as const, demo: false, venue: "jupiter" as const };
    expect(floorInputs(pool, keeper, { SOL: { mark: 300, oracle: 300 } })).toEqual({ spot: MARK, sigma: 1.1, mult: floorMult(false, 1, 1) });
  });

  it("the margin check names Jupiter", () => {
    const wrongSide = verifyMargin({ positions: [SOL_LONG], symbol: "SOL", side: "short", payoutUsdc: 10, venueName: "Jupiter" });
    expect(!wrongSide.ok && wrongSide.error).toBe("Jupiter shows a long SOL position, not a short. Cover has to protect the side the position is on.");
  });
});

// ---- Guardian's buy, end to end on a Jupiter position ------------------------------------------------

const NOW = Math.floor(Date.now() / 1000);
const STRIKE = Number((SOL_LONG.liqPrice! * 1.001).toFixed(3));
const pool = (over: Partial<KeeperMarket> = {}): KeeperMarket =>
  ({
    pda: "JPPooL1111111111111111111111111111111111111",
    marketId: 8,
    name: `ABG-JP:SOL:DN:${STRIKE}:${NOW + 3600}:R`,
    symbol: "SOL",
    dir: "DN",
    strike: STRIKE,
    endTs: NOW + 3600,
    demo: false,
    venue: "jupiter",
    ...over,
  }) as KeeperMarket;

function keeperRoutes(market: KeeperMarket) {
  const asked: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    asked.push({ url: String(url), body });
    if (String(url) === "/api/cover/quote") {
      return new Response(JSON.stringify({ ok: true, quote: "signed-quote", payoutUsdc: body.payoutUsdc, capUsdc: 500, collateralUsd: SOL_LONG.collateralUsd, exempt: null, exp: NOW + 60 }));
    }
    if (String(url) === "/api/cover/market") return new Response(JSON.stringify({ ok: true, created: false, market, spot: MARK }));
    throw new Error(`unexpected request ${String(url)}`);
  }) as typeof fetch;
  return asked;
}

function deps(keeper: Pick<KeeperState, "risk" | "hlRisk" | "jupRisk">, priceBps: number) {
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
    // Phoenix's SOL price, far from Jupiter's: a Jupiter pool's floor must not read it.
    prices: { SOL: { symbol: "SOL", mark: 900, oracle: 900, ts: NOW, source: "phoenix-mark" } } as unknown as BuyDeps["prices"],
    premiumCheck: () => null,
  };
  return { d, swaps };
}

describe("Guardian buys cover on a Jupiter position the way Activate does (switch on)", () => {
  it("asks for Jupiter's pools on its wallet, buys once, and writes a Jupiter receipt", async () => {
    const asked = keeperRoutes(pool());
    const { d, swaps } = deps(keeperWith({}), 4000);
    const r = await guardianBuy(SOL_LONG, d);
    expect(r.ok, r.ok ? "" : r.reason).toBe(true);
    expect(asked.map((a) => a.url)).toEqual(["/api/cover/market", "/api/cover/quote", "/api/cover/market"]);
    for (const a of asked) expect(a.body).toMatchObject({ venue: "jupiter", authority: WALLET, symbol: "SOL", side: "long", duration: GUARDIAN.DURATION, demo: false });
    expect(swaps).toHaveLength(1);
    if (!r.ok) return;
    expect(r.receipt).toMatchObject({ positionSource: "jupiter-live", positionAuthority: WALLET, positionId: SOL_LONG.id, market: pool().pda, strike: STRIKE, liqPrice: SOL_LONG.liqPrice });
  });

  it("refuses a pool that settles on another venue's price (Phoenix's or Hyperliquid's), before any swap", async () => {
    for (const other of [pool({ venue: undefined }), pool({ venue: "hyperliquid" })]) {
      keeperRoutes(other);
      const { d, swaps } = deps(keeperWith({}), 4000);
      expect(await guardianBuy(SOL_LONG, d)).toEqual({ ok: false, reason: "The keeper named a pool on another venue's price. Nothing was bought." });
      expect(swaps).toHaveLength(0);
    }
  });

  it("asks nothing on a stale oracle read, a keeper hold, or a keeper that does not sell Jupiter (Hyperliquid's view does not count)", async () => {
    for (const [keeper, why] of [
      [keeperWith({ feedAgeSecs: 30 }), "The SOL price from Jupiter is more than 10 s old."],
      [keeperWith({ block: "Cover on SOL (Jupiter) opens once the keeper has measured its volatility (about 4 min)." }), "Cover on SOL (Jupiter) opens once the keeper has measured its volatility (about 4 min)."],
      [{ risk: {}, hlRisk: { SOL: jupRisk() } } as unknown as KeeperState, "The keeper is not selling Jupiter cover right now."],
    ] as const) {
      const asked = keeperRoutes(pool());
      const { d, swaps } = deps(keeper, 4000);
      expect(await guardianBuy(SOL_LONG, d)).toEqual({ ok: false, reason: why });
      expect(asked).toHaveLength(0);
      expect(swaps).toHaveLength(0);
    }
  });

  it("the model floor reads Jupiter's oracle: a pool priced under the odds of a touch there is not bought", async () => {
    keeperRoutes(pool());
    const { d, swaps } = deps(keeperWith({ mark: STRIKE * 1.0005, oracle: STRIKE * 1.0005 }), 100);
    expect(await guardianBuy(SOL_LONG, d)).toEqual({ ok: false, reason: MODEL_FLOOR_TEXT });
    expect(swaps).toHaveLength(0);
  });
});

// ---- the receipt afterwards ---------------------------------------------------------------------------

const RECEIPT: PolicyPositionRecord = {
  id: "SWAP-SIG",
  positionSource: "jupiter-live",
  positionAuthority: WALLET,
  positionId: SOL_LONG.id,
  sizeBase: SOL_LONG.sizeBase,
  symbol: "SOL",
  side: "long",
  leverage: SOL_LONG.leverage,
  collateralUsd: SOL_LONG.collateralUsd,
  entryPrice: SOL_LONG.entryPrice,
  liqPrice: SOL_LONG.liqPrice!,
  createdAt: NOW,
};

describe("a Jupiter policy's position and words", () => {
  const TICK = { mark: 140, oracle: 140 };

  it("is rebuilt as a Jupiter position on Jupiter's oracle: the live read while it lists it, the record after", () => {
    expect(recordedPosition(RECEIPT, TICK, "gone")).toMatchObject({ source: "jupiter-live", venue: "jupiter", authority: WALLET, markPrice: 140, recorded: "gone" });
    expect(policyPosition({ policy: RECEIPT, live: [SOL_LONG], tick: TICK, anchor: null })).toMatchObject({ id: SOL_LONG.id, source: "jupiter-live" });
    expect(policyPosition({ policy: RECEIPT, live: [], tick: TICK, anchor: null })?.recorded).toBe("gone");
  });

  it("covers that Jupiter position only", () => {
    const policy = { exitSig: undefined, endTs: NOW + 3600, symbol: "SOL" as const, side: "long" as const, positionSource: "jupiter-live" as const, positionId: SOL_LONG.id };
    expect(coveredByPolicy(SOL_LONG, [policy], NOW)).toBe(true);
    expect(coveredByPolicy({ ...SOL_LONG, source: "phoenix-live" }, [policy], NOW)).toBe(false);
  });

  it("says Jupiter's oracle is watched, and how its pool resolves and is checked", () => {
    expect(policyVenue({ positionSource: "jupiter-live" })).toBe("jupiter");
    expect(keeperWatchLine(true, "jupiter")).toBe("The keeper is watching Jupiter's oracle. Nothing to do for now.");
    expect(realPoolLine("jupiter")).toBe(
      "This is a real pool: it resolves from the keeper's recorded reads of Jupiter's oracle, with any stretch the keeper missed judged from Pyth's candles, and pays NO only when Pyth's prices agree. /proof checks each result against those reads and Pyth. There is no simulator on it.",
    );
    expect(JUP_TOUCH_RULE).toContain("two different on-chain publish times");
    expect(JUP_TOUCH_RULE).toContain("price, publish time, oracle account and slot");
    expect(JUP_TOUCH_RULE).toContain("holds the pool for review instead of paying NO");
    expect(JUP_TOUCH_RULE).toContain("more than 10 seconds without reads");
    expect(JUP_TOUCH_RULE).toContain("or could not be read");
  });

  it("its policy page, /proof and the cover card name Jupiter's oracle; the hero says Liqback for Jupiter", async () => {
    const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8").replace(/\s+/g, " ");
    expect(read("src/app/cover/[market]/policy-page.tsx")).toContain('market?.venue === "jupiter" ? "Jupiter oracle"');
    expect(read("src/app/cover/[market]/policy-page.tsx")).toContain("{JUP_TOUCH_RULE}");
    expect(read("src/app/proof/ProofView.tsx")).toContain('<HlCrossCheck markets={state.markets} venue="jupiter" />');
    expect(read("src/app/proof/HlCrossCheck.tsx")).toContain("needs the account&apos;s history from an archive node");
    expect(read("src/components/CoverCard.tsx")).toContain(`"Jupiter's oracle"`);
    const { brandFor } = await import("../src/lib/brand");
    expect(brandFor("Jupiter")).toBe("Liqback for Jupiter");
  });
});
