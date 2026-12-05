/**
 * What the header says about the keeper.
 *
 * "LIVE" used to mean one thing: the keeper ticked in the last 30 seconds. But a keeper that ticks
 * can still be unable to do what a tap asks of it. Every new pool costs it rent in devnet SOL that
 * the pm-AMM program never returns (measured 2026-12-04: 0.0278 SOL a pool), and a new wallet whose
 * faucet claim brought no SOL costs it a 0.012 SOL fee grant. Nothing refills it. It keeps a 1 SOL
 * reserve for settling the pools already open, and the header should not call a keeper near or
 * under that reserve LIVE:
 *
 *   under KEEPER_LOW_SOL     it still opens pools and pays fees, close to its reserve   LOW ON SOL
 *   under KEEPER_FLOOR_SOL   no new pool and no fee grant: a first tap is refused       OUT OF SOL
 *
 * The floor is the keeper's own constant (keeper/limits.ts KEEPER_MIN_SOL); a test holds this copy
 * to it. A balance the keeper could not read is unknown, and unknown claims nothing.
 */

/** keeper/limits.ts `KEEPER_MIN_SOL`: below it the keeper opens no pool and sends no fee grant. */
export const KEEPER_FLOOR_SOL = 1.0;
/** Below this the header warns that the keeper is close to its reserve. */
export const KEEPER_LOW_SOL = 2.0;
/** A keeper that has not ticked for this long is not watching. */
export const KEEPER_TICK_FRESH_SECS = 30;

export type KeeperLabel = "RETRYING" | "—" | "OFFLINE" | "IDLE" | "OUT OF SOL" | "LOW ON SOL" | "LIVE";
export type KeeperTone = "live" | "warn" | "down" | "quiet";

export interface KeeperStatus {
  label: KeeperLabel;
  tone: KeeperTone;
  /** One sentence for the label's tooltip; null when the label says it all. */
  note: string | null;
}

interface Seen {
  configured: boolean;
  now: number;
  lastTickTs?: number | null;
  keeperSol?: number;
}

export function keeperStatus(keeper: Seen | null | undefined, unreachable: boolean): KeeperStatus {
  if (unreachable) return { label: "RETRYING", tone: "quiet", note: null };
  if (!keeper) return { label: "—", tone: "quiet", note: null };
  if (!keeper.configured) return { label: "OFFLINE", tone: "quiet", note: null };
  const ticking = Boolean(keeper.lastTickTs && keeper.now - keeper.lastTickTs < KEEPER_TICK_FRESH_SECS);
  if (!ticking) return { label: "IDLE", tone: "quiet", note: null };
  const sol = keeper.keeperSol;
  if (typeof sol === "number" && Number.isFinite(sol)) {
    if (sol < KEEPER_FLOOR_SOL) {
      return {
        label: "OUT OF SOL",
        tone: "down",
        note: `The keeper holds ${sol.toFixed(3)} devnet SOL, under its ${KEEPER_FLOOR_SOL} SOL reserve. It still watches and settles open pools, but it cannot open a new one or pay a new wallet's fees.`,
      };
    }
    if (sol < KEEPER_LOW_SOL) {
      return {
        label: "LOW ON SOL",
        tone: "warn",
        note: `The keeper holds ${sol.toFixed(3)} devnet SOL. It still opens pools and pays new wallets' fees, but it is close to its ${KEEPER_FLOOR_SOL} SOL reserve.`,
      };
    }
  }
  return { label: "LIVE", tone: "live", note: null };
}

/**
 * Said before the tap, not after it. With no pool open for a cover, the tap asks the keeper to open
 * one, and under its floor the keeper refuses. The card used to show an indicative price for
 * such a cover, and only the tap said "Could not open a cover pool: keeper is low on devnet SOL".
 * Joining a pool that is already open costs the keeper nothing, so other covers still go through.
 */
export const NO_NEW_POOL =
  "No cover pool is open for this window and trigger, and the keeper is out of devnet SOL, so it cannot open one. A pool that is already open can still be joined: another window or trigger may have one.";

/** The same, on Underwrite, where the one pool on offer is the SOL demo pool. */
export const NO_DEMO_POOL = "The keeper is out of devnet SOL, so it cannot open the SOL sandbox pool right now.";

/** The keeper reported a balance under its floor. A balance it did not report claims nothing. */
export function keeperCannotOpenPool(keeper: Pick<Seen, "keeperSol"> | null | undefined): boolean {
  const sol = keeper?.keeperSol;
  return typeof sol === "number" && Number.isFinite(sol) && sol < KEEPER_FLOOR_SOL;
}

/**
 * The card's blocker for a cover the keeper would have to open a pool for and cannot.
 * `lookup` is the keeper's find-only answer: only "not-found" means a new pool would be needed.
 */
export function newPoolBlocker(
  keeper: Pick<Seen, "keeperSol"> | null | undefined,
  lookup: { ok: boolean; code?: string } | null | undefined,
): string | null {
  return lookup && !lookup.ok && lookup.code === "not-found" && keeperCannotOpenPool(keeper) ? NO_NEW_POOL : null;
}
