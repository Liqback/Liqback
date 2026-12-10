/**
 * Standing pools: open cover pools the keeper keeps on its own, so a visitor who arrives at any
 * hour finds open pools in the feed and on Earn Yield, and an underwriter always has somewhere to
 * deposit. Turned on with KEEPER_STANDING_POOLS=true on the one always-on worker only, so the test
 * suites and the smoke run never open them.
 *
 * Sized to budget. A pool costs the keeper about POOL_SOL_COST of devnet SOL that never comes back
 * (account rent plus fees), so a pool that is replaced every 5 minutes costs about 8 SOL a day: more
 * than the keeper holds. The standing set is therefore one 24-hour pool per asset and side, at a
 * 5% move: six pools a day, about 0.17 SOL a day. The simulated position's 5-minute pool still opens
 * on the first click (rate-limited, see ./limits) and is shared by the clicks that follow.
 *
 * As the keeper's SOL runs down, the set shrinks (SOL first, then BTC, then ETH) so what is left
 * lasts until STANDING_UNTIL_TS, the end of judging, with headroom left for visitors' pools, fee
 * grants and the test suites.
 */
import { chooseStrike, DURATION_SECS, strikeInBand, type PoolCandidate } from "../src/lib/engine/strikes";
import { RISK_MODES } from "../src/lib/risk/config";
import type { DurationPreset, Side, Sym } from "../src/lib/types";
import { dirForSide } from "../src/lib/types";
import { riskModesOn } from "./halt";
import { KEEPER_MIN_SOL } from "./limits";
import { LP_LEVERS } from "../src/config/lp-levers";

export interface StandingSlot {
  symbol: Sym;
  side: Side;
  movePct: number;
  duration: DurationPreset;
}

/** In the order they are kept when the budget shrinks the set. */
export const STANDING_SLOTS: readonly StandingSlot[] = [
  { symbol: "SOL", side: "long", movePct: 5, duration: "24h" },
  { symbol: "SOL", side: "short", movePct: 5, duration: "24h" },
  { symbol: "BTC", side: "long", movePct: 5, duration: "24h" },
  { symbol: "BTC", side: "short", movePct: 5, duration: "24h" },
  { symbol: "ETH", side: "long", movePct: 5, duration: "24h" },
  { symbol: "ETH", side: "short", movePct: 5, duration: "24h" },
];

/**
 * The standing slots kept at most: all of STANDING_SLOTS, or with LP lever 3 (src/config/lp-levers.ts FEWER_POOLS,
 * off) its first STANDING_SLOTS (SOL long and short). Each slot opens about 1.5 pools a day whose rent never comes
 * back (POOL_SOL_COST, TOUCH_ALLOWANCE).
 */
export function standingSlotCap(): number {
  const f = LP_LEVERS.FEWER_POOLS;
  return f.ENABLED ? Math.max(0, Math.min(STANDING_SLOTS.length, Math.floor(f.STANDING_SLOTS))) : STANDING_SLOTS.length;
}

/** Devnet SOL one new pool costs the keeper (rent that is never returned, plus fees). Measured Dec 5. */
export const POOL_SOL_COST = 0.028;
/** The budget runs to the end of judging: Dec 15, 23:59 CST. */
export const STANDING_UNTIL_TS = Date.UTC(2026, 11, 16, 5, 59) / 1000;
/** SOL kept back above the keeper's 1 SOL floor for visitors' pools, fee grants and the test suites. */
export const STANDING_HEADROOM_SOL = 2;
/** Extra pools a slot may need in a day, as a share of one: a pool that is touched is replaced early. */
export const TOUCH_ALLOWANCE = 0.5;
/** mUSDC each standing pool is seeded with: small, so the set leaves the seed cap to visitors' pools. */
export const STANDING_SEED_USDC = 1000;
/** A slot is refilled once its pool has less than this left, so the feed never has a gap. */
export const STANDING_MIN_LEFT_SECS = 30 * 60;
/** At most one standing pool is opened per keeper pass, and no more often than this. */
export const STANDING_EVERY_MS = 20_000;
/** Room left under MAX_OPEN_MARKETS for visitors' pools: the standing job never takes the last of it. */
export const STANDING_OPEN_ROOM = 4;
/**
 * The most of MAX_OPEN_MARKETS the standing set may hold, its pulled pools included. A standing pool
 * pulled in a crisis or its halt zone sells nothing more, yet stays open (and counted) until it ends,
 * up to 24 h, while its slot is refilled. With only STANDING_OPEN_ROOM kept back, Dec 5's pulls left
 * standing pools holding 12 of the 16 slots on Dec 6 (six of them BTC), so visitors had 4, and a few
 * visitors at once met "Too many open cover pools". Half keeps visitors at least 8.
 */
