/**
 * REGIME_BACKTEST §5 item 8(b) and 8(c): replay a price path through the gates, and assert
 *   (b) no sale happens while CRISIS is active, and no live pool sells within 1% of its strike;
 *   (c) soldPayout ≤ vaultBalance for every pool after every step.
 *
 * NOT the fixture replay. §5 item 8(b) names `regime-backtest/data/SOLUSDT-1m-2022-11.csv` (Nov 6–14
 * 2022). That file is not in this repo or the docs bundle, and nothing is downloaded, so the real-data
 * replay is not run. This test replays a SYNTHETIC, seeded nine-day SOL path shaped like that week
 * (a calm start, two crash legs, choppy high volatility, a pump, fast wicks and a slow slide) at
 * 15-second steps. It shows the gates hold on a path built to set every one of them off; it is no
 * evidence about the real week.
 *
 * Each step runs what the keeper and the buy page run, from the real modules: the price log, Block C's
 * crisis marks (5 and 60 minutes, high to low) and the volatility regime (keeper/halt.ts,
 * src/lib/risk/regime.ts); the keeper's guard, which pulls its liquidity from every open live pool in
 * CRISIS and from any pool inside the 1% halt zone (keeper/pull.ts `guardOpenPools`); new live pools
 * (strike rules, the 24h limit and ELEVATED rule, 1.3 × busy pricing); and buyers through the sale
 * gates (pulled, touched, regime, last minute, 24h ELEVATED, the model floor at 0.85 × 1.3 × busy).
 * Fills and reserves use the pm-AMM kit's own curve (`quoteSwap` via `solvePremium`). Every pool is
 * live: demo pools are exempt from §5.
 */
import type { MarketAccount } from "@pm-amm/sdk";
import { describe, expect, it } from "vitest";
import {
  CRISIS_LONG_WINDOW_SECS,
  distanceToStrikePct,
  haltCheck,
  inCrisis,
  largestMove,
  openDistancePct,
  realizedSigma,
  recordSample,
  sigmaEffective,
  updateCrisis,
  type CrisisMark,
  type PriceSample,
} from "../keeper/halt";
import { DEFAULT_VOL, seedPriceBps } from "../src/lib/engine/barrier";
import { modelFloorRefusal, spotTowardStrike } from "../src/lib/engine/model-floor";
import { solvePremium, syntheticMarket } from "../src/lib/engine/quote";
import { chooseStrike, DURATION_SECS, strikeInBand } from "../src/lib/engine/strikes";
import { marketState } from "../src/lib/pmamm-kit/pm-amm-helpers";
import { RISK } from "../src/lib/risk/config";
import { dayExposureAllows, daySeedOpen } from "../src/lib/risk/exposure";
import { busySide, floorMult, seedMult, soldPayoutBySide } from "../src/lib/risk/pricing";
import { dayCoverBlocker, lastMinuteBlocker, nextVolMark, regimeOf, regimeRefusal, volLevel, type VolMark } from "../src/lib/risk/regime";
import type { Dir, DurationPreset, PolicyEvent, Regime, Side } from "../src/lib/types";

// ---- a seeded synthetic path ---------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STEP_SECS = 15;
const T0 = 1_667_692_800; // Sun Nov 6 2022 00:00 UTC: the week the fixture covers (the prices here are synthetic)
const BASE = DEFAULT_VOL.SOL;
const H = 3600;

/** Segments: hours, σ as a multiple of base, and the total drift (log) over the segment. */
const SEGMENTS: { hours: number; sigmaX: number; drift: number }[] = [
  { hours: 30, sigmaX: 0.7, drift: 0 }, // calm
  { hours: 6, sigmaX: 3, drift: Math.log(0.82) }, // first crash leg
  { hours: 24, sigmaX: 2.2, drift: Math.log(0.9) }, // choppy
  { hours: 6, sigmaX: 3.5, drift: Math.log(0.8) }, // second leg
  { hours: 44, sigmaX: 1.6, drift: Math.log(1.05) }, // elevated
  { hours: 6, sigmaX: 2.5, drift: Math.log(1.15) }, // pump
  { hours: 100, sigmaX: 0.8, drift: 0 }, // calm tail, with the wicks and the slow slide below
];

/** Price shocks on top of the segments: a quick 1.8% wick down and back, and a slow 5% slide over 50 minutes. */
function shock(secs: number): number {
  const wick = (at: number) => {
    const d = secs - at;
    if (d < 0 || d > 180) return 0;
    return Math.log(1 - 0.018 * (d <= 90 ? d / 90 : (180 - d) / 90));
  };
  const slide = (at: number) => {
    const d = secs - at;
    if (d < 0) return 0;
    return Math.log(1 - 0.05 * Math.min(1, d / 3000));
  };
  return wick(12 * H) + wick(140 * H) + wick(170 * H) + slide(190 * H) + wick(205 * H);
}

