/**
 * Finding 9: a keeper refusing a new pool because the asset is at its per-asset cap ("SOL cover is at its
 * cap: at most 40% of the keeper's mUSDC sits in open SOL pools. Try again when one settles.") becomes a
 * time: the keeper's /state lists its open pools and their endTs, and the first of the asset's to close is
 * when room comes back. Pure, so every branch is unit-tested.
 */
import { fmtCstClock } from "../format";
import type { KeeperMarket } from "../types";

/** The keeper's per-asset cap refusal (keeper/core.ts AtCap), as /api/cover/market forwards it. */
export function isAssetCapRefusal(error: string | null | undefined): boolean {
  return /\b[A-Z]{2,6} cover is at its cap: at most [\d.]+% of the keeper's mUSDC sits in open [A-Z]{2,6} pools\./.test(error ?? "");
}

/**
 * When the asset's first open pool closes, in unix seconds, or null when /state lists none still open. Open:
 * not resolved, not pulled (a pulled pool holds no seed), on this asset and of the same kind (demo or live,
 * which the keeper caps apart), ending after `nowSecs`.
 */
export function nextPoolCloses(markets: readonly KeeperMarket[] | null | undefined, symbol: string, demo: boolean, nowSecs: number): number | null {
  let best: number | null = null;
  for (const m of markets ?? []) {
    if (m.symbol !== symbol || m.demo !== demo || m.resolved || m.pull || !(m.endTs > nowSecs)) continue;
    if (best == null || m.endTs < best) best = m.endTs;
  }
  return best;
}

/** "in about 3 min" / "in under a minute". */
function inAbout(secs: number): string {
  return secs >= 60 ? `in about ${Math.ceil(secs / 60)} min` : "in under a minute";
}

/**
 * "SOL cover is full right now. The next SOL pool closes at 8:09 PM CST (in about 3 min); try again then."
 * With no open pool known: "SOL cover is full right now. Try again when an open SOL pool settles."
 */
export function poolFullText(symbol: string, closesAt: number | null, nowSecs: number): string {
  if (closesAt == null) return `${symbol} cover is full right now. Try again when an open ${symbol} pool settles.`;
  return `${symbol} cover is full right now. The next ${symbol} pool closes at ${fmtCstClock(closesAt)} (${inAbout(closesAt - nowSecs)}); try again then.`;
}

/** The key while it is full: "Full until 8:09 PM CST". */
export const fullUntilLabel = (closesAt: number): string => `Full until ${fmtCstClock(closesAt)}`;

/** Guardian's row while it waits for room: "Waiting for room · next try 8:09 PM CST" (or "· next try soon" with no time known). */
export const waitingForRoomLabel = (closesAt: number | null): string => `Waiting for room · next try ${closesAt == null ? "soon" : fmtCstClock(closesAt)}`;

/**
 * Finding 9, Guardian: a watched position whose newest Guardian action is a per-asset cap refusal is waiting
 * for room, until the asset's next pool closes (null: no open pool known, "next try soon"). Not waiting: null.
 * Its row then says "Waiting for room · next try 8:09 PM CST", not "Guardian will arm it".
 */
export function roomWait(
  log: readonly { positionKey: string; kind: "armed" | "skipped"; reason?: string }[],
  row: { key: string; symbol: string; simulated: boolean; covered: boolean },
  markets: readonly KeeperMarket[] | null | undefined,
  nowSecs: number,
): { closesAt: number | null } | null {
  if (row.covered) return null;
  const newest = log.find((a) => a.positionKey === row.key);
  if (!newest || newest.kind !== "skipped" || !isAssetCapRefusal(newest.reason)) return null;
  return { closesAt: nextPoolCloses(markets, row.symbol, row.simulated, nowSecs) };
}
