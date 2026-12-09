/**
 * F2 Cash-Out Now: the numbers in one place (DIFFERENTIATORS.md §4 F2).
 *
 * The pull-to-par step only ever runs after a real, recorded touch on a non-demo pool.
 * Whether it ships at all is decided by probe V7 (`scripts/probe-v7.ts`): while
 * `TOUCH_PAR_ENABLED` is false the keeper never trades and no copy mentions par.
 *
 * V7 run 1 (2026-12-05, devnet pool HkkGkGDE…hVR5): FAIL. Under the spec caps the keeper's buy
 * moved the pool from 17.7% to 82.3%, and the holder's own sale then took 65.0% of the payout
 * (pass needs 90%). So the switch is off and only the value meter and the sell-back ship.
 */
export const CASHOUT = Object.freeze({
  /** Pull-to-par on a touched pool. Off: probe V7 failed (see above and docs/BUILD_LOG.md). */
  TOUCH_PAR_ENABLED: false,
  /** Target YES price after the keeper's buy, in basis points (95%). */
  TOUCH_PAR_BPS: 9500,
  /** The keeper spends at most this share of the YES held outside the pool (its obligation), in mUSDC. */
  TOUCH_PAR_BUDGET_FRAC: 0.97,
  /** Never trade a pool this close to its end: holders can claim the full $1 a moment later. */
  TOUCH_PAR_MIN_SECS_LEFT: 30,
  /** A pool whose price is already this close to the target is left alone. */
  TOUCH_PAR_MIN_MOVE_BPS: 100,
  /** How often the keeper re-checks a touched pool it decided not to trade yet (keeper floor, no holders). */
  TOUCH_PAR_RECHECK_MS: 30_000,
  /** A swap that failed in the program (it never landed) may be retried this many times in total. */
  TOUCH_PAR_MAX_ATTEMPTS: 2,
  /** Sell-back slippage tolerance (1%), the same as every other swap in the app. */
  SELL_SLIPPAGE_BPS: 100,
});

/** The only words the UI uses about the post-touch exit (copy rules, DIFFERENTIATORS.md F2). */
export const CASHOUT_COPY = Object.freeze({
  meterLabel: "Cover value now",
  meterSub: "What the pool would pay you today.",
  sellPrompt: "Changed your mind? Sell this cover back to the pool.",
  /** TRIGGERED: the keeper pulls the pool's liquidity on a touch, so there is no sell-back; the claim is what pays. */
  claimLine: "After a touch the pool stops trading, so it does not buy cover back. $1.00 per YES is claimable at expiry.",
  /** ACTIVE: nothing is owed yet; keeping the cover keeps the conditional payout. */
  keepLine: "Or keep it: $1.00 per YES if the strike is touched before expiry.",
  /** ACTIVE on a pool the keeper pulled its liquidity from (halt zone, crisis, kill switch). Why is said by the card's pool-closed line. */
  pausedLine:
    "Selling back is paused: the keeper withdrew this pool's liquidity. Your cover stays armed: if the strike is touched, $1.00 per YES is claimable at expiry.",
  /** A sale the program refused with InsufficientLiquidity (6004): the pool was pulled mid-flow. */
  pulledError: "The pool stopped buying cover back: the keeper withdrew its liquidity. Nothing was sold, and your cover stays armed.",
  /** Shown only while the policy's asset is in a crisis pause or the keeper publishes a sales halt or CRISIS regime, on a pool still trading. */
  haltNote: "Selling back still works while this pool trades: it only shrinks what the pool owes.",
});

/** "−$0.76", "+$0.12", "$0.00": a signed difference in dollars (zero shows zero, unsigned). */
export function signedUsd(diff: number): string {
  const cents = Math.round(diff * 100);
  if (cents === 0) return "$0.00";
  return `${cents < 0 ? "−" : "+"}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

/**
 * Finding 8: the line under the cover value, in a trader's words. It says what was paid, what selling
 * returns and the difference, and why: the pool's price is the chance of a touch still to come, less its fee.
 *   "You paid $19.03. Selling now returns $18.27 (−$0.76): the pool prices the 4.5% chance SOL still
 *    touches $58.22 before 8:09 PM CST, less a 2% fee."
 */
export function cashoutValueLine(a: { paidUsd: number; valueUsd: number; chancePct: number; symbol: string; strike: string; ends: string }): string {
  return `You paid $${a.paidUsd.toFixed(2)}. Selling now returns $${a.valueUsd.toFixed(2)} (${signedUsd(a.valueUsd - a.paidUsd)}): the pool prices the ${a.chancePct.toFixed(1)}% chance ${a.symbol} still touches ${a.strike} before ${a.ends}, less a 2% fee.`;
}

/** Finding 8: keeping the cover, as the payout it is. "Or keep it: it pays $500.29 if SOL touches $58.22 before the window closes." */
export function cashoutKeepLine(a: { payoutUsd: number; symbol: string; strike: string }): string {
  return `Or keep it: it pays $${a.payoutUsd.toFixed(2)} if ${a.symbol} touches ${a.strike} before the window closes.`;
}

/** Finding 8: the confirm step. "Sell back for $18.27? You get at least $18.09 (the price can move 1% before it lands). This cannot be undone." */
export function cashoutConfirmLine(a: { valueUsd: number; minUsd: number; slipPct: number }): string {
  return `Sell back for $${a.valueUsd.toFixed(2)}? You get at least $${a.minUsd.toFixed(2)} (the price can move ${a.slipPct}% before it lands). This cannot be undone.`;
}

/**
 * Finding 7: the Cash-Out panel's pause note is one short line; the keeper's full reason sits behind an
 * info tap. "For a few minutes" only when the reason is the keeper measuring volatility after a restart
 * (a wait of minutes it states); a kill switch or a CRISIS has no such clock.
 */
export function cashoutHaltLine(reason: string | null | undefined): string {
  const measuring = /still measuring [A-Z]{2,6} volatility/.test(reason ?? "");
  return `New cover is paused${measuring ? " for a few minutes" : " right now"}. Selling back still works.`;
}