function buildPath(seed: number): number[] {
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const out: number[] = [];
  let logPx = Math.log(32);
  let secs = 0;
  for (const seg of SEGMENTS) {
    const steps = (seg.hours * H) / STEP_SECS;
    const sd = seg.sigmaX * BASE * Math.sqrt(STEP_SECS / (365 * 24 * H));
    for (let i = 0; i < steps; i++) {
      logPx += seg.drift / steps + sd * gauss();
      out.push(Math.exp(logPx + shock(secs)));
      secs += STEP_SECS;
    }
  }
  return out;
}

// ---- pools on the pm-AMM curve -------------------------------------------------------------------

const I80F48 = BigInt(1) << BigInt(48);
const toFixed = (v: number): bigint => {
  const whole = Math.floor(v);
  return BigInt(whole) * I80F48 + BigInt(Math.floor((v - whole) * 2 ** 48));
};
const ts = (n: number) => ({ toNumber: () => n });

/** The account after the pool's reserves change at `now` (the program accrues, then trades). */
function withReserves(m: MarketAccount, now: number, x: number, y: number): MarketAccount {
  return { ...m, lastAccrualTs: ts(now), reserveYes: toFixed(Math.max(0, x)), reserveNo: toFixed(Math.max(0, y)) } as unknown as MarketAccount;
}

interface Pool {
  pda: string;
  slot: string;
  side: Side;
  dir: Dir;
  duration: DurationPreset;
  /** Always false: every pool here is live. */
  demo: false;
  strike: number;
  openDistPct: number;
  createdAt: number;
  endTs: number;
  seedUsdc: number;
  account: MarketAccount;
  /** mUSDC in the pool's vault, raw. */
  vaultRaw: number;
  /** YES held by buyers, raw: each pays $1 on a touch. */
  soldRaw: number;
  pulled: "crisis" | "halt-zone" | null;
  touched: boolean;
  resolved: { side: "yes" | "no" } | null;
}

const SLOTS: { side: Side; duration: DurationPreset; movePct: number }[] = [
  { side: "long", duration: "5m", movePct: 2 },
  { side: "short", duration: "5m", movePct: 2 },
  { side: "long", duration: "15m", movePct: 2 },
  { side: "short", duration: "15m", movePct: 2 },
  { side: "long", duration: "1h", movePct: 3 },
  { side: "short", duration: "1h", movePct: 3 },
  { side: "long", duration: "24h", movePct: 5 },
  { side: "short", duration: "24h", movePct: 5 },
];
const SEED_USDC = 1000;
/** Keeper capital: 25% of it backs at most three 24h pools of 1,000 at once. */
const CAPITAL_USDC = 12_000;
/** Buyer arrivals per 15-second step (~12 an hour, across every open pool). */
const BUY_PER_STEP = 0.05;

interface Sale {
  t: number;
  pda: string;
  duration: DurationPreset;
  regime: Regime | null;
  crisisMark: boolean;
  volLevel: Regime | null;
  distPct: number;
}