export const STANDING_MAX_OPEN_SHARE = 0.5;

/** Whether the standing job may open one more pool, given what is open now (pulled pools included). */
export function standingHasRoom(a: { open: number; standingOpen: number; maxOpen: number }): boolean {
  if (a.open >= a.maxOpen - STANDING_OPEN_ROOM) return false;
  return a.standingOpen < Math.floor(a.maxOpen * STANDING_MAX_OPEN_SHARE);
}

/**
 * When the standing job has room again (unix seconds), as the open pools end in order; null when it
 * has room now, or never would (a cap under STANDING_OPEN_ROOM). After a big crisis pull the pulled
 * standing pools fill the standing share until they end, so their slots stay closed until then: the
 * cap at work, which health reads as held by design (`room`), not as a fault.
 */
export function standingRoomFreesAt(open: readonly { endTs: number; standing?: boolean }[], maxOpen: number): number | null {
  let all = open.length;
  let standing = open.filter((m) => m.standing).length;
  if (standingHasRoom({ open: all, standingOpen: standing, maxOpen })) return null;
  for (const m of [...open].sort((a, b) => a.endTs - b.endTs)) {
    all -= 1;
    if (m.standing) standing -= 1;
    if (standingHasRoom({ open: all, standingOpen: standing, maxOpen })) return m.endTs;
  }
  return null;
}
/**
 * After a standing pool is pulled in a crisis, no standing pool reopens on that asset for this long.
 * Reopening as soon as the CRISIS clears (20 calm minutes) paid a pool's rent each time volatility
 * crossed the line again: BTC's pair opened at 16:38, 20:49 and 22:02 CST on Dec 5 and was pulled at
 * 19:11, 21:10 and 22:55, six pools for about 3 h of cover. Visitors' pools are not held by this.
 */
export const STANDING_CRISIS_HOLD_SECS = 2 * 3600;

/**
 * The hold after a crisis pull in force: STANDING_CRISIS_HOLD_SECS, or with RISK_MODES_V2 the 45 minutes
 * after a HARD pull (PAUSE_REDUCTION_SPEC §4.2: HARD's own triggers are rarer and its 15-minute clear
 * is the real wait, so the 2 h hold mostly kept standing pools shut after the move was over).
 */
export const standingCrisisHoldSecs = (): number => (riskModesOn() ? RISK_MODES.STANDING_HARD_HOLD_SECS : STANDING_CRISIS_HOLD_SECS);

/** How many of STANDING_SLOTS the keeper's SOL can keep open until STANDING_UNTIL_TS. */
export function affordableSlots(sol: number, now: number): number {
  if (!Number.isFinite(sol)) return 0;
  const days = Math.max(1, (STANDING_UNTIL_TS - now) / 86_400);
  const spare = sol - KEEPER_MIN_SOL - STANDING_HEADROOM_SOL;
  if (spare <= 0) return 0;
  const perSlot = days * (86_400 / DURATION_SECS["24h"]) * POOL_SOL_COST * (1 + TOUCH_ALLOWANCE);
  return Math.max(0, Math.min(standingSlotCap(), Math.floor(spare / perSlot)));
}

