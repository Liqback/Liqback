/**
 * Resolution verifier (REAL_MONEY_TEST_PLAN P7 / Block F). For every pool resolved in the last
 * hour it re-derives the outcome on its own, from Phoenix 1-minute mark candles for the pool's
 * window plus the keeper's published touch receipt, and compares it with the side the pool
 * resolved to. It shares no code with the resolver, so a resolver bug cannot hide from it.
 *
 *   yes      a touch receipt exists, or a candle that lies wholly inside [createdAt, endTs]
 *            crossed the strike on the paying side
 *   no       every minute wholly inside the window has a candle, and none of them crossed
 *   unknown  anything else: a gap, a failed read, or a cross only in a candle that straddles
 *            the window's edge (it may have happened outside the window)
 *
 * A mismatch is a resolved side that contradicts a "yes" or "no" verdict. "unknown" is never
 * counted as a mismatch, and never as a match.
 *
 * A demo pool (":D") may resolve YES on a simulated wick (the badged DEMO TOOL), whose receipt is
 * kept by the keeper that ran it. A demo YES with no receipt in this store cannot be checked
 * against candles, so it counts as unknown. A demo NO is checked like any other pool.
 */
import type { PhoenixCandle } from "../src/lib/adapters/phoenix";
import type { KeeperMarket } from "../src/lib/types";

export const VERIFY_EVERY_MS = 5 * 60_000;
/** Pools resolved this long ago or less are checked. */
export const VERIFY_LOOKBACK_SECS = 3600;
const MINUTE = 60;

export type Verdict = "yes" | "no" | "unknown";
export type VerifierCandle = Pick<PhoenixCandle, "time" | "markLow" | "markHigh">;
export type VerifyPool = Pick<KeeperMarket, "pda" | "name" | "dir" | "strike" | "createdAt" | "endTs" | "touch" | "resolved"> &
  Partial<Pick<KeeperMarket, "demo">>;

export interface PoolVerdict {
  verdict: Verdict;
  reason: string;
}

/** What the candles and the receipt say the pool should have resolved to. `candles` null = the read failed. */
export function expectedOutcome(pool: VerifyPool, candles: VerifierCandle[] | null): PoolVerdict {
  if (pool.touch) return { verdict: "yes", reason: "a keeper touch receipt exists" };
  if (candles == null) return { verdict: "unknown", reason: "the candles could not be read" };
  const crossed = (c: VerifierCandle) =>
    pool.dir === "DN" ? Number(c.markLow) <= pool.strike : Number(c.markHigh) >= pool.strike;
  const firstFull = Math.ceil(pool.createdAt / MINUTE) * MINUTE;
  const lastFullEnd = Math.floor(pool.endTs / MINUTE) * MINUTE;
  const byMinute = new Map<number, VerifierCandle>();
  for (const c of candles) {
    const t = Math.floor(Number(c.time) / 1000);
    if (Number.isFinite(t)) byMinute.set(t - (t % MINUTE), c);
  }
  let missing = 0;
  for (let t = firstFull; t + MINUTE <= lastFullEnd; t += MINUTE) {
    const c = byMinute.get(t);
    if (!c) missing += 1;
    else if (crossed(c)) return { verdict: "yes", reason: `the ${new Date(t * 1000).toISOString().slice(11, 16)} UTC candle crossed ${pool.strike}` };
  }
  const edges = [firstFull - MINUTE, lastFullEnd].map((t) => byMinute.get(t)).filter((c): c is VerifierCandle => Boolean(c));
  if (edges.some(crossed)) return { verdict: "unknown", reason: "only a candle straddling the window's edge crossed the strike" };
  if (missing > 0) return { verdict: "unknown", reason: `${missing} minute(s) of the window have no candle` };
  return { verdict: "no", reason: "every minute of the window is covered and none crossed" };
}

export type Comparison = "match" | "mismatch" | "unknown";

export function compareOutcome(pool: VerifyPool, expected: PoolVerdict): Comparison {
  if (!pool.resolved || expected.verdict === "unknown") return "unknown";
  if (pool.demo && !pool.touch && pool.resolved.side === "yes") return "unknown";
  return pool.resolved.side === expected.verdict ? "match" : "mismatch";
}

/** Resolved pools due for a check now. */
export const poolsToVerify = <T extends VerifyPool>(markets: T[], now: number): T[] =>
  markets.filter((m) => m.resolved && now - Math.max(m.endTs, m.resolved.ts) <= VERIFY_LOOKBACK_SECS);

export interface VerifierRun {
  lastRunTs: number;
  checked: number;
  mismatches: number;
  unknown: number;
  details: { pda: string; name: string; resolved: string; expected: Verdict; reason: string }[];
}

/**
 * Check `pools` with `fetchWindow` (candles for [startSec, endSec], or throws). Sequential and
 * bounded by the caller's pool list, so it stays gentle on Phoenix.
 */
export async function verifyPools(
  pools: VerifyPool[],
  fetchWindow: (pool: VerifyPool, startSec: number, endSec: number) => Promise<VerifierCandle[]>,
  now: number,
): Promise<VerifierRun> {
  const run: VerifierRun = { lastRunTs: now, checked: 0, mismatches: 0, unknown: 0, details: [] };
  for (const pool of pools) {
    let candles: VerifierCandle[] | null = null;
    if (!pool.touch) candles = await fetchWindow(pool, pool.createdAt - MINUTE, pool.endTs + MINUTE).catch(() => null);
    const expected = expectedOutcome(pool, candles);
    const cmp = compareOutcome(pool, expected);
    run.checked += 1;
    if (cmp === "unknown") run.unknown += 1;
    if (cmp === "mismatch") {
      run.mismatches += 1;
      run.details.push({ pda: pool.pda, name: pool.name, resolved: pool.resolved!.side, expected: expected.verdict, reason: expected.reason });
    }
  }
  return run;
}