function replay(seed: number) {
  const prices = buildPath(seed);
  const r = rng(seed ^ 0x5eed);
  const log: PriceSample[] = [];
  let crisis: CrisisMark | null = null;
  let vol: VolMark | null = null;
  /** Pools not yet resolved: the only ones the gates, the limits and the checks still read. */
  let pools: Pool[] = [];
  const events: Pick<PolicyEvent, "market" | "kind" | "yes">[] = [];
  const sales: Sale[] = [];
  const violations: string[] = [];
  const stats = {
    steps: 0,
    crisisSteps: 0,
    elevatedSteps: 0,
    pulls: { crisis: 0, "halt-zone": 0 },
    opened: 0,
    openRefused: { crisis: 0, elevated24h: 0, dayLimit: 0, strike: 0 },
    buyRefused: { crisis: 0, pulled: 0, touched: 0, floor: 0, lastMinute: 0, elevated24h: 0, unfilled: 0 },
    touched: 0,
    paidOutRaw: 0,
    minDistPct: Infinity,
  };
  let n = 0;

  for (let i = 0; i < prices.length; i++) {
    const now = T0 + i * STEP_SECS;
    const nowMs = now * 1000;
    const px = prices[i];
    const tick = { mark: px, oracle: px };
    recordSample(log, { t: nowMs, mark: px, oracle: px });

    // The regime, as keeper/pull.ts `observePrices` and `regimeFor` build it.
    crisis = updateCrisis(crisis, largestMove(log, nowMs), now, largestMove(log, nowMs, CRISIS_LONG_WINDOW_SECS));
    const realized = realizedSigma(log, nowMs);
    vol = nextVolMark(vol, volLevel(realized, BASE), now);
    const c = inCrisis(crisis, now) ? crisis : null;
    const view = regimeOf({ symbol: "SOL", crisis: c ? { movePct: c.movePct, feed: c.feed, windowMins: c.windowMins } : null, vol, realized, base: BASE, feedAgeSecs: 0 });
    const sigma = sigmaEffective("SOL", realized);
    stats.steps++;
    if (view.regime === "CRISIS") stats.crisisSteps++;
    if (view.regime === "ELEVATED") stats.elevatedSteps++;

    // Touches, expiries, then the keeper's guard (keeper/pull.ts `guardOpenPools`).
    for (const p of pools) {
      if (p.resolved) continue;
      if (!p.touched && (p.dir === "DN" ? px <= p.strike : px >= p.strike)) {
        p.touched = true;
        stats.touched++;
      }
      if (now >= p.endTs) {
        p.resolved = { side: p.touched ? "yes" : "no" };
        if (p.touched) {
          if (p.soldRaw > p.vaultRaw) violations.push(`${p.pda} pays ${p.soldRaw} from a vault of ${p.vaultRaw}`);
          stats.paidOutRaw += p.soldRaw;
          p.vaultRaw -= p.soldRaw;
        }
        continue;
      }
      if (p.pulled || p.touched) continue;
      const reason = view.regime === "CRISIS" ? "crisis" : haltCheck({ dir: p.dir, strike: p.strike, openDistPct: p.openDistPct, demo: false }, tick, RISK.HALT_ZONE_PCT)?.halt ? "halt-zone" : null;
      if (reason) {
        // The keeper withdraws its shares and redeems the pairs: buyers' YES stays backed in the vault.
        const s = marketState(p.account, now);
        p.vaultRaw -= Math.min(s.x, s.y);
        p.account = withReserves(p.account, now, 0, 0);
        p.pulled = reason;
        stats.pulls[reason]++;
      }
    }

    if (pools.some((p) => p.resolved)) {
      pools = pools.filter((p) => !p.resolved);
      const open = new Set(pools.map((p) => p.pda));
      for (let k = events.length - 1; k >= 0; k--) if (!open.has(events[k].market)) events.splice(k, 1);
    }

    let sold: { long: number; short: number } | null = null;
    const busy = (side: Side) => {
      sold ??= soldPayoutBySide(pools.map((p) => ({ pda: p.pda, symbol: "SOL" as const, dir: p.dir, demo: false, resolved: p.resolved })), events, "SOL");
      const hourAgo = log.find((s) => s.t >= nowMs - RISK.BUSY_MOVE_WINDOW_SECS * 1000)?.mark ?? null;
      return busySide({ side, sold, seedUsdc: SEED_USDC, fromPx: hourAgo, nowPx: px });
    };

    // New live pools, once a minute (keeper/core.ts `createPool` and the standing job).
    if (i % 4 === 0) {
      for (const slot of SLOTS) {
        const key = `${slot.side}:${slot.duration}`;
        const live = pools.some((p) => p.slot === key && !p.resolved && !p.pulled && !p.touched && p.endTs - now > DURATION_SECS[slot.duration] / 2);
        if (live) continue;
        if (regimeRefusal("SOL", view)) {
          stats.openRefused.crisis++;
          continue;
        }
        if (dayCoverBlocker("SOL", slot.duration, false, view.regime)) {
          stats.openRefused.elevated24h++;
          continue;
        }
        if (slot.duration === "24h" && !dayExposureAllows({ daySeedOpenUsdc: daySeedOpen(pools, SEED_USDC), nextSeedUsdc: SEED_USDC, capitalUsdc: CAPITAL_USDC })) {
          stats.openRefused.dayLimit++;
          continue;
        }
        const choice = chooseStrike({ symbol: "SOL", side: slot.side, liqPrice: null, movePct: slot.movePct, spot: px, duration: slot.duration, demo: false, now, pools: [] });
        if ((choice.kind !== "custom" && choice.kind !== "bucket") || !strikeInBand("SOL", slot.side, px, choice.strike, { duration: slot.duration, demo: false })) {
          stats.openRefused.strike++;
          continue;
        }
        const secs = DURATION_SECS[slot.duration];
        const bps = seedPriceBps(px, choice.strike, sigma, secs, seedMult(false, busy(slot.side).mult));
        pools.push({
          pda: `pool-${++n}`,
          slot: key,
          side: slot.side,
          dir: slot.side === "long" ? "DN" : "UP",
          duration: slot.duration,
          demo: false,
          strike: choice.strike,
          openDistPct: openDistancePct(px, choice.strike)!,
          createdAt: now,
          endTs: now + secs,
          seedUsdc: SEED_USDC,
          account: syntheticMarket({ seedUsdc: SEED_USDC, priceBps: bps, durationSecs: secs, now }),
          vaultRaw: SEED_USDC * 1_000_000,
          soldRaw: 0,
          pulled: null,
          touched: false,
          resolved: null,
        });
        stats.opened++;
      }
    }

    // A buyer picks any pool still running on the asset; the gates decide.
    if (r() < BUY_PER_STEP) {
      const p = pools[Math.floor(r() * pools.length)];
      if (p) {
        const refuse = (why: keyof typeof stats.buyRefused) => {
          stats.buyRefused[why]++;
          return true;
        };
        const s = marketState(p.account, now);
        const blocked =
          (regimeRefusal("SOL", view) != null && refuse("crisis")) ||
          (p.touched && refuse("touched")) ||
          (p.pulled != null && refuse("pulled")) ||
          (lastMinuteBlocker(p.endTs, now) != null && refuse("lastMinute")) ||
          (dayCoverBlocker("SOL", p.duration, false, view.regime) != null && refuse("elevated24h")) ||
          (modelFloorRefusal({ poolPrice: s.price, spot: spotTowardStrike(p.dir, tick), strike: p.strike, sigma, secsLeft: p.endTs - now, mult: floorMult(false, busy(p.side).mult) }) != null && refuse("floor"));
        if (!blocked) {
          const payout = 20 + Math.floor(r() * 280);
          const q = solvePremium(p.account, payout * 1_000_000, now);
          if (!q) refuse("unfilled");
          else {
            const net = q.premiumRaw - q.feeRaw;
            p.account = withReserves(p.account, now, s.x + net - q.outRaw, s.y + net);
            p.vaultRaw += net;
            p.soldRaw += q.outRaw;
            events.push({ market: p.pda, kind: "buy", yes: q.outRaw / 1_000_000 });
            const distPct = distanceToStrikePct(p.dir, p.strike, tick)!;
            stats.minDistPct = Math.min(stats.minDistPct, distPct);
            sales.push({ t: now, pda: p.pda, duration: p.duration, regime: view.regime, crisisMark: c != null, volLevel: vol?.level ?? null, distPct });
          }
        }
      }
    }

    // §5 item 8(c), after every step.
    for (const p of pools) if (p.soldRaw > p.vaultRaw + 1) violations.push(`${p.pda} at ${now}: sold ${p.soldRaw} > vault ${p.vaultRaw}`);
    if (daySeedOpen(pools, SEED_USDC) > RISK.MAX_24H_SEED_FRAC * CAPITAL_USDC + 1e-9) violations.push(`24h seed over 25% at ${now}`);
  }
  return { sales, violations, stats };
}

