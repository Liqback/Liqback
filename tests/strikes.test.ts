import { describe, expect, it } from "vitest";
import {
  bucketStrikes,
  chooseStrike,
  LIVE_5M_MIN_STRIKE,
  LIVE_5M_TOO_CLOSE,
  LIVE_HALT_ZONE,
  LIVE_IN_HALT_ZONE,
  minStrikeDistance,
  STRIKE_BAND_MIN,
  strikeInBand,
  CREATE_PAD_SECS,
  defaultTrigger,
  DURATION_SECS,
  liqDistance,
  maxJoinableLeft,
  moveOptions,
  roundStrike,
  strikeBounds,
  type PoolCandidate,
} from "@/lib/engine/strikes";
import { demoPosition, distanceToLiqPct, liqPriceIsolated } from "@/lib/engine/liq";

const NOW = 2_000_000_000;
const pool = (over: Partial<PoolCandidate>): PoolCandidate => ({
  pda: "p",
  symbol: "SOL",
  dir: "DN",
  strike: 97,
  endTs: NOW + 300,
  demo: true,
  touched: false,
  resolved: false,
  ...over,
});
const base = { symbol: "SOL" as const, spot: 100, duration: "5m" as const, demo: true, now: NOW, pools: [] };

describe("liquidation maths", () => {
  it("25x isolated long is wiped 4% below entry; short 4% above", () => {
    expect(liqPriceIsolated("long", 100, 25)).toBeCloseTo(96, 9);
    expect(liqPriceIsolated("short", 100, 25)).toBeCloseTo(104, 9);
  });
  it("distance to liq is positive on the safe side for both directions", () => {
    expect(distanceToLiqPct("long", 100, 96)).toBeCloseTo(4, 9);
    expect(distanceToLiqPct("short", 100, 104)).toBeCloseTo(4, 9);
    expect(distanceToLiqPct("long", 100, null)).toBeNull();
  });
  it("builds the 25x Long SOL demo perp with $500 margin", () => {
    const p = demoPosition({ entryPrice: 70, openedAt: 0 }, 70.7, 70.72);
    expect(p.collateralUsd).toBe(500);
    expect(p.leverage).toBe(25);
    expect(p.liqPrice).toBeCloseTo(67.2, 9);
    expect(p.unrealizedPnlUsd).toBeCloseTo((12_500 / 70) * 0.7, 6);
    expect(p.source).toBe("simulated");
  });
});

describe("strike grid", () => {
  it("rounds toward the safe side: up for longs, down for shorts", () => {
    expect(roundStrike("SOL", 67.5312, "long")).toBe(67.54);
    expect(roundStrike("SOL", 67.5312, "short")).toBe(67.53);
    expect(roundStrike("BTC", 91234.2, "long")).toBe(91235);
    expect(roundStrike("SOL", 67.54, "long")).toBe(67.54);
  });
  it("adds the ±0.25% bucket only for 5m Fast", () => {
    expect(bucketStrikes("SOL", "long", 100, "5m", true).map((b) => b.strike)).toEqual([99.75, 97, 95, 92, 88]);
    expect(bucketStrikes("SOL", "long", 100, "1h", true).map((b) => b.strike)).toEqual([97, 95, 92, 88]);
    expect(bucketStrikes("SOL", "short", 100, "1h", true).map((b) => b.strike)).toEqual([103, 105, 108, 112]);
  });
  it("REGIME_BACKTEST §5 item 2: the ±0.25% 5m bucket is demo-grade only; a live 5m pool has none", () => {
    expect(bucketStrikes("SOL", "long", 100, "5m", false).map((b) => b.strike)).toEqual([97, 95, 92, 88]);
    expect(bucketStrikes("SOL", "short", 100, "5m", false).map((b) => b.strike)).toEqual([103, 105, 108, 112]);
    expect(bucketStrikes("SOL", "long", 100, "1h", false).map((b) => b.strike)).toEqual([97, 95, 92, 88]);
  });
});

