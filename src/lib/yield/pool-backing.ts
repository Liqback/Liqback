/**
 * Backing a cover pool with test money (EARN_POOL_BACKING, off): the rules /earn applies before it offers an
 * outside wallet a direct pm-AMM LP deposit, and the figures it shows. Pure; the design is
 * E:\Claude\scratch\liqback-underwriting\DESIGN.md.
 *
 * Why the rules exist. On a touch, in the halt zone, in a crisis and on the kill switch the keeper withdraws its
 * own LP shares (keeper/pull.ts). It cannot withdraw anyone else's, pm-AMM has no pause, and a pool cannot be
 * resolved before its end. So an outside LP who stays in after the keeper leaves keeps selling YES at the pool's
 * last price, and after a touch that YES is certain to pay. Hence: live pools only (the wick simulator checks
 * who holds YES, not who holds LP shares), only while the keeper is still in, caps that keep the keeper at least
 * half of each pool, and the page following the keeper out while it is open. Every cap here is the page's own:
 * pm-AMM is permissionless and anyone can deposit more by calling it directly.
 *
 * The outcome figures are the pool's real state, read by /api/safety (src/lib/safety/ledger.ts): what the LPs
 * get back minus what they put in, if the pool settles YES (touched) and if it settles NO. A wallet's part of
 * that is split pro rata by dollars deposited: an estimate, since pm-AMM pays LPs by shares, which also depend
 * on when each joined.
 */
import type { LedgerPool } from "../safety/ledger";
import type { KeeperMarket, Regime } from "../types";

/** At most this much test mUSDC per wallet per pool, its earlier deposits included. */
export const BACKING_MAX_PER_WALLET_POOL_USDC = 250;
/** No new deposit into a pool with less than this left: the keeper's last-minute rules and resolution are close. */
export const BACKING_MIN_LEFT_SECS = 30 * 60;
/** Outside deposits in a pool may reach at most this multiple of the keeper's own seed there (1: half the pool). */
export const BACKING_OUTSIDE_MAX_OF_KEEPER = 1;
/** Below this, an amount in mUSDC is nothing (pm-AMM's micro-unit rounding). */
const DUST_USD = 0.000_001;

/** Why a pool is not open to a new deposit. In the order they are checked. */
export type BackingBlock =
  | "sandbox"
  | "resolved"
  | "touched"
  | "keeper-out"
  | "closing"
  | "crisis"
  | "unread"
  | "not-backed"
  | "cap-reached";

export const BACKING_BLOCK_TEXT: Record<BackingBlock, string> = {
  sandbox: "Sandbox pool: its wick can be simulated, which would pay cover from your deposit. Live pools only.",
  resolved: "This pool has settled.",
  touched: "This pool's trigger was touched: it will pay out, so it takes no new deposits.",
  "keeper-out": "The keeper has taken its own liquidity out of this pool, so it takes no new deposits.",
  closing: "Less than 30 minutes left: too late to deposit.",
  crisis: "Its asset is in a safety pause, so it takes no new deposits.",
  unread: "This pool's vault could not be read just now, so its risk cannot be shown. Try again in a moment.",
  "not-backed": "This pool's vault does not read as fully backed, so it takes no new deposits.",
  "cap-reached": "This pool is at its test-phase cap for outside money.",
};

/** What one pool needs for the rules: the keeper's view, the asset's regime, and the solvency ledger's read of it. */
export interface BackingInput {
  market: Pick<KeeperMarket, "demo" | "endTs" | "touch" | "pull" | "resolved">;
  regime: Regime | null | undefined;
  /** The ledger's row for this pool; null when /api/safety has not been read or does not list it. */
  ledger: Pick<LedgerPool, "status" | "seedUsd" | "keeperSeedUsd" | "backingUsd" | "owedUsd" | "owedIfNotUsd"> | null;
  /** What this wallet already has in the pool (its LpPosition's deposit), 0 when nothing. */
  mineUsd: number;
  now: number;
}

const num = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);

/**
 * How much more this wallet may deposit in the pool: the per-wallet cap less what it has in, and the room left
 * under the outside-money cap. Null when the pool's deposits are unknown.
 */
export function backingRoom(a: { seedUsd: number | null; keeperSeedUsd: number | null; mineUsd: number }): number | null {
  if (!num(a.seedUsd) || !num(a.keeperSeedUsd)) return null;
  const mine = Math.max(0, num(a.mineUsd) ? a.mineUsd : 0);
  const outside = Math.max(0, a.seedUsd - a.keeperSeedUsd);
  const wallet = BACKING_MAX_PER_WALLET_POOL_USDC - mine;
  const pool = a.keeperSeedUsd * BACKING_OUTSIDE_MAX_OF_KEEPER - outside;
  const room = Math.min(wallet, pool);
  // Whole cents, rounded down: the field takes cents, and a cent over the cap is over it.
  return room > DUST_USD ? Math.floor(room * 100 + 1e-9) / 100 : 0;
}

