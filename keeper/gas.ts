/**
 * Fee-sponsorship budget (pure, no I/O).
 *
 * A burner that holds faucet mUSDC but no devnet SOL gets a small SOL grant from
 * the keeper. One grant pays for about four first trades (each opens a token
 * account), so a wallet that keeps trading runs dry again inside the hour:
 * auto-renewed cover alone opens one new pool per window. A wallet may therefore
 * be topped up a few times an hour, while the total number of grants per hour
 * stays capped so the keeper's own SOL cannot be drained.
 */
export const GAS_WINDOW_SECS = 3600;
/** Grants one wallet may receive per hour. */
export const GAS_WALLET_GRANTS = 4;
/** Grants across all wallets per hour. */
export const GAS_TOTAL_GRANTS = 60;

/** Stored shape: wallet → unix seconds of each recent grant (a bare number in stores written before v0.1.1). */
export type GasLog = Record<string, number | number[]>;

/** Drop grants older than the window; normalise the legacy single-number shape. */
export function pruneGasLog(log: GasLog | undefined, now: number): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const [wallet, v] of Object.entries(log ?? {})) {
    const recent = (Array.isArray(v) ? v : [v]).filter((ts) => Number.isFinite(ts) && now - ts <= GAS_WINDOW_SECS);
    if (recent.length) out[wallet] = recent;
  }
  return out;
}

/** Minutes until this wallet's oldest grant leaves the window (at least 1). */
const minutesLeft = (grants: number[], now: number): number =>
  Math.max(1, Math.ceil((Math.min(...grants) + GAS_WINDOW_SECS - now) / 60));

/** Why a grant is refused right now, or null when one may be sent. `log` must already be pruned. */
export function gasRefusal(log: Record<string, number[]>, wallet: string, now: number): string | null {
  const mine = log[wallet] ?? [];
  if (mine.length >= GAS_WALLET_GRANTS) {
    const m = minutesLeft(mine, now);
    return `This wallet has used its ${GAS_WALLET_GRANTS} sponsored fee top-ups for this hour. The next one frees up in about ${m} minute${m === 1 ? "" : "s"}.`;
  }
  const total = Object.values(log).reduce((n, g) => n + g.length, 0);
  if (total >= GAS_TOTAL_GRANTS) return "Fee sponsorship is busy. Try again in a few minutes.";
  return null;
}