describe("REGIME_BACKTEST §5 item 2: live 5m Fast strikes sit at least 1.5% away", () => {
  const live = { symbol: "SOL" as const, spot: 100, duration: "5m" as const, demo: false, now: NOW, pools: [] };
  it("the minimum is 1.5% for a live 5m pool, the 1% halt zone for other live windows, the band's 0.2% for demo", () => {
    expect(LIVE_5M_MIN_STRIKE).toBeCloseTo(0.015, 12);
    expect(LIVE_HALT_ZONE).toBeCloseTo(0.01, 12);
    expect(minStrikeDistance("5m", false)).toBeCloseTo(0.015, 12);
    expect(minStrikeDistance("5m", true)).toBe(STRIKE_BAND_MIN);
    expect(minStrikeDistance("15m", true)).toBe(STRIKE_BAND_MIN);
    expect(minStrikeDistance("15m", false)).toBeCloseTo(0.01, 12);
    expect(minStrikeDistance("24h", false)).toBeCloseTo(0.01, 12);
  });
  it("a live 5m price-move trigger under 1.5% is refused; 1.5% and up opens; demo keeps 1%", () => {
    const r = chooseStrike({ ...live, side: "long", liqPrice: null, movePct: 1 });
    expect(r).toEqual({ kind: "uninsurable", reason: LIVE_5M_TOO_CLOSE });
    expect(chooseStrike({ ...live, side: "short", liqPrice: null, movePct: 1 }).kind).toBe("uninsurable");
    expect(chooseStrike({ ...live, side: "long", liqPrice: null, movePct: 2 })).toEqual({ kind: "custom", strike: 98 });
    expect(chooseStrike({ ...live, side: "long", liqPrice: null, movePct: 1.5 })).toEqual({ kind: "custom", strike: 98.5 });
    expect(chooseStrike({ ...live, demo: true, side: "long", liqPrice: null, movePct: 1 })).toEqual({ kind: "custom", strike: 99 });
    // Other live windows: the trigger must clear the flat 1% halt zone (§5 item 2), so the 1% move is refused.
    expect(chooseStrike({ ...live, duration: "15m", side: "long", liqPrice: null, movePct: 1 })).toEqual({ kind: "uninsurable", reason: LIVE_IN_HALT_ZONE });
    expect(chooseStrike({ ...live, duration: "24h", side: "short", liqPrice: null, movePct: 1 })).toEqual({ kind: "uninsurable", reason: LIVE_IN_HALT_ZONE });
    expect(chooseStrike({ ...live, duration: "15m", side: "long", liqPrice: null, movePct: 2 })).toEqual({ kind: "custom", strike: 98 });
  });
  it("a live 5m liquidation trigger closer than 1.5% is refused; a farther one opens at the buffer", () => {
    // Liquidation 1.5% under spot: the strike would sit 1.0% away.
    expect(chooseStrike({ ...live, side: "long", liqPrice: 98.5 })).toEqual({ kind: "uninsurable", reason: LIVE_5M_TOO_CLOSE });
    // The same position on a 1h window: its ~1.0% strike is inside the 1% halt zone, so refused too.
    expect(chooseStrike({ ...live, duration: "1h", side: "long", liqPrice: 98.5 })).toEqual({ kind: "uninsurable", reason: LIVE_IN_HALT_ZONE });
    // Liquidation 2% under spot on 1h: the buffer strike is 1.5% away and opens.
    expect(chooseStrike({ ...live, duration: "1h", side: "long", liqPrice: 98 }).kind).toBe("custom");
    // A demo 5m pool keeps the Fast bucket.
    expect(chooseStrike({ ...live, demo: true, side: "long", liqPrice: 98.5 })).toEqual({ kind: "bucket", strike: 99.75, offset: 0.0025 });
    // Liquidation 2.5% under spot: the buffer strike is 2.0% away.
    expect(chooseStrike({ ...live, side: "long", liqPrice: 97.5 })).toEqual({ kind: "custom", strike: 97.99 });
    // 25x (liq −4%) lands on the −3% bucket, live or demo.
    expect(chooseStrike({ ...live, side: "long", liqPrice: 96 })).toEqual({ kind: "bucket", strike: 97, offset: 0.03 });
  });
  it("the keeper's last check refuses a live 5m strike under 1.5% and keeps the band otherwise", () => {
    expect(strikeInBand("SOL", "long", 100, 99, { duration: "5m", demo: false })).toBe(false);
    expect(strikeInBand("SOL", "long", 100, 98.5, { duration: "5m", demo: false })).toBe(true);
    expect(strikeInBand("SOL", "short", 100, 101.49, { duration: "5m", demo: false })).toBe(false);
    expect(strikeInBand("SOL", "short", 100, 101.5, { duration: "5m", demo: false })).toBe(true);
    expect(strikeInBand("SOL", "long", 100, 99.75, { duration: "5m", demo: true })).toBe(true);
    // Other live windows: strictly outside the 1% halt zone, measured from the strike as the halt check does.
    expect(strikeInBand("SOL", "long", 100, 99, { duration: "15m", demo: false })).toBe(false);
    expect(strikeInBand("SOL", "long", 100, 98.9, { duration: "15m", demo: false })).toBe(true);
    expect(strikeInBand("SOL", "short", 100, 101.01, { duration: "1h", demo: false })).toBe(false);
    expect(strikeInBand("SOL", "short", 100, 101.02, { duration: "1h", demo: false })).toBe(true);
    expect(strikeInBand("SOL", "long", 100, 99, { duration: "15m", demo: true })).toBe(true);
    expect(strikeInBand("SOL", "long", 100, 99)).toBe(true);
  });
  it("an existing live 5m pool is still joined (the halt zone, not the strike rule, closes it)", () => {
    const p = { pda: "x", symbol: "SOL" as const, dir: "DN" as const, strike: 98.5, endTs: NOW + 300, demo: false, touched: false, resolved: false };
    expect(chooseStrike({ ...live, side: "long", liqPrice: null, movePct: 1.5, pools: [p] })).toMatchObject({ kind: "existing", strike: 98.5 });
  });
});