/** The first rule a pool fails for a new deposit, or null when it is open to one. */
export function backingBlock(a: BackingInput): BackingBlock | null {
  const m = a.market;
  if (m.demo) return "sandbox";
  if (m.resolved) return "resolved";
  if (m.touch) return "touched";
  if (m.pull) return "keeper-out";
  if (m.endTs - a.now < BACKING_MIN_LEFT_SECS) return "closing";
  if (a.regime === "CRISIS") return "crisis";
  const l = a.ledger;
  if (!l || l.status === "unknown" || !num(l.seedUsd) || !num(l.keeperSeedUsd) || !num(l.backingUsd) || !num(l.owedUsd) || !num(l.owedIfNotUsd))
    return "unread";
  if (l.status !== "backed" && l.status !== "dust") return "not-backed";
  // The keeper's own seed must still be in: with none, there is nothing for its pull to take out first.
  if (l.keeperSeedUsd <= DUST_USD) return "keeper-out";
  const room = backingRoom({ seedUsd: l.seedUsd, keeperSeedUsd: l.keeperSeedUsd, mineUsd: a.mineUsd });
  if (room == null) return "unread";
  if (room <= 0) return "cap-reached";
  return null;
}

/**
 * The pool's LP result each way it can settle, from the ledger (negative is a loss). Null when not read, and when
 * no LP is left in the pool (every one withdrew): then its vault only backs cover already sold, and there is no
 * LP result to show.
 */
export function poolOutcomes(l: BackingInput["ledger"]): { ifTouchedUsd: number; ifNotUsd: number } | null {
  if (!l || !num(l.backingUsd) || !num(l.owedUsd) || !num(l.owedIfNotUsd) || !num(l.seedUsd)) return null;
  if (l.seedUsd <= DUST_USD) return null;
  return {
    ifTouchedUsd: l.backingUsd - l.owedUsd - l.seedUsd,
    ifNotUsd: l.backingUsd - l.owedIfNotUsd - l.seedUsd,
  };
}

export interface YourOutcome {
  /** Your share of the LP deposits once this deposit is in, 0..1 (by dollars deposited). */
  share: number;
  /** In the pool, yours: what you had plus this deposit. */
  inUsd: number;
  ifTouchedUsd: number;
  ifNotUsd: number;
  /** Always the whole of what you have in: cover sold after you join, or after the keeper leaves, can take it all. */
  worstUsd: number;
}

/**
 * Your part of the pool's result, at today's state, if you add `depositUsd` to the `mineUsd` already in. A deposit
 * adds the same to the vault and to the deposits, so the pool's result each way does not move; your share of it
 * does. Null when the pool was not read or nothing would be in.
 */
export function yourOutcome(a: { ledger: BackingInput["ledger"]; mineUsd: number; depositUsd: number }): YourOutcome | null {
  const pool = poolOutcomes(a.ledger);
  const seed = a.ledger?.seedUsd;
  if (!pool || !num(seed)) return null;
  const mine = Math.max(0, num(a.mineUsd) ? a.mineUsd : 0);
  const dep = Math.max(0, num(a.depositUsd) ? a.depositUsd : 0);
  const inUsd = mine + dep;
  const total = seed + dep;
  if (inUsd <= DUST_USD || total <= DUST_USD) return null;
  const share = Math.min(1, inUsd / total);
  // A loss can never pass what you put in (a pool loses at most its deposits).
  const part = (x: number) => Math.max(-inUsd, share * x);
  return { share, inUsd, ifTouchedUsd: part(pool.ifTouchedUsd), ifNotUsd: part(pool.ifNotUsd), worstUsd: -inUsd };
}

/**
 * Follow the keeper out: should the page withdraw this wallet's liquidity now? Yes when the wallet holds shares
 * in a pool that is still open and the keeper has pulled its own (any reason, pending or landed) or recorded a
 * touch. A pull that expired came after the window closed, when no swap can land: nothing to run from.
 */
export function shouldFollowOut(
  m: Pick<KeeperMarket, "endTs" | "touch" | "pull" | "resolved">,
  holdsShares: boolean,
  now: number,
): boolean {
  if (!holdsShares || m.resolved || m.endTs <= now) return false;
  if (m.touch) return true;
  return Boolean(m.pull) && m.pull!.state !== "expired";
}

/** Outside money in open pools right now, from the ledger: dollars and pools. Zero is zero; null when any pool's deposits are unknown. */
export function outsideBacking(pools: Pick<LedgerPool, "seedUsd" | "keeperSeedUsd" | "demo">[]): { usd: number; pools: number } | null {
  let usd = 0;
  let n = 0;
  for (const p of pools) {
    if (!num(p.seedUsd) || !num(p.keeperSeedUsd)) return null;
    const outside = p.seedUsd - p.keeperSeedUsd;
    if (outside > DUST_USD) {
      usd += outside;
      n += 1;
    }
  }
  return { usd: Math.round(usd * 1e6) / 1e6, pools: n };
}
