/**
 * Has an underwriter taken everything a settled pool owes them?
 *
 * The LP account is not closed by a claim and its `shares` and `collateralDeposited` do not change,
 * so neither says anything. What does change (checked on devnet against a claimed position):
 *   - the pool's last accrual reaches its end, which releases the last of the reserves per share;
 *   - the LP's two per-share checkpoints catch up with the pool's two cumulative counters;
 *   - the winning tokens that release minted are redeemed, so the wallet holds none.
 * Anything unknown counts as "still claimable": the button must never disappear on a guess.
 */

export type LpClaimState = "resolving" | "claimable" | "claimed";

type Amount = { toString(): string } | string | number | bigint;

export interface LpClaimInput {
  /** The keeper has resolved the pool on-chain. */
  resolved: boolean;
  /** Pool account as read from the chain; null while it is loading or the read failed. */
  pool: { endTs: Amount; lastAccrualTs: Amount; cumYesPerShare: Amount; cumNoPerShare: Amount } | null;
  /** The underwriter's position in that pool. */
  lp: { shares: Amount; yesPerShareCheckpoint: Amount; noPerShareCheckpoint: Amount; excessYes: Amount; excessNo: Amount } | null;
  /** Winning-side tokens still in the wallet (raw units); null when the balance could not be read. */
  winningTokensRaw: Amount | null;
}

const big = (v: Amount): bigint | null => {
  try {
    return BigInt(typeof v === "number" ? Math.trunc(v) : v.toString());
  } catch {
    return null;
  }
};

export function lpClaimState(i: LpClaimInput): LpClaimState {
  if (!i.resolved) return "resolving";
  if (!i.pool || !i.lp || i.winningTokensRaw == null) return "claimable";

  const held = big(i.winningTokensRaw);
  if (held == null || held > 0n) return "claimable";

  const excessYes = big(i.lp.excessYes);
  const excessNo = big(i.lp.excessNo);
  if (excessYes == null || excessNo == null || excessYes > 0n || excessNo > 0n) return "claimable";

  const shares = big(i.lp.shares);
  if (shares == null) return "claimable";
  // A position with no shares left (fully withdrawn before expiry) is owed nothing by the pool.
  if (shares === 0n) return "claimed";

  const end = big(i.pool.endTs);
  const accrued = big(i.pool.lastAccrualTs);
  if (end == null || accrued == null || accrued < end) return "claimable";

  const cumYes = big(i.pool.cumYesPerShare);
  const cumNo = big(i.pool.cumNoPerShare);
  const ckYes = big(i.lp.yesPerShareCheckpoint);
  const ckNo = big(i.lp.noPerShareCheckpoint);
  if (cumYes == null || cumNo == null || ckYes == null || ckNo == null) return "claimable";
  return ckYes >= cumYes && ckNo >= cumNo ? "claimed" : "claimable";
}