describe("chooseStrike", () => {
  it("applies the 0.5% pre-liquidation buffer", () => {
    const { lo, hi } = strikeBounds("long", 96);
    expect(lo).toBeCloseTo(96.48, 9);
    expect(hi).toBeCloseTo(97.44, 9);
    const s = strikeBounds("short", 104);
    expect(s.hi).toBeCloseTo(103.48, 9);
  });

  it("25x long (liq −4%) lands on the shared −3% bucket, not the pricier −0.25% one", () => {
    const c = chooseStrike({ ...base, side: "long", liqPrice: 96 });
    expect(c).toEqual({ kind: "bucket", strike: 97, offset: 0.03 });
  });

  it("25x short (liq +4%) lands on the +3% bucket", () => {
    const c = chooseStrike({ ...base, side: "short", liqPrice: 104 });
    expect(c).toEqual({ kind: "bucket", strike: 103, offset: 0.03 });
  });

  it("falls back to a custom strike at the buffer when no bucket is within 1.5%", () => {
    // 10x long: liq at 90. Buckets 88 (below liq) and 92 (2.2% above) both fail.
    const c = chooseStrike({ ...base, duration: "1h", side: "long", liqPrice: 90 });
    expect(c.kind).toBe("custom");
    if (c.kind === "custom") {
      expect(c.strike).toBe(90.45);
      expect(c.strike).toBeGreaterThanOrEqual(90 * 1.005);
    }
  });

  it("joins an open pool that qualifies instead of fragmenting liquidity", () => {
    const c = chooseStrike({ ...base, side: "long", liqPrice: 96, pools: [pool({ pda: "live", strike: 96.9 })] });
    expect(c.kind).toBe("existing");
    if (c.kind === "existing") expect(c.pool.pda).toBe("live");
  });

  it("prefers the qualifying pool closest to liquidation (cheapest valid cover)", () => {
    const pools = [pool({ pda: "far", strike: 97.4 }), pool({ pda: "near", strike: 96.6 })];
    const c = chooseStrike({ ...base, side: "long", liqPrice: 96, pools });
    expect(c.kind === "existing" && c.pool.pda).toBe("near");
  });

  it("for a short too, the qualifying pool nearest liquidation: the highest strike, not the lowest (P0-6, decision c)", () => {
    // Short at 100, liquidated at 104: qualifying strikes sit 0.5–1.5% under 104, i.e. 102.44–103.48.
    const pools = [pool({ pda: "far", dir: "UP", strike: 102.6 }), pool({ pda: "near", dir: "UP", strike: 103.4 })];
    const c = chooseStrike({ ...base, side: "short", liqPrice: 104, pools });
    expect(c.kind === "existing" && c.pool.pda).toBe("near");
    // With no pool and no bucket in the band, the new strike is the nearest to liquidation on the safe side.
    const live = { ...base, demo: false, duration: "1h" as const };
    expect(chooseStrike({ ...live, side: "short", liqPrice: 106.6 })).toEqual({ kind: "custom", strike: 106.06 });
    expect(chooseStrike({ ...live, side: "long", liqPrice: 93.4 })).toEqual({ kind: "custom", strike: 93.87 });
  });

  it("never joins a pool that is touched, resolved, nearly expired, wrong side, or outside the buffer", () => {
    const rejects = [
      pool({ touched: true }),
      pool({ resolved: true }),
      pool({ endTs: NOW + 60 }),
      pool({ dir: "UP" }),
      pool({ strike: 96.2 }), // inside the 0.5% buffer: could pay late
      pool({ strike: 98.5 }), // more than 1.5% from liq: overpriced
      pool({ demo: false }), // a real pool is never mixed with demo cover
      pool({ symbol: "BTC" }),
    ];
    for (const p of rejects) {
      expect(chooseStrike({ ...base, side: "long", liqPrice: 96, pools: [p] }).kind).toBe("bucket");
    }
  });

  it("refuses positions that cannot be insured", () => {
    expect(chooseStrike({ ...base, side: "long", liqPrice: null }).kind).toBe("uninsurable");
    // price already inside the buffer above liq
    expect(chooseStrike({ ...base, side: "long", liqPrice: 99.8 }).kind).toBe("uninsurable");
    expect(chooseStrike({ ...base, side: "short", liqPrice: 100.2 }).kind).toBe("uninsurable");
  });
});