/** Devnet SOL a day the standing set costs at `slots` slots (what docs/BUILD_LOG.md and /api/health report). */
export const dailyStandingSol = (slots: number): number => slots * POOL_SOL_COST * (1 + TOUCH_ALLOWANCE);

/** The open pool that keeps `slot` filled: any open, untouched, non-demo pool on that side with time left. */
export function slotPool(slot: StandingSlot, pools: PoolCandidate[], spot: number | null, now: number): PoolCandidate | null {
  const dir = dirForSide(slot.side);
  const fits = pools.filter(
    (p) =>
      p.symbol === slot.symbol &&
      p.dir === dir &&
      !p.demo &&
      !p.resolved &&
      !p.touched &&
      p.endTs - now >= STANDING_MIN_LEFT_SECS &&
      (spot == null || (slot.side === "long" ? p.strike < spot : p.strike > spot)),
  );
  return fits.sort((a, b) => b.endTs - a.endTs)[0] ?? null;
}

/**
 * Why a standing slot is held closed by design (FINAL_SWEEP B1): `crisis` is a crisis pause, the
 * CRISIS regime or the STANDING_CRISIS_HOLD_SECS hold after a crisis pull; `elevated` is REGIME_BACKTEST
 * §5 item 4's "no live 24h pool while ELEVATED"; `room` is the standing share (standingHasRoom) filled
 * by pools that sell nothing more (pulled in a crisis or at their halt zone) until they end; `measuring`
 * is the minutes after a keeper restart while the asset's volatility is measured again (no live pool).
 */
export type HoldReason = "crisis" | "measuring" | "elevated" | "room";

/** The order hold reasons are told in. */
export const HOLD_REASONS: readonly HoldReason[] = ["crisis", "measuring", "elevated", "room"];

/**
 * After the last hold on the standing set ends, the keeper has this long to open a pool again before
 * an empty set pages: it opens at most one pool per STANDING_EVERY_MS, and a create takes a few seconds.
 */
export const STANDING_REOPEN_GRACE_SECS = 10 * 60;

export interface StandingStatus {
  /** Slots the budget keeps (a prefix of STANDING_SLOTS). */
  wanted: number;
  /** Of those, how many have an open pool. */
  filled: number;
  /** Slots out of budget, kept closed. */
  dropped: number;
  /** The first wanted slot with no pool: the next one to open. */
  next: StandingSlot | null;
  /** Of the empty wanted slots, how many are held closed by a rule (a crisis, its hold, ELEVATED). */
  heldEmpty?: number;
  /**
   * When the last of those holds ends if the market stays calm (unix seconds); null when nothing is
   * held, or while a hold has no end yet (the crisis is still live).
   */
  heldUntil?: number | null;
  /** The assets those held slots are on, and the rules holding them. */
  heldAssets?: Sym[];
  heldBy?: HoldReason[];
  /** The rule holding each of those assets' slots. */
  heldOn?: Partial<Record<Sym, HoldReason>>;
  /** `heldUntil` per rule: the latest end of that rule's holds, null while one has no end yet. */
  heldUntilBy?: Partial<Record<HoldReason, number | null>>;
  /**
   * When the last hold on the set ended (unix seconds), while the set has not been refilled since: the
   * keeper gets STANDING_REOPEN_GRACE_SECS from then before an empty set pages. Set by the caller,
   * which remembers the previous status.
   */
  heldEndedAt?: number | null;
}

/**
 * `next` is the first empty wanted slot whose asset is not `blocked` (a CRISIS, a crisis pause, a
 * hold after a crisis pull, ELEVATED for a 24h slot): a pause on one asset never keeps the other
 * assets' slots empty. `blocked` answers true (read as "crisis") or the rule's name. `heldUntilOf`
 * says when an asset's hold ends if the market stays calm, or null while it has no end yet.
 */
