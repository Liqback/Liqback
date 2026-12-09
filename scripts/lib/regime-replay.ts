/**
 * REGIME_BACKTEST §5 item 8(b, c): replay a price path through the keeper's and the buy page's gates.
 * Shared by tests/regime-replay.test.ts (a synthetic SOL path) and scripts/regime-replay-real.ts
 * (Binance 1-minute history for SOL, BTC and ETH, BUILD_REVIEW_02671a5 decision f's gate).
 *
 * Each step runs what the keeper and the buy page run, from the real modules: the price log, Block C's
 * crisis marks (5 and 60 minutes, high to low) and the volatility regime (keeper/halt.ts,
 * src/lib/risk/regime.ts); the keeper's guard, which pulls its liquidity from every open live pool in
 * CRISIS and from any pool inside the 1% halt zone (keeper/pull.ts `guardOpenPools`); new live pools
 * (strike rules, the 24h limit and ELEVATED rule, 1.3 × busy pricing); and buyers through the sale
 * gates (pulled, touched, regime, last minute, 24h ELEVATED, the model floor at 0.85 × 1.3 × busy).
 * Fills and reserves use the pm-AMM kit's own curve (`quoteSwap` via `solvePremium`). Every pool is
 * live: demo pools are exempt from §5. The asset's base σ is the keeper's own `DEFAULT_VOL[symbol]`,
 * read at each step, so a caller that sets it compares bases through the same code the keeper runs.
 *
 * With `rules: "v2"` (RISK_MODES_V2, PAUSE_REDUCTION_SPEC §4.2) the asset's mode drives the same steps
 * through the keeper's own functions (keeper/halt.ts `nextModeMark`, src/lib/risk/modes.ts): HARD pulls
 * every pool as CRISIS does; the halt/pull zone widens to 1.5% in ELEVATED and 2.5% in SURGE; in SURGE
 * only 1-hour pools open and sell, at strikes at least 4% away (the 5% and 8% presets), seeded at ×1.15
 * and with the page's model floor at ×1.15, and a cover is at most one-third of the usual max payout.
 *
 * Each settled pool also reports what the waterfall needs: `inc`, its premiums net of the 2% swap fee,
 * and `owe`, the claims paid to YES holders (0 when it settles NO). The vault is a closed system, so the
 * LPs' result is inc − owe whether or not the keeper pulled its liquidity early.
 */
import type { MarketAccount } from "@pm-amm/sdk";
import { distanceToStrikePct, haltCheck, inCrisis, openDistancePct, sigmaEffective } from "../../keeper/halt";
import { modelFloorRefusal, openingPriceBps, spotTowardStrike } from "../../src/lib/engine/model-floor";
import { solvePremium, syntheticMarket } from "../../src/lib/engine/quote";
import { chooseStrike, DURATION_SECS, strikeInBand } from "../../src/lib/engine/strikes";
import { marketState } from "../../src/lib/pmamm-kit/pm-amm-helpers";
import { RISK, RISK_MODES } from "../../src/lib/risk/config";
import { dayExposureAllows, daySeedOpen } from "../../src/lib/risk/exposure";
import { busySide, floorMult, seedMult, soldPayoutBySide } from "../../src/lib/risk/pricing";
import { modeHaltPct, modePriceMult, modeSizeFrac, SURGE_MOVE_OPTIONS, surgeSaleBlocker } from "../../src/lib/risk/modes";
import { dayCoverBlocker, lastMinuteBlocker, regimeRefusal } from "../../src/lib/risk/regime";
import { seedFloorNow, type SeedFloorRule } from "../../src/lib/risk/seed-floor";
import type { Dir, DurationPreset, PolicyEvent, Regime, RiskMode, Side, Sym } from "../../src/lib/types";
import { ModeTracker, type RuleSet } from "./mode-replay";

/** A seeded PRNG (mulberry32), so a replay is the same every run. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
  /** Premiums net of the swap fee, raw: the LPs' income from this pool. */
  incRaw: number;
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
export const REPLAY_SEED_USDC = 1000;
/** Keeper capital: 25% of it backs at most three 24h pools of 1,000 at once. */
export const REPLAY_CAPITAL_USDC = 12_000;
/** Buyer arrivals per 15-second step (~12 an hour, across every open pool). */
const BUY_PER_15S = 0.05;

