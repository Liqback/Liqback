/**
 * Crash test (F4): what the open pools would pay if prices moved `shockPct` in a
 * straight line over `durationSecs`, starting now. Pure and deterministic, so the
 * `/safety` page and `scripts/stress-sim.ts` (P0-3) give the same answer on the
 * same pools.
 *
 * - A long-cover pool (DN) touches when a drop reaches its strike, a short-cover
 *   pool (UP) when a rise does, and only if that happens before the pool ends.
 *   A pool the keeper already saw touch pays whatever the shock.
 * - A touched pool pays every YES held outside it 1 mUSDC from its own vault.
 *   Pools are isolated: one pool's vault never pays another pool's YES.
 * - The LPs of a touched pool get back vault − owed; their loss is at most their
 *   seed. The keeper's part of that is its share of the LP shares.
 * - A vault short of its payout by less than 0.01 mUSDC is rounding dust (see
 *   DUST_MAX_RAW in src/config/safety.ts): the pool counts as covered, and the
 *   exact shortfall is kept per pool and totalled in `dustUsd`, never hidden.
 *
 * Simulation only: it uses the live pool numbers, not a forecast of how buyers
 * or the keeper would act during the move.
 */
import type { Dir, Sym } from "../types";
import { backingStatus, RAW_PER_USDC, type LedgerPool } from "./ledger";

export interface CrashPool {
  pda: string;
  symbol: Sym;
  dir: Dir;
  strike: number;
  endTs: number;
  /** Already touched (settles YES whatever happens next). */
  touched: boolean;
  /** mUSDC in the pool's vault, null when it could not be read. */
  vaultUsd: number | null;
  /** YES held outside the pool, null when it could not be read. */
  owedUsd: number | null;
  /** All LPs' deposits, null when unknown. */
  seedUsd: number | null;
  /** Keeper LP shares ÷ all LP shares. */
  keeperShare: number | null;
}

export interface CrashInput {
  pools: CrashPool[];
  /** Price per asset at the start of the move. */
  spot: Partial<Record<Sym, number>>;
  /** −30 = every asset falls 30%; +20 = every asset rises 20%. */
  shockPct: number;
  durationSecs: number;
  now: number;
  /** Keeper capital before the move (free mUSDC + seeds in open pools), null when unknown. */
  keeperCapitalUsd: number | null;
  /** Assets that move; the rest stay flat. Default: all three together (the correlated case). */
  symbols?: Sym[];
}

export interface CrashPoolResult {
  pda: string;
  symbol: Sym;
  dir: Dir;
  strike: number;
  /** Touches during the move (or had already touched). */
  touches: boolean;
  /** Seconds into the move when the price reaches the strike (0 = already there), null when it never does. */
  touchAtSecs: number | null;
  /** mUSDC paid to YES holders, null when unknown. */
  payoutUsd: number | null;
  /** The vault holds the payout, or all of it but rounding dust: null when unknown, true for a pool that does not touch. */
  covered: boolean | null;
  /** mUSDC the vault is short of the payout (0 when it holds it all, or the pool does not touch), null when unknown. */
  shortUsd: number | null;
  /** Short by more than 0 and less than 0.01 mUSDC: rounding dust, counted as covered. */
  dust: boolean;
  /** LPs' result if it settles YES (negative = loss), 0 when it does not touch. */
  lpResultUsd: number | null;
  keeperResultUsd: number | null;
  /** No price for this pool's asset: it is left out. */
  noSpot: boolean;
}