describe("price-move cover (trigger decoupled from the liquidation line)", () => {
  const noLiq = { ...base, duration: "1h" as const, liqPrice: null };

  it("places the barrier the chosen % from the live price, on the safe-side grid", () => {
    expect(chooseStrike({ ...noLiq, side: "long", movePct: 3 })).toEqual({ kind: "custom", strike: 97 });
    expect(chooseStrike({ ...noLiq, side: "short", movePct: 5 })).toEqual({ kind: "custom", strike: 105 });
    expect(chooseStrike({ ...noLiq, symbol: "BTC", spot: 54_321, side: "long", movePct: 2 })).toEqual({
      kind: "custom",
      strike: 53_235, // 53,234.58 rounded up toward the price
    });
  });

  it("covers an account whose liquidation price is missing or absurdly far", () => {
    // A cross-margin Phoenix account: SOL short with liq at 9,744 against a 68.75 mark.
    const far = { ...base, duration: "1h" as const, spot: 68.75, side: "short" as const, liqPrice: 9744.09 };
    const liqCover = chooseStrike(far);
    expect(liqCover.kind).toBe("uninsurable");
    if (liqCover.kind === "uninsurable") expect(liqCover.reason).toMatch(/price-move trigger/);
    expect(chooseStrike({ ...far, movePct: 3 })).toEqual({ kind: "custom", strike: 70.81 });
    expect(chooseStrike({ ...noLiq, side: "long" }).kind).toBe("uninsurable");
  });

  it("joins a shared pool within 15% of the requested move, closest first", () => {
    const pools = [
      pool({ pda: "wide", strike: 96.6, endTs: NOW + 3000 }), // 3.4% away: within 15% of a 3% move
      pool({ pda: "tight", strike: 97.1, endTs: NOW + 3000 }),
      pool({ pda: "other", strike: 95, endTs: NOW + 3000 }), // a 5% pool is a different product
    ];
    const c = chooseStrike({ ...noLiq, side: "long", movePct: 3, pools });
    expect(c.kind === "existing" && c.pool.pda).toBe("tight");
    const five = chooseStrike({ ...noLiq, side: "long", movePct: 5, pools });
    expect(five.kind === "existing" && five.pool.pda).toBe("other");
    expect(chooseStrike({ ...noLiq, side: "long", movePct: 1, pools }).kind).toBe("custom");
  });

  it("never joins a touched, resolved, expiring, wrong-side or wrong-mode pool", () => {
    const rejects = [
      pool({ touched: true, endTs: NOW + 3000 }),
      pool({ resolved: true, endTs: NOW + 3000 }),
      pool({ endTs: NOW + 600 }), // under half of a 1h window left
      pool({ dir: "UP", endTs: NOW + 3000 }),
      pool({ demo: false, endTs: NOW + 3000 }),
      pool({ symbol: "ETH", endTs: NOW + 3000 }),
    ];
    for (const p of rejects) {
      expect(chooseStrike({ ...noLiq, side: "long", movePct: 3, pools: [p] }).kind).toBe("custom");
    }
  });

  it("a trigger past the liquidation line falls back to liquidation cover", () => {
    // 25x long: liq at 96. A -5% trigger (95) would pay after the position is gone.
    const c = chooseStrike({ ...base, side: "long", liqPrice: 96, movePct: 5 });
    expect(c).toEqual({ kind: "bucket", strike: 97, offset: 0.03 });
    // ...and a pool beyond the buffer is never joined for a nearer trigger.
    const near = chooseStrike({ ...base, side: "long", liqPrice: 96, movePct: 3.5, pools: [pool({ strike: 96.2 })] });
    expect(near).toEqual({ kind: "custom", strike: 96.5 });
  });

  it("rejects trigger distances outside the supported range", () => {
    expect(chooseStrike({ ...noLiq, side: "long", movePct: 0.1 }).kind).toBe("uninsurable");
    expect(chooseStrike({ ...noLiq, side: "long", movePct: 40 }).kind).toBe("uninsurable");
  });

  it("offers only the triggers that sit before the liquidation line", () => {
    expect(liqDistance("long", 100, 96)).toBeCloseTo(0.04, 9);
    expect(liqDistance("short", 100, 104)).toBeCloseTo(0.04, 9);
    expect(liqDistance("long", 100, null)).toBeNull();
    expect(moveOptions("long", 100, 96)).toEqual([1, 2, 3]);
    expect(moveOptions("short", 100, 104)).toEqual([1, 2, 3]);
    expect(moveOptions("long", 100, null)).toEqual([1, 2, 3, 5, 8]);
    expect(moveOptions("long", 100, 99)).toEqual([]);
  });

  it("starts a leveraged position on liquidation cover and a far one on a 3% move", () => {
    expect(defaultTrigger("long", 100, 96)).toBe("liq");
    expect(defaultTrigger("long", 100, 88)).toBe("liq");
    expect(defaultTrigger("long", 100, 50)).toBe(3);
    expect(defaultTrigger("short", 68.75, 9744.09)).toBe(3);
    expect(defaultTrigger("long", 100, null)).toBe(3);
  });
});

