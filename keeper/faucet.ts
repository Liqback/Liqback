/**
 * Airbag's own test-fund fallback (pure, no I/O). FINAL_SWEEP B6 / MASTER_DEV_HANDOFF D1.
 *
 * Predict's devnet faucet funds a new burner with mUSDC. When it rate-limits (judges in one office
 * share an IP, and every fresh private window is a new wallet), the visitor can ask the keeper
 * instead: 250 test mUSDC plus the existing fee grant (./gas GAS_GRANT_SOL) in one transaction.
 * The keeper's SOL is what keeps pools opening and settling, so the grants are capped three ways:
 *   - once per wallet, ever,
 *   - FAUCET_HOURLY_GRANTS across all wallets per hour,
 *   - FAUCET_DAILY_BUDGET_SOL of keeper SOL per day across all wallets: the fee grant plus the
 *     rent of the wallet's new token account, as each grant actually spent it.
 * The keeper also never sends below its SOL floor or below one pool's seed of mUSDC (keeper/core.ts).
 * A wallet funded here is a visitor like any other; nothing marks it as a test wallet.
 */
import { DAY, waitWords } from "./limits";
import { GAS_GRANT_SOL } from "./gas";

/** Test mUSDC per grant. */
export const FAUCET_USDC = 250;
/** The fee SOL that comes with it: the same grant ./gas sends a wallet out of SOL. */
export const FAUCET_GRANT_SOL = GAS_GRANT_SOL;
/** Rent-exempt minimum of an SPL token account (165 bytes), paid by the keeper when the wallet has none. */
export const TOKEN_ACCOUNT_RENT_SOL = 0.00203928;
export const FAUCET_WINDOW_SECS = 3600;
/** Grants across all wallets per hour. */
export const FAUCET_HOURLY_GRANTS = 20;
/** Keeper SOL the fallback may spend per day, across all wallets. */
export const FAUCET_DAILY_BUDGET_SOL = 0.1;
/** A wallet holding at least this much mUSDC is already funded: it gets nothing. */
export const FAUCET_FUNDED_USDC = 10;

/** One grant: when, and the keeper SOL it spent (fee grant + token-account rent). */
export interface FaucetGrant {
  ts: number;
  sol: number;
}
/** Stored shape: wallet → its one grant. Kept for good, so "once per wallet" outlives a day. */
export type FaucetLog = Record<string, FaucetGrant>;

/** Keeper SOL one grant spends, before it is sent: the fee grant when the wallet needs it, plus the token account when it has none. */
export function faucetSolCost(opts: { needsSol: boolean; hasTokenAccount: boolean }): number {
  return (opts.needsSol ? FAUCET_GRANT_SOL : 0) + (opts.hasTokenAccount ? 0 : TOKEN_ACCOUNT_RENT_SOL);
}

/** Keep only well-formed entries (a store written by hand or by an older keeper may hold junk). */
export function cleanFaucetLog(log: unknown, now: number): FaucetLog {
  const out: FaucetLog = {};
  if (!log || typeof log !== "object") return out;
  for (const [wallet, v] of Object.entries(log as Record<string, unknown>)) {
    const g = v as Partial<FaucetGrant> | null;
    if (!g || typeof g.ts !== "number" || !Number.isFinite(g.ts) || g.ts > now + 5) continue;
    const sol = typeof g.sol === "number" && Number.isFinite(g.sol) && g.sol >= 0 ? g.sol : FAUCET_GRANT_SOL + TOKEN_ACCOUNT_RENT_SOL;
    out[wallet] = { ts: g.ts, sol };
  }
  return out;
}

export interface FaucetRefusal {
  error: string;
  /** Seconds until a grant could be given; null when never (this wallet already had its one). */
  retryAfter: number | null;
}

/**
 * Why a grant to `wallet` is refused right now, or null when one may be sent. `costSol` is what this
 * grant would spend (faucetSolCost); `log` must be clean (cleanFaucetLog).
 */
export function faucetRefusal(
  log: FaucetLog,
  wallet: string,
  now: number,
  opts: { costSol: number; dailyBudgetSol?: number },
): FaucetRefusal | null {
  if (log[wallet]) {
    return {
      error: "This wallet has already had its test funds from Airbag (one grant per wallet). Predict's faucet can still top it up.",
      retryAfter: null,
    };
  }
  const grants = Object.values(log);
  const lastHour = grants.filter((g) => now - g.ts < FAUCET_WINDOW_SECS).map((g) => g.ts);
  if (lastHour.length >= FAUCET_HOURLY_GRANTS) {
    const wait = Math.max(1, Math.min(...lastHour) + FAUCET_WINDOW_SECS - now);
    return { error: `Airbag's test funds are busy: ${FAUCET_HOURLY_GRANTS} wallets were funded this hour. Try again in ${waitWords(wait)}.`, retryAfter: wait };
  }
  const budget = opts.dailyBudgetSol ?? FAUCET_DAILY_BUDGET_SOL;
  const today = grants.filter((g) => now - g.ts < DAY).sort((a, b) => a.ts - b.ts);
  const spent = today.reduce((s, g) => s + g.sol, 0);
  if (spent + opts.costSol > budget + 1e-9) {
    // It frees up when enough of today's grants age out to fit this one.
    let freed = spent;
    let wait = DAY;
    for (const g of today) {
      freed -= g.sol;
      if (freed + opts.costSol <= budget + 1e-9) {
        wait = Math.max(1, g.ts + DAY - now);
        break;
      }
    }
    return { error: `Today's budget for Airbag's test funds is used up. It frees up in ${waitWords(wait)}.`, retryAfter: wait };
  }
  return null;
}
