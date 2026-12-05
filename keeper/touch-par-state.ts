/**
 * Pull-to-par bookkeeping (no chain, no SDK): what the keeper has already done on a touched pool,
 * and the refusals that need no RPC read. keeper/touch-par.ts sends the swap; this decides whether
 * it may even look.
 */
import { CASHOUT } from "../src/config/cashout";
import { parKey, type ParSkipReason } from "../src/lib/engine/touch-par";
import { loadStore, type StoredMarket } from "./store";

export interface ParRecord {
  key: string;
  /** "sent": a swap went out (sig once it confirmed; error if the confirmation was lost). "failed": the program refused it. */
  state: "sent" | "failed";
  attempts: number;
  ts: number;
  usdcInRaw: number;
  minOutRaw: number;
  priceBefore: number;
  priceAfter: number;
  capBinding: boolean;
  sig?: string;
  error?: string;
}

/** What the keeper last decided about a touched pool it did not trade (throttles re-checks). */
export interface ParCheck {
  key: string;
  reason: ParSkipReason;
  atMs: number;
}

export type ParMarket = StoredMarket & { par?: ParRecord; parCheck?: ParCheck };

export interface ParOptions {
  /** Probe V7 only: accept a forced (simulated) touch. The keeper loop never passes it. */
  acceptSimulatedTouch?: boolean;
  /** Defaults to CASHOUT.TOUCH_PAR_ENABLED. */
  enabled?: boolean;
}

/**
 * Keys this keeper has traded on, or tried to, and will not trade on again. Only a swap the program
 * refused (so it never landed) frees its key, and only until TOUCH_PAR_MAX_ATTEMPTS. A send whose
 * confirmation was lost keeps its key: it may have landed.
 */
export function parDoneKeys(markets: Iterable<ParMarket> = Object.values(loadStore().markets) as ParMarket[]): Set<string> {
  const out = new Set<string>();
  for (const m of markets) {
    const p = m.par;
    if (!p) continue;
    const retryable = p.state === "failed" && p.attempts < CASHOUT.TOUCH_PAR_MAX_ATTEMPTS;
    if (!retryable) out.add(p.key);
  }
  return out;
}

/** The refusals that need no chain read, in order. Null means: read the pool and plan. */
export function parPrecheck(m: StoredMarket, opts: ParOptions = {}, nowMs = Date.now()): ParSkipReason | null {
  const pm = m as ParMarket;
  const key = parKey(m.pda, m.endTs);
  if (!(opts.enabled ?? CASHOUT.TOUCH_PAR_ENABLED)) return "disabled";
  if (m.demo) return "demo-pool";
  if (!m.touch) return "not-touched";
  if (m.touch.simulated && !opts.acceptSimulatedTouch) return "simulated-touch";
  if (m.resolved) return "resolved";
  if (parDoneKeys().has(key)) return "already-done";
  if (pm.parCheck?.key === key && nowMs - pm.parCheck.atMs < CASHOUT.TOUCH_PAR_RECHECK_MS) return pm.parCheck.reason;
  return null;
}