export interface Sale {
  t: number;
  pda: string;
  duration: DurationPreset;
  regime: Regime | null;
  /** v2: the mode at the sale; null under today's rules. */
  mode: RiskMode | null;
  crisisMark: boolean;
  volLevel: Regime | null;
  distPct: number;
  /** Premium paid per $1 of payout bought (the buyer's average price). */
  pricePerDollar: number;
}

/** A pool that settled inside the replay, in USDC, for the waterfall. */
export interface SettledReplayPool {
  pda: string;
  duration: DurationPreset;
  endTs: number;
  /** Premiums net of the 2% swap fee. */
  inc: number;
  /** Claims paid to YES holders (0 when it settled NO). */
  owe: number;
  /** The keeper's seed in the pool. */
  seed: number;
  pulled: "crisis" | "halt-zone" | null;
}

export interface ReplayInput {
  symbol: Sym;
  /** One price per step, `stepSecs` apart, the first at `t0`. */
  prices: number[];
  /** Unix seconds of the first price. */
  t0: number;
  /** Seconds per step: 15 for the synthetic path and the expanded 1-minute bars. A minute is a whole number of steps. */
  stepSecs?: number;
  /** Buyer arrivals and sizes. */
  seed: number;
  /** No new pool opens at or after this time (unix seconds), so every pool can settle inside the path. */
  openUntil?: number;
  /** No new pool opens before this time (unix seconds): the warm-up only measures σ and the ranges. */
  openFrom?: number;
  /**
   * Which pool a buyer picks: "random" (honest flow, the default); "nearest", a buyer who always picks the
   * open pool whose strike is closest to the price; or "foresight", a perfect-foresight bot that buys only
   * a pool the path will touch before it ends (the soonest such touch), and nothing when none will, the
   * upper bound on fast bots. Every buyer still meets every gate.
   */
  pick?: BuyerFlow;
  /** "today" (RISK_MODES_V2 off, the default) or "v2" (the risk modes). */
  rules?: RuleSet;
  /** Earlier 1-minute bars for the crash guard's 24-hour ring (v2), as the keeper's candle backfill fills it. */
  prefill?: { t: number; h: number; l: number }[];
  /** Unix seconds of each price, for a path with gaps; t0 + i × stepSecs when absent. */
  times?: number[];
  /**
   * The seed floor new pools open with (src/lib/risk/seed-floor.ts): "fixed", today's 3% (the default), or
   * "tail" (MODEL_SEED_FLOOR on), through the keeper's own `openingPriceBps`, and only while the regime is
   * NORMAL (`seedFloorNow`), as the keeper applies it.
   */
  seedFloor?: SeedFloorRule;
  /** Study knob: apply "tail" in every regime (the ungated rule the gate was compared with). */
  seedFloorAnyRegime?: boolean;
}

/**
 * Buyer flows. Honest: "random". Adversarial, every one inside the gates the keeper enforces unless said:
 *   "nearest"   always the open pool closest to touching;
 *   "informed"  one buyer in five has perfect 60-minute foresight (pause-study's informed flow): buys a
 *               pool the next hour touches, else none; the rest are random;
 *   "arb"       pause-study's on-chain latency arb, on top of the random flow: it sees the next minute,
 *               and buys straight on chain (no page, so no regime, floor, size, last-minute or SURGE
 *               rule; only a pool with liquidity in it) the max payout of any pool that minute touches;
 *   "foresight" perfect foresight on every buyer, through every gate: the upper bound, stress only.
 */
export type BuyerFlow = "random" | "nearest" | "foresight" | "informed" | "arb";

