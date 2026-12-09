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
 * get back minus what they put in, if the pool settles YES (touched) and if it settles NO. A wallet's part is how
 * its value changes from now to settlement, at the pool's own price (yourOutcome): a newcomer gets no part of
 * premiums taken in before they joined. An estimate, and labelled so.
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
  /** Your share of the pool's value now, once this deposit is in, 0..1. */
  share: number;
  /** In the pool, yours: what you had plus this deposit. */
  inUsd: number;
  /** How your value changes from now to settlement, each way (no cover sold after now). */
  ifTouchedUsd: number;
  ifNotUsd: number;
  /** Always the whole of what you have in: cover sold after you join, or after the keeper leaves, can take it all. */
  worstUsd: number;
}

/**
 * The LPs' value now, at the pool's price p: what they would get each way, weighted by the pool's odds.
 * vault − p × YES owed − (1 − p) × NO owed. Null when not read or the price is not a probability.
 */
export function poolValueNow(l: BackingInput["ledger"], price: number | null | undefined): number | null {
  if (!l || !num(l.backingUsd) || !num(l.owedUsd) || !num(l.owedIfNotUsd) || !num(price) || price < 0 || price > 1) return null;
  return l.backingUsd - price * l.owedUsd - (1 - price) * l.owedIfNotUsd;
}

/**
 * Your part, from now: how your value changes between today and settlement, each way, if you add `depositUsd` to
 * the `mineUsd` already in and no more cover is sold. pm-AMM gives a new LP shares at the pool's value now, so a
 * newcomer gets no part of premiums the pool took in before they joined: at the pool's own price the two ways
 * balance (p × if-touched + (1 − p) × if-not = 0). With V_now the LPs' value now (poolValueNow), V_T and V_N their
 * value at settlement touched and not (vault less YES or NO owed), and your share
 *
 *     share = (mine's value now + deposit) / (V_now + deposit),   mine's value now ≈ mine / deposits × V_now
 *
 * your change is share × (V_T − V_now) and share × (V_N − V_now). What is already in is valued by its dollars
 * deposited, an estimate (pm-AMM counts shares, which also depend on when each LP joined). Null when the pool or
 * its price was not read, or nothing would be in.
 */
export function yourOutcome(a: {
  ledger: BackingInput["ledger"];
  price: number | null | undefined;
  mineUsd: number;
  depositUsd: number;
}): YourOutcome | null {
  const pool = poolOutcomes(a.ledger);
  const seed = a.ledger?.seedUsd;
  const vNow = poolValueNow(a.ledger, a.price);
  if (!pool || !num(seed) || vNow == null || vNow <= DUST_USD) return null;
  const mine = Math.max(0, num(a.mineUsd) ? a.mineUsd : 0);
  const dep = Math.max(0, num(a.depositUsd) ? a.depositUsd : 0);
  const inUsd = mine + dep;
  if (inUsd <= DUST_USD) return null;
  const mineNow = seed > DUST_USD ? Math.min(1, mine / seed) * vNow : 0;
  const share = Math.min(1, (mineNow + dep) / (vNow + dep));
  // V_T − V_now and V_N − V_now: the deposits cancel out of both.
  const vT = pool.ifTouchedUsd + seed;
  const vN = pool.ifNotUsd + seed;
  // A loss can never pass what you put in (a pool loses at most its deposits).
  const part = (x: number) => Math.max(-inUsd, share * x);
  return { share, inUsd, ifTouchedUsd: part(vT - vNow), ifNotUsd: part(vN - vNow), worstUsd: -inUsd };
}

/** Said when a deposit is refused because the re-check could not read what it needs. */
export const BACKING_RECHECK_UNREAD = "Not deposited: the pool's latest state could not be read. Nothing was sent; try again in a moment.";

/**
 * The deposit's own check, run on state read the moment the key is tapped (the card's figures can be 15 s old):
 * the keeper's view of the pool and its asset, the solvency ledger, the wallet's LP position and the pool account
 * on chain. Returns the refusal to show, or null when the deposit may go. Nothing is sent on a refusal.
 */
export function depositRecheck(a: {
  /** The keeper's view of the pool, fresh; null when the keeper's state was not read or does not list it. */
  market: BackingInput["market"] | null;
  regime: Regime | null | undefined;
  ledger: BackingInput["ledger"];
  /** The wallet's deposit in the pool, fresh from chain; null when the read failed. */
  mineUsd: number | null;
  /** The pool account on chain: settled, and its end; null when the read failed. */
  chain: { resolved: boolean; endTs: number } | null;
  amountUsd: number;
  now: number;
}): string | null {
  if (!a.market) return BACKING_RECHECK_UNREAD;
  // Settled on chain counts even if the keeper has not said so yet (the side does not matter here, only that it settled).
  const settledOnChain: KeeperMarket["resolved"] = a.chain?.resolved ? { side: "yes", sig: null, ts: a.now } : null;
  const market = a.chain
    ? { ...a.market, endTs: Math.min(a.market.endTs, a.chain.endTs), resolved: a.market.resolved ?? settledOnChain }
    : a.market;
  // A reason already known (a touch, a pull, a pause) is given even when a chain read failed; the rest needs every read.
  const block = backingBlock({ market, regime: a.regime, ledger: a.ledger, mineUsd: a.mineUsd ?? 0, now: a.now });
  if (block) return `Not deposited: ${BACKING_BLOCK_TEXT[block]}`;
  if (a.mineUsd == null || !a.chain) return BACKING_RECHECK_UNREAD;
  const room = backingRoom({ seedUsd: a.ledger?.seedUsd ?? null, keeperSeedUsd: a.ledger?.keeperSeedUsd ?? null, mineUsd: a.mineUsd });
  if (room == null) return BACKING_RECHECK_UNREAD;
  if (!(a.amountUsd > 0) || a.amountUsd > room + 1e-9) return `Not deposited: you can add up to $${room.toFixed(2)} here (test-phase cap).`;
  return null;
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