describe("a pool is joinable from the second it is created", () => {
  // Regression: a new pool lives for window + CREATE_PAD_SECS, but the join rule capped
  // remaining life at window * 1.05. For its first seconds a 5m pool (325 s left > 315 s) was
  // invisible, so a quick retry or a second trader opened a duplicate and split the seed.
  for (const duration of ["5m", "15m", "1h", "24h"] as const) {
    it(`${duration}: liquidation cover joins a pool created one second ago`, () => {
      const fresh = pool({ pda: "fresh", strike: 97, endTs: NOW + DURATION_SECS[duration] + CREATE_PAD_SECS - 1 });
      const c = chooseStrike({ ...base, duration, side: "long", liqPrice: 96, pools: [fresh] });
      expect(c).toEqual({ kind: "existing", pool: fresh, strike: 97 });
    });
  }

  it("price-move cover joins a pool created one second ago", () => {
    const fresh = pool({ pda: "fresh", strike: 98, endTs: NOW + 300 + CREATE_PAD_SECS - 1 });
    const c = chooseStrike({ ...base, side: "long", liqPrice: null, movePct: 2, pools: [fresh] });
    expect(c).toMatchObject({ kind: "existing", strike: 98 });
  });

  it("still refuses a much longer pool for a short window", () => {
    expect(maxJoinableLeft(300)).toBe(330);
    const long = pool({ pda: "1h", strike: 97, endTs: NOW + 3600 });
    const c = chooseStrike({ ...base, side: "long", liqPrice: 96, pools: [long] });
    expect(c.kind).toBe("bucket");
    const justOver = pool({ pda: "over", strike: 97, endTs: NOW + 331 });
    expect(chooseStrike({ ...base, side: "long", liqPrice: 96, pools: [justOver] }).kind).toBe("bucket");
  });
});
