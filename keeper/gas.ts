/**
 * Fee-sponsorship budget (pure, no I/O).
 *
 * A burner that holds faucet mUSDC but no devnet SOL gets a small SOL grant from
 * the keeper. One grant pays for about four first trades (each opens a token
 * account). Grants are capped three ways, so the keeper's own SOL, which it
 * needs to open and settle pools, cannot be drained:
 *   - one grant per wallet per hour,
 *   - a lifetime cap per wallet,
 *   - a daily SOL budget across all wallets (GAS_DAILY_BUDGET_SOL), on top of
 *     an hourly cap on the number of grants.
 */
import { DAY, waitWords } from "./limits";

export const GAS_WINDOW_SECS = 3600;
/** Grants one wallet may receive per hour. */
export const GAS_WALLET_GRANTS = 1;
/** Grants one wallet may receive, ever. */
export const GAS_WALLET_LIFETIME = 5;
/** Grants across all wallets per hour. */
export const GAS_TOTAL_GRANTS = 60;
/** SOL per grant: about four first trades (each opens a token account). */
export const GAS_GRANT_SOL = 0.012;
/** Default daily budget across all wallets when GAS_DAILY_BUDGET_SOL is not set. */
export const GAS_DAILY_BUDGET_SOL = 0.25;

/** Stored shape: wallet → unix seconds of each grant in the last day (a bare number in stores written before v0.1.1). */
export type GasLog = Record<string, number | number[]>;

/** Drop grants older than a day; normalise the legacy single-number shape. */
export function pruneGasLog(log: GasLog | undefined, now: number): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const [wallet, v] of Object.entries(log ?? {})) {
    const recent = (Array.isArray(v) ? v : [v]).filter((ts) => Number.isFinite(ts) && ts <= now + 5 && now - ts < DAY);
    if (recent.length) out[wallet] = recent;
  }
  return out;
}

export interface GasRefusal {
  error: string;
  /** Seconds until a grant could be given; null when never (the lifetime cap). */
  retryAfter: number | null;
}

/**
 * Why a grant is refused right now, or null when one may be sent. `log` must already be pruned;
 * `lifetime` is how many grants this wallet has ever had.
 */
export function gasRefusal(
  log: Record<string, number[]>,
  wallet: string,
  now: number,
  opts: { lifetime: number; dailyBudgetSol: number },
): GasRefusal | null {
  if (opts.lifetime >= GAS_WALLET_LIFETIME) {
    return {
      error: `This wallet has used all ${GAS_WALLET_LIFETIME} of its sponsored fee top-ups. Add devnet SOL to it (for example from faucet.solana.com) to keep trading.`,
      retryAfter: null,
    };
  }
  const mine = (log[wallet] ?? []).filter((ts) => now - ts < GAS_WINDOW_SECS);
  if (mine.length >= GAS_WALLET_GRANTS) {
    const wait = Math.max(1, Math.min(...mine) + GAS_WINDOW_SECS - now);
    return {
      error: `This wallet has had its sponsored fee top-up for this hour. The next one frees up in ${waitWords(wait)}.`,
      retryAfter: wait,
    };
  }
  const all = Object.values(log).flat();
  const lastHour = all.filter((ts) => now - ts < GAS_WINDOW_SECS);
  if (lastHour.length >= GAS_TOTAL_GRANTS) {
    const wait = Math.max(1, Math.min(...lastHour) + GAS_WINDOW_SECS - now);
    return { error: `Fee sponsorship is busy. Try again in ${waitWords(wait)}.`, retryAfter: wait };
  }
  const perDay = Math.floor(opts.dailyBudgetSol / GAS_GRANT_SOL + 1e-9);
  if (all.length >= perDay) {
    const wait = all.length ? Math.max(1, Math.min(...all) + DAY - now) : DAY;
    return { error: `Today's fee sponsorship budget is used up. It frees up in ${waitWords(wait)}.`, retryAfter: wait };
  }
  return null;
}
