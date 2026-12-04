/**
 * What the page does with an answer from `/api/phoenix/position`: how soon it asks again, and which
 * list of positions it has in hand while Phoenix is asking it to wait.
 */
import type { PerpPosition } from "../types";

export interface LiveRead {
  ok: boolean;
  /** The wallet this answer is for. */
  authority?: string;
  positions?: PerpPosition[];
  error?: string;
  /** Not a failure to act on: the page asks again by itself, soon. */
  retrying?: boolean;
  /** Phoenix's own "ask again in" figure, when it gave one. */
  retryInSecs?: number;
}

/** The last good read of one wallet, kept by the page. */
export interface KeptRead {
  authority: string;
  positions: PerpPosition[];
  at: number;
}

export const READ_EVERY_MS = 10_000;
export const RETRY_MIN_MS = 3000;
export const RETRY_MAX_MS = 15_000;
/** A kept read is shown this long while Phoenix says "wait"; the server's own stale window is the same. */
export const KEEP_READ_MS = 120_000;

/** Milliseconds until the next read: the usual ten seconds, or sooner when the last answer was "wait". */
export function nextReadMs(latest: LiveRead | null | undefined): number {
  if (!latest || latest.ok || !latest.retrying) return READ_EVERY_MS;
  const asked = Number(latest.retryInSecs);
  const ms = Number.isFinite(asked) && asked > 0 ? asked * 1000 : RETRY_MIN_MS;
  return Math.min(RETRY_MAX_MS, Math.max(RETRY_MIN_MS, ms));
}

/** True when the answer in hand is for `authority` and says "wait, asking again". */
export const isRetrying = (live: LiveRead | null | undefined, authority: string): boolean =>
  Boolean(live && !live.ok && live.retrying && (live.authority ?? authority) === authority);

/**
 * The positions to show for `authority`, or null when there is nothing to show yet.
 *
 * An answer for another wallet is never used (the previous wallet's answer stays in hand while the
 * next one loads). While Phoenix says "wait", the last good read of the same wallet stays up for two
 * minutes: a list the trader is choosing from must not blank because one poll was turned away.
 */
export function positionsInHand(
  live: LiveRead | null | undefined,
  authority: string,
  kept: KeptRead | null,
  now: number,
): PerpPosition[] | null {
  if (!authority || !live || (live.authority ?? authority) !== authority) return null;
  if (live.ok) return live.positions ?? [];
  if (live.retrying && kept && kept.authority === authority && now - kept.at < KEEP_READ_MS) return kept.positions;
  return null;
}