export interface CrashResult {
  shockPct: number;
  durationSecs: number;
  pools: CrashPoolResult[];
  touchedPools: number;
  payoutsUsd: number | null;
  /** Every touched pool's vault holds its payout, or all of it but rounding dust (null when any touched pool is unknown). */
  allCovered: boolean | null;
  /** The rounding dust the touched vaults are short of their payouts, in all (0 when none). */
  dustUsd: number;
  /** Sum of LP losses over touched pools (positive number). */
  lpLossUsd: number | null;
  /** Net keeper result over touched pools (negative = loss). */
  keeperResultUsd: number | null;
  keeperCapitalLeftUsd: number | null;
  /** Assets with pools but no starting price. */
  missingSpot: Sym[];
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** The crash test's view of ledger pools (the /safety page, scripts/safety-check.ts and scripts/stress-sim.ts all use it). */
export function crashPools(pools: LedgerPool[]): CrashPool[] {
  return pools.map((p) => ({
    pda: p.pda,
    symbol: p.symbol,
    dir: p.dir,
    strike: p.strike,
    endTs: p.endTs,
    touched: p.touched,
    vaultUsd: p.backingUsd,
    owedUsd: p.owedUsd,
    seedUsd: p.seedUsd,
    keeperShare: p.keeperShare,
  }));
}

/** When a straight-line move of `shockPct` over `duration` from `spot` first reaches `strike` (null: never). */
export function touchTime(dir: Dir, strike: number, spot: number, shockPct: number, duration: number): number | null {
  if (!(spot > 0) || !(strike > 0) || !Number.isFinite(shockPct)) return null;
  if (dir === "DN" ? spot <= strike : spot >= strike) return 0;
  const end = spot * (1 + shockPct / 100);
  if (dir === "DN" ? end > strike : end < strike) return null;
  // spot·(1 + shock·t/duration) = strike
  return Math.max(0, Math.min(duration, ((strike / spot - 1) / (shockPct / 100)) * duration));
}

export function crashTest(input: CrashInput): CrashResult {
  const moving = new Set<Sym>(input.symbols ?? ["SOL", "BTC", "ETH"]);
  const missing = new Set<Sym>();
  const pools: CrashPoolResult[] = input.pools.map((p) => {
    const spot = input.spot[p.symbol];
    const shock = moving.has(p.symbol) ? input.shockPct : 0;
    const noSpot = !(spot != null && spot > 0) && !p.touched;
    if (noSpot) missing.add(p.symbol);
    const t = p.touched ? 0 : noSpot ? null : touchTime(p.dir, p.strike, spot as number, shock, input.durationSecs);
    // A pool past its end can no longer touch: its barrier window has closed.
    const left = Math.max(0, p.endTs - input.now);
    const touches = p.touched || (left > 0 && t != null && t <= left);
    if (!touches) {
      return { pda: p.pda, symbol: p.symbol, dir: p.dir, strike: p.strike, touches, touchAtSecs: null, payoutUsd: 0, covered: true, shortUsd: 0, dust: false, lpResultUsd: 0, keeperResultUsd: 0, noSpot };
    }
    const known = p.vaultUsd != null && p.owedUsd != null;
    // Compared in raw 6-dp units, so 0.01 is exactly 10_000 and never a float edge.
    const vaultRaw = known ? Math.round((p.vaultUsd as number) * RAW_PER_USDC) : 0;
    const owedRaw = known ? Math.round((p.owedUsd as number) * RAW_PER_USDC) : 0;
    const backing = known ? backingStatus(vaultRaw, owedRaw) : null;
    // No LP left in the pool (liquidity pulled): nobody's deposit is exposed.
    const lp =
      p.seedUsd === 0 ? 0 : known && p.seedUsd != null ? round6(Math.max(-p.seedUsd, (p.vaultUsd as number) - (p.owedUsd as number) - p.seedUsd)) : null;
    return {
      pda: p.pda,
      symbol: p.symbol,
      dir: p.dir,
      strike: p.strike,
      touches,
      touchAtSecs: t,
      payoutUsd: known ? (p.owedUsd as number) : null,
      covered: backing == null ? null : backing !== "underfunded",
      shortUsd: known ? Math.max(0, owedRaw - vaultRaw) / RAW_PER_USDC : null,
      dust: backing === "dust",
      lpResultUsd: lp,
      keeperResultUsd: lp != null && p.keeperShare != null ? round6(lp * p.keeperShare) : null,
      noSpot,
    };
  });
  const hit = pools.filter((r) => r.touches);
  const total = (xs: (number | null)[]) => (xs.some((x) => x == null) ? null : round6(xs.reduce<number>((a, x) => a + (x as number), 0)));
  const keeperResult = total(hit.map((r) => r.keeperResultUsd));
  const lpResults = hit.map((r) => (r.lpResultUsd == null ? null : Math.max(0, -r.lpResultUsd)));
  return {
    shockPct: input.shockPct,
    durationSecs: input.durationSecs,
    pools,
    touchedPools: hit.length,
    payoutsUsd: total(hit.map((r) => r.payoutUsd)),
    allCovered: hit.some((r) => r.covered == null) ? null : hit.every((r) => r.covered),
    dustUsd: round6(hit.reduce((a, r) => a + (r.dust ? (r.shortUsd as number) : 0), 0)),
    lpLossUsd: total(lpResults),
    keeperResultUsd: keeperResult,
    keeperCapitalLeftUsd: keeperResult == null || input.keeperCapitalUsd == null ? null : round6(input.keeperCapitalUsd + keeperResult),
    missingSpot: [...missing],
  };
}