export function standingStatus(
  sol: number,
  pools: PoolCandidate[],
  spots: Partial<Record<Sym, number>>,
  now: number,
  blocked: (symbol: Sym) => boolean | HoldReason | null = () => false,
  heldUntilOf: (symbol: Sym) => number | null = () => null,
): StandingStatus {
  const wanted = affordableSlots(sol, now);
  const slots = STANDING_SLOTS.slice(0, wanted);
  const empty = slots.filter((s) => !slotPool(s, pools, spots[s.symbol] ?? null, now));
  const reasonOf = (sym: Sym): HoldReason | null => {
    const b = blocked(sym);
    return b === true ? "crisis" : b ? b : null;
  };
  const held = empty.filter((s) => reasonOf(s.symbol) != null);
  const heldAssets = [...new Set(held.map((s) => s.symbol))];
  const heldOn: Partial<Record<Sym, HoldReason>> = {};
  for (const sym of heldAssets) heldOn[sym] = reasonOf(sym)!;
  const heldBy = HOLD_REASONS.filter((r) => heldAssets.some((sym) => heldOn[sym] === r));
  // The latest end among `syms`' holds, or null as soon as one has no end yet.
  const latest = (syms: Sym[]): number | null => {
    let out: number | null = null;
    for (const sym of syms) {
      const until = heldUntilOf(sym);
      if (until == null) return null;
      out = Math.max(out ?? 0, until);
    }
    return out;
  };
  const heldUntil = latest(heldAssets);
  const heldUntilBy: Partial<Record<HoldReason, number | null>> = {};
  for (const r of heldBy) heldUntilBy[r] = latest(heldAssets.filter((sym) => heldOn[sym] === r));
  return {
    wanted,
    filled: wanted - empty.length,
    dropped: standingSlotCap() - wanted,
    next: empty.find((s) => reasonOf(s.symbol) == null) ?? null,
    heldEmpty: held.length,
    heldUntil: held.length > 0 ? heldUntil : null,
    heldAssets,
    heldBy,
    heldOn,
    heldUntilBy,
  };
}

/**
 * `heldEndedAt` for the status just computed, from the one before it: null while anything is held or
 * once a pool is open; the moment the hold ended, kept until then.
 */
export function heldEndedAtOf(prev: StandingStatus | null | undefined, next: StandingStatus, now: number): number | null {
  if ((next.heldEmpty ?? 0) > 0 || next.filled > 0) return null;
  if ((prev?.heldEmpty ?? 0) > 0) return now;
  return prev?.heldEndedAt ?? null;
}

/** What the crisis hold reads from a stored pool. */
export interface PulledPool {
  symbol: string;
  standing?: boolean;
  pull?: { reason: string | null; requestedAt: number | null; landedAt: number | null } | null;
}

/**
 * Until when `symbol`'s standing slots stay closed (unix seconds), or null when they may reopen: for
 * `standingCrisisHoldSecs()` after the latest crisis pull of a standing pool on that asset.
 */
export function crisisHoldUntil(symbol: Sym, markets: readonly PulledPool[], now: number): number | null {
  let last: number | null = null;
  for (const m of markets) {
    if (m.symbol !== symbol || !m.standing || m.pull?.reason !== "crisis") continue;
    const at = m.pull.requestedAt ?? m.pull.landedAt;
    if (at != null && Number.isFinite(at) && (last == null || at > last)) last = at;
  }
  if (last == null) return null;
  const until = last + standingCrisisHoldSecs();
  return until > now ? until : null;
}

/**
 * The strike a new standing pool for `slot` opens at: the price-move strike the cover form would
 * ask for, so a visitor picking that move and window joins it. Null when the strike would fall
 * outside the band a new pool may use.
 */
export function standingStrike(slot: StandingSlot, spot: number, now: number): number | null {
  const choice = chooseStrike({
    symbol: slot.symbol,
    side: slot.side,
    liqPrice: null,
    movePct: slot.movePct,
    spot,
    duration: slot.duration,
    demo: false,
    now,
    pools: [],
  });
  if (choice.kind !== "custom" && choice.kind !== "bucket") return null;
  return strikeInBand(slot.symbol, slot.side, spot, choice.strike, { duration: slot.duration, demo: false }) ? choice.strike : null;
}
