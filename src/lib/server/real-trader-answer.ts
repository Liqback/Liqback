/**
 * "Try a real trader": the answer the route gives, and how long it is kept. The reads are handed in,
 * so the order (the list first, the recent traders only when the whole list answered and held
 * nothing) and the cache are tested without Phoenix.
 */
import { noPickReason, type RealTraderPick, type RealTraderSource } from "../engine/real-trader";
import type { PerpPosition } from "../types";
import { walkList, type WalkDeps } from "./real-trader-walk";

export type RealTraderAnswer =
  /** `source` says where the account came from, so the page can say so truthfully. */
  | ({ ok: true; source: RealTraderSource } & RealTraderPick)
  | { ok: true; authority: null; reason: "none-open" }
  | { ok: false; reason: "phoenix-down"; error: string };

export interface FindDeps {
  /** src/config/real-traders.ts */
  list: readonly string[];
  /** One account's open positions, or null when it could not be read. */
  read: (authority: string) => Promise<PerpPosition[] | null>;
  /** RECENT_FALLBACK_ON: false, and the list alone answers. */
  fallbackOn: boolean;
  /** The fallback (findRecentTrader): a pick among the most recent traders, or null. `skip` is the list. */
  recent: (skip: ReadonlySet<string>) => Promise<RealTraderPick | null>;
  walk?: Omit<WalkDeps, "read">;
}

export async function findRealTrader(d: FindDeps): Promise<RealTraderAnswer> {
  const { reads, pick } = await walkList(d.list, { ...d.walk, read: d.read });
  if (pick) return { ok: true, ...pick, source: "list" };
  // An account Phoenix did not read may hold a position: that is not "none open", and Phoenix is
  // not asked for more while it is not answering.
  if (noPickReason(reads) !== "none-open") return { ok: false, reason: "phoenix-down", error: "Phoenix is not answering right now." };
  if (d.fallbackOn) {
    // Whatever goes wrong in the fallback, the list's own answer stands.
    const recent = await d.recent(new Set(d.list)).catch(() => null);
    if (recent) return { ok: true, ...recent, source: "recent" };
  }
  return { ok: true, authority: null, reason: "none-open" };
}

/** One answer is shared by every visitor for this long: Phoenix allows only a few reads a second. */
export const ANSWER_CACHE_MS = 30_000;

/**
 * A pick and "none open" are both kept for ANSWER_CACHE_MS, so a press repeated at once does not
 * walk the list again; a failed walk is not kept: the next visitor asks Phoenix again. Presses that
 * arrive while one walk is running share it.
 */
export function cachedAnswer(find: () => Promise<RealTraderAnswer>, opts: { keepMs?: number; now?: () => number } = {}): () => Promise<RealTraderAnswer> {
  const keepMs = opts.keepMs ?? ANSWER_CACHE_MS;
  const now = opts.now ?? Date.now;
  let cache: { at: number; answer: RealTraderAnswer } | null = null;
  let running: Promise<RealTraderAnswer> | null = null;
  return async () => {
    if (cache && now() - cache.at < keepMs) return cache.answer;
    running ??= find().finally(() => {
      running = null;
    });
    const a = await running;
    if (a.ok) cache = { at: now(), answer: a };
    return a;
  };
}