describe("REGIME_BACKTEST §5 item 8(b, c): replay through the gates (synthetic path; the Nov 6–14 2022 fixture is not here)", () => {
  for (const seed of [1, 2]) {
    it(`seed ${seed}: no sale in CRISIS, none within 1% of the strike, 24h within its limit, and every pool's payout backed after every step`, () => {
      const { sales, violations, stats } = replay(seed);

      // The path does what it was built to: it sets off every gate the assertions are about.
      expect(stats.crisisSteps).toBeGreaterThan(100);
      expect(stats.elevatedSteps).toBeGreaterThan(100);
      expect(stats.pulls.crisis).toBeGreaterThan(0);
      expect(stats.pulls["halt-zone"]).toBeGreaterThan(0);
      expect(stats.openRefused.crisis).toBeGreaterThan(0);
      expect(stats.buyRefused.crisis).toBeGreaterThan(0);
      expect(stats.openRefused.elevated24h + stats.buyRefused.elevated24h).toBeGreaterThan(0);
      expect(stats.touched).toBeGreaterThan(0);
      expect(sales.length).toBeGreaterThan(100);

      // (b) No sale while CRISIS is active, by any measure: the regime, Block C's mark, the volatility level.
      expect(sales.filter((s) => s.regime === "CRISIS" || s.crisisMark || s.volLevel === "CRISIS")).toEqual([]);
      // (b) No live pool sells within 1% of its strike.
      expect(sales.filter((s) => !(s.distPct > RISK.HALT_ZONE_PCT))).toEqual([]);
      // §5 item 4: no 24h sale in ELEVATED.
      expect(sales.filter((s) => s.duration === "24h" && s.regime === "ELEVATED")).toEqual([]);
      // (c) soldPayout ≤ vaultBalance for every pool after every step, and the 24h seed within 25% of capital.
      expect(violations).toEqual([]);
    }, 120_000);
  }
});