/** The open pool (not touched, not pulled) whose strike is closest to the price: the stress buyer's pick. */
function nearestToTouch(pools: Pool[], tick: { mark: number; oracle: number }): Pool | undefined {
  let best: Pool | undefined;
  let bestDist = Infinity;
  for (const p of pools) {
    if (p.resolved || p.touched || p.pulled) continue;
    const d = distanceToStrikePct(p.dir, p.strike, tick);
    if (d != null && d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/** The open pool the path touches soonest before it ends, looking ahead: the foresight bot's pick. */
function nextToTouch(pools: Pool[], prices: number[], i: number, now: number, stepSecs: number, horizonSecs = Infinity): Pool | undefined {
  let best: Pool | undefined;
  let bestAt = Infinity;
  for (const p of pools) {
    if (p.resolved || p.touched || p.pulled) continue;
    const last = Math.min(prices.length - 1, i + Math.floor((Math.min(p.endTs - now, horizonSecs)) / stepSecs) - 1);
    for (let j = i + 1; j <= last && j < bestAt; j++) {
      if (p.dir === "DN" ? prices[j] <= p.strike : prices[j] >= p.strike) {
        bestAt = j;
        best = p;
        break;
      }
    }
  }
  return best;
}

export function replayRegime(input: ReplayInput) {
  const { symbol, prices, t0 } = input;
  const stepSecs = input.stepSecs ?? 15;
  const stepsPerMinute = Math.round(60 / stepSecs);
  const buyPerStep = BUY_PER_15S * (stepSecs / 15);
  const openUntil = input.openUntil ?? Infinity;
  const openFrom = input.openFrom ?? -Infinity;
  const r = rng(input.seed ^ 0x5eed);
  const rules: RuleSet = input.rules ?? "today";
  const tracker = new ModeTracker(symbol, rules);
  if (input.prefill) tracker.prefill(input.prefill);
  const log = tracker.log;
  /** Pools not yet resolved: the only ones the gates, the limits and the checks still read. */
  let pools: Pool[] = [];
  const settled: SettledReplayPool[] = [];
  const events: Pick<PolicyEvent, "market" | "kind" | "yes">[] = [];
  const sales: Sale[] = [];
  const violations: string[] = [];
  const stats = {
    steps: 0,
    crisisSteps: 0,
    elevatedSteps: 0,
    pulls: { crisis: 0, "halt-zone": 0 },
    opened: 0,
    openRefused: { crisis: 0, elevated24h: 0, dayLimit: 0, strike: 0, surge: 0 },
    buyRefused: { crisis: 0, pulled: 0, touched: 0, floor: 0, lastMinute: 0, elevated24h: 0, unfilled: 0, surge: 0 },
    /** Steps in each mode (the regime's under today's rules: CRISIS counts as HARD). */
    modeSteps: { NORMAL: 0, ELEVATED: 0, SURGE: 0, HARD: 0 } as Record<RiskMode, number>,
    /** The on-chain arb: buys, premiums paid and payout bought (raw). */
    arb: { buys: 0, paidRaw: 0, payoutRaw: 0 },
    touched: 0,
    paidOutRaw: 0,
    minDistPct: Infinity,
  };
  let n = 0;

  for (let i = 0; i < prices.length; i++) {
    const now = input.times ? input.times[i] : t0 + i * stepSecs;
    const nowMs = now * 1000;
    const px = prices[i];
    const tick = { mark: px, oracle: px };

    // The regime (and with v2 the mode), as keeper/pull.ts `observePrices` and `regimeFor` build them.
    const step = tracker.step(nowMs, px);
    const view = step.regime;
    const realized = step.realized;
    const mode: RiskMode | null = rules === "v2" ? step.mode : null;
    const c = rules === "today" && inCrisis(tracker.crisis, now) ? tracker.crisis : null;
    const sigma = sigmaEffective(symbol, realized);
    if (step.mode) stats.modeSteps[step.mode]++;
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
        settled.push({ pda: p.pda, duration: p.duration, endTs: p.endTs, inc: p.incRaw / 1_000_000, owe: p.touched ? p.soldRaw / 1_000_000 : 0, seed: p.seedUsdc, pulled: p.pulled });
        continue;
      }
      if (p.pulled || p.touched) continue;
      // v2: the halt/pull zone of the mode (1.5% ELEVATED, 2.5% SURGE); HARD is CRISIS.
      const zone = modeHaltPct(mode, RISK.HALT_ZONE_PCT);
      const reason = view.regime === "CRISIS" ? "crisis" : haltCheck({ dir: p.dir, strike: p.strike, openDistPct: p.openDistPct, demo: false }, tick, zone)?.halt ? "halt-zone" : null;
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
      sold ??= soldPayoutBySide(pools.map((p) => ({ pda: p.pda, symbol, dir: p.dir, demo: false, resolved: p.resolved })), events, symbol);
      const hourAgo = log.find((s) => s.t >= nowMs - RISK.BUSY_MOVE_WINDOW_SECS * 1000)?.mark ?? null;
      return busySide({ side, sold, seedUsdc: REPLAY_SEED_USDC, fromPx: hourAgo, nowPx: px });
    };

    // New live pools, once a minute (keeper/core.ts `createPool` and the standing job).
    if (i % stepsPerMinute === 0 && now < openUntil && now >= openFrom) {
      for (const slot of SLOTS) {
        const key = `${slot.side}:${slot.duration}`;
        const live = pools.some((p) => p.slot === key && !p.resolved && !p.pulled && !p.touched && p.endTs - now > DURATION_SECS[slot.duration] / 2);
        if (live) continue;
        if (regimeRefusal(symbol, view)) {
          stats.openRefused.crisis++;
          continue;
        }
        if (dayCoverBlocker(symbol, slot.duration, false, view.regime)) {
          stats.openRefused.elevated24h++;
          continue;
        }
        // SURGE (v2): only 1-hour pools, at the nearest preset at least 4% away.
        if (mode === "SURGE" && !(RISK_MODES.SURGE_PRODUCTS as readonly string[]).includes(slot.duration)) {
          stats.openRefused.surge++;
          continue;
        }
        const movePct = mode === "SURGE" ? (SURGE_MOVE_OPTIONS.find((m) => m >= slot.movePct) ?? SURGE_MOVE_OPTIONS[0]) : slot.movePct;
        if (slot.duration === "24h" && !dayExposureAllows({ daySeedOpenUsdc: daySeedOpen(pools, REPLAY_SEED_USDC), nextSeedUsdc: REPLAY_SEED_USDC, capitalUsdc: REPLAY_CAPITAL_USDC })) {
          stats.openRefused.dayLimit++;
          continue;
        }
        const choice = chooseStrike({ symbol, side: slot.side, liqPrice: null, movePct, spot: px, duration: slot.duration, demo: false, now, pools: [] });
        if ((choice.kind !== "custom" && choice.kind !== "bucket") || !strikeInBand(symbol, slot.side, px, choice.strike, { duration: slot.duration, demo: false })) {
          stats.openRefused.strike++;
          continue;
        }
        if (surgeSaleBlocker(symbol, mode, { duration: slot.duration, demo: false, spot: px, strike: choice.strike })) {
          stats.openRefused.surge++;
          continue;
        }
        const secs = DURATION_SECS[slot.duration];
        // keeper/core.ts `createPool`'s price (mark and oracle are the same price here, so this is
        // `seedPriceBps` at px), with the seed floor the replay runs under.
        const bps = openingPriceBps({ dir: slot.side === "long" ? "DN" : "UP", tick, strike: choice.strike, sigma, secs, mult: seedMult(false, busy(slot.side).mult, modePriceMult(mode)), floor: input.seedFloorAnyRegime ? input.seedFloor : seedFloorNow(input.seedFloor, view.regime) });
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
          seedUsdc: REPLAY_SEED_USDC,
          account: syntheticMarket({ seedUsdc: REPLAY_SEED_USDC, priceBps: bps, durationSecs: secs, now }),
          vaultRaw: REPLAY_SEED_USDC * 1_000_000,
          soldRaw: 0,
          incRaw: 0,
          pulled: null,
          touched: false,
          resolved: null,
        });
        stats.opened++;
      }
    }

    // The on-chain arb (flow "arb"): it sees the next minute and buys, straight on chain, the max payout of
    // any pool with the keeper's liquidity still in it that the minute touches. No page, so no page rule.
    if (input.pick === "arb") {
      for (const p of pools) {
        if (p.resolved || p.touched || p.pulled) continue;
        let hits = false;
        for (let j = i + 1; j <= Math.min(prices.length - 1, i + stepsPerMinute); j++) if (p.dir === "DN" ? prices[j] <= p.strike : prices[j] >= p.strike) hits = true;
        if (!hits) continue;
        const s = marketState(p.account, now);
        for (const want of [RISK.MAX_PAYOUT_PER_COVER_USDC, 250, 100, 50]) {
          const q = solvePremium(p.account, want * 1_000_000, now);
          if (!q || q.premiumRaw >= q.outRaw) continue;
          const net = q.premiumRaw - q.feeRaw;
          p.account = withReserves(p.account, now, s.x + net - q.outRaw, s.y + net);
          p.vaultRaw += net;
          p.soldRaw += q.outRaw;
          p.incRaw += net;
          events.push({ market: p.pda, kind: "buy", yes: q.outRaw / 1_000_000 });
          stats.arb.buys++;
          stats.arb.paidRaw += q.premiumRaw;
          stats.arb.payoutRaw += q.outRaw;
          break;
        }
      }
    }

    // A buyer picks any pool still running on the asset; the gates decide.
    if (r() < buyPerStep) {
      const drawn = pools[Math.floor(r() * pools.length)];
      const informed = input.pick === "informed" && r() < 0.2;
      const p =
        input.pick === "nearest"
          ? (nearestToTouch(pools, tick) ?? drawn)
          : input.pick === "foresight"
            ? nextToTouch(pools, prices, i, now, stepSecs)
            : informed
              ? nextToTouch(pools, prices, i, now, stepSecs, 3600)
              : drawn;
      if (p) {
        const refuse = (why: keyof typeof stats.buyRefused) => {
          stats.buyRefused[why]++;
          return true;
        };
        const s = marketState(p.account, now);
        const blocked =
          (regimeRefusal(symbol, view) != null && refuse("crisis")) ||
          (p.touched && refuse("touched")) ||
          (p.pulled != null && refuse("pulled")) ||
          (lastMinuteBlocker(p.endTs, now) != null && refuse("lastMinute")) ||
          (dayCoverBlocker(symbol, p.duration, false, view.regime) != null && refuse("elevated24h")) ||
          (surgeSaleBlocker(symbol, mode, { duration: p.duration, demo: false, spot: px, strike: p.strike }) != null && refuse("surge")) ||
          (modelFloorRefusal({ poolPrice: s.price, spot: spotTowardStrike(p.dir, tick), strike: p.strike, sigma, secsLeft: p.endTs - now, mult: floorMult(false, busy(p.side).mult, modePriceMult(mode)) }) != null && refuse("floor"));
        if (!blocked) {
          // SURGE: at most one-third of the max payout per cover.
          const payout = Math.min(20 + Math.floor(r() * 280), Math.floor(RISK.MAX_PAYOUT_PER_COVER_USDC * modeSizeFrac(mode)));
          const q = solvePremium(p.account, payout * 1_000_000, now);
          if (!q) refuse("unfilled");
          else {
            const net = q.premiumRaw - q.feeRaw;
            p.account = withReserves(p.account, now, s.x + net - q.outRaw, s.y + net);
            p.vaultRaw += net;
            p.soldRaw += q.outRaw;
            p.incRaw += net;
            events.push({ market: p.pda, kind: "buy", yes: q.outRaw / 1_000_000 });
            const distPct = distanceToStrikePct(p.dir, p.strike, tick)!;
            stats.minDistPct = Math.min(stats.minDistPct, distPct);
            sales.push({
              t: now,
              pda: p.pda,
              duration: p.duration,
              regime: view.regime,
              mode,
              crisisMark: c != null,
              volLevel: rules === "today" ? (tracker.vol?.level ?? null) : null,
              distPct,
              pricePerDollar: q.outRaw > 0 ? q.premiumRaw / q.outRaw : 0,
            });
          }
        }
      }
    }

    // §5 item 8(c), after every step.
    for (const p of pools) if (p.soldRaw > p.vaultRaw + 1) violations.push(`${p.pda} at ${now}: sold ${p.soldRaw} > vault ${p.vaultRaw}`);
    if (daySeedOpen(pools, REPLAY_SEED_USDC) > RISK.MAX_24H_SEED_FRAC * REPLAY_CAPITAL_USDC + 1e-9) violations.push(`24h seed over 25% at ${now}`);
  }
  return { sales, violations, stats, settled, unsettled: pools.length };
}
