/**
 * The crisis as the safety system's proof, not a broken page (FINAL_SWEEP J2 and J5). Pure: no chain,
 * no network, no clock of its own; keeper/pull.ts and keeper/core.ts feed it the store and the live
 * marks.
 *
 *   assetCrisisOf   one asset's crisis pause now, for `/state` `crisis` (the site's banner and chips)
 *   noteCrisisHistory   the keeper's own record of each crisis start and end, kept in the store
 *   crisisLog       /safety's crisis log: the latest crisis events, newest first
 *
 * The log is built from what the keeper recorded when it acted: each pool's pull (reason, request and
 * landing times, withdraw signature, mUSDC redeemed) and, from Dec 6, each crisis start and end. A
 * pull from before the start records existed shows its trigger as not recorded and its pause length as
 * unknown: nothing is estimated or filled in.
 */
import { CRISIS_CLEAR_SECS, RISK } from "../src/lib/risk/config";
import type { RegimeView, VolMark } from "../src/lib/risk/regime";
import {
  SYMBOLS,
  type AssetCrisis,
  type AssetMode,
  type CrisisLogEntry,
  type CrisisLogPool,
  type CrisisTrigger,
  type KeeperMarket,
  type PolicyEvent,
  type Sym,
} from "../src/lib/types";
import { crisisCalmAt, type CrisisMark } from "./halt";

/** A crisis start the keeper saw, and its end once the pause was over (StoreData.crisisHistory). */
export interface CrisisRecord {
  symbol: Sym;
  /** A price move (Block C's 5- or 60-minute range) or volatility (σ over CRISIS_X × base). */
  kind: "move" | "volatility";
  /** Unix seconds the crisis began. */
  since: number;
  /** Unix seconds the keeper saw it end (new cover allowed again by this rule); null while it is on. */
  endedAt: number | null;
  /** A move: the largest one in the crisis (%), its window (minutes) and feed. */
  movePct?: number;
  windowMins?: number;
  feed?: string;
  /** Volatility: the highest σ ratio over base seen in the crisis. */
  sigmaRatio?: number | null;
}

/** Records kept in the store (oldest dropped first). */
export const CRISIS_HISTORY_MAX = 200;
/** Pulls and crisis starts closer together than this are one crisis event in the log. */
export const CRISIS_LOG_GAP_SECS = 10 * 60;
/** A halt-zone pull this close to a crisis event's first or last pull is listed with it (the same move). */
export const CRISIS_LOG_HALT_JOIN_SECS = 60;
/** /safety shows the latest this many events. */
export const CRISIS_LOG_LIMIT = 5;

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const round2 = (x: number) => Math.round(x * 100) / 100;
const symOrder = (s: Sym) => SYMBOLS.indexOf(s);

/**
 * Fold this tick's crisis state on `symbol` into the records: open a record when a move crisis or a
 * volatility CRISIS starts, keep its largest move or highest σ ratio, and close it when the keeper no
 * longer holds the asset paused for that reason. The volatility mark is on disk (store `volMarks`), so a
 * restart neither forgets it nor closes its record (see `openVolatilityMark`). Returns true when
 * anything changed.
 */
/**
 * The volatility mark an open volatility record stands for: a CRISIS since the record began. For a store
 * with a record open and no mark on disk (written before the marks were kept there), so the first
 * restart after that does not end a pause the keeper is still in. Null with no open record.
 */
export function openVolatilityMark(history: readonly CrisisRecord[] | undefined, symbol: Sym): VolMark | null {
  const r = history?.find((x) => x.symbol === symbol && x.kind === "volatility" && x.endedAt == null);
  return r ? { level: "CRISIS", since: r.since, calmSince: null } : null;
}

export function noteCrisisHistory(
  history: CrisisRecord[],
  symbol: Sym,
  state: { move: CrisisMark | null; volCrisis: boolean; sigmaRatio: number | null },
  now: number,
): boolean {
  let changed = false;
  const open = (kind: CrisisRecord["kind"]) => history.find((r) => r.symbol === symbol && r.kind === kind && r.endedAt == null);

  const move = open("move");
  if (state.move) {
    const windowMins = state.move.windowMins ?? 5;
    if (!move) {
      history.push({ symbol, kind: "move", since: state.move.since, endedAt: null, movePct: round2(state.move.movePct), windowMins, feed: state.move.feed });
      changed = true;
    } else if (!(finite(move.movePct) && move.movePct >= round2(state.move.movePct))) {
      move.movePct = round2(state.move.movePct);
      move.windowMins = windowMins;
      move.feed = state.move.feed;
      changed = true;
    }
  } else if (move) {
    move.endedAt = now;
    changed = true;
  }

  const vol = open("volatility");
  const ratio = finite(state.sigmaRatio) ? round2(state.sigmaRatio) : null;
  if (state.volCrisis) {
    if (!vol) {
      history.push({ symbol, kind: "volatility", since: now, endedAt: null, sigmaRatio: ratio });
      changed = true;
    } else if (ratio != null && !(finite(vol.sigmaRatio) && vol.sigmaRatio >= ratio)) {
      vol.sigmaRatio = ratio;
      changed = true;
    }
  } else if (vol) {
    vol.endedAt = now;
    changed = true;
  }

  if (history.length > CRISIS_HISTORY_MAX) {
    history.splice(0, history.length - CRISIS_HISTORY_MAX);
    changed = true;
  }
  return changed;
}

/**
 * RISK_MODES_V2: what noteCrisisHistory reads, from the asset's mode (HARD on a move, or on volatility)
 * and any Block C mark from before the flag that has not run out. A stale price is not a crisis record,
 * as without the flag. `feed`: the feed that moved, from the mode mark (absent: not recorded).
 */
export function crisisStateOfMode(
  mode: AssetMode | null,
  legacyMove: CrisisMark | null,
  feed?: string,
): { move: CrisisMark | null; volCrisis: boolean; sigmaRatio: number | null } {
  const hard = mode?.mode === "HARD" ? mode : null;
  const onMove = hard && (hard.trigger === "move5" || hard.trigger === "move60") ? hard : null;
  const move: CrisisMark | null =
    legacyMove ??
    (onMove
      ? { since: onMove.since, lastBreach: onMove.since, movePct: onMove.movePct ?? 0, feed: feed ?? "", windowMins: onMove.windowMins ?? (onMove.trigger === "move60" ? 60 : 5) }
      : null);
  const ratio = finite(mode?.sigmaRatio) ? mode!.sigmaRatio! : null;
  return { move, volCrisis: hard?.trigger === "vol", sigmaRatio: ratio };
}

/** What assetCrisisOf and crisisLog read from a pool. */
export type CrisisPool = Pick<KeeperMarket, "pda" | "name" | "symbol" | "demo" | "standing" | "pull">;

/** Pulls by the crisis rule on `symbol` requested at or after `since` (a second of slack for the tick). */
const crisisPullsSince = (pools: Iterable<CrisisPool>, symbol: Sym, since: number): CrisisPool[] =>
  [...pools].filter((m) => m.symbol === symbol && m.pull?.reason === "crisis" && finite(m.pull.requestedAt) && m.pull.requestedAt >= since - 1);

/**
 * One asset's crisis pause now (FINAL_SWEEP J2), or null when it is not in the CRISIS regime. Its
 * triggers are the live ones: a stale price, Block C's move (`move`, only while it is on) and the
 * volatility mark. New cover resumes when the last of them clears if the market stays calm: a move 20
 * calm minutes after its last breach, volatility 20 minutes after σ fell back under the ELEVATED line.
 * A trigger with no end yet (a stale price, σ still high) makes that time null.
 *
 * With RISK_MODES_V2 the pause is the asset's HARD mode (`mode`, keeper/modes.ts): its trigger, when the
 * HARD spell began and when it ends if calm (15 calm minutes, 20 under the crash guard). A Block C mark
 * from before the flag still counts until it runs out.
 */
export function assetCrisisOf(a: {
  symbol: Sym;
  regime: Pick<RegimeView, "regime" | "feedAgeSecs" | "sigmaRatio" | "markStuck">;
  move: CrisisMark | null;
  vol: VolMark | null;
  pools: Iterable<CrisisPool>;
  now: number;
  mode?: AssetMode | null;
}): AssetCrisis | null {
  if (a.regime.regime !== "CRISIS") return null;
  const parts: { since: number; trigger: CrisisTrigger; resume: number | null }[] = [];
  // A stuck Phoenix mark (./stuck) first: like a stale price it has no end time, and it is what the pause is about.
  const stuck = a.regime.markStuck;
  if (stuck) parts.push({ since: stuck.since, trigger: { kind: "stuck-mark", rule: stuck.rule, gapPct: stuck.gapPct }, resume: null });
  const age = a.regime.feedAgeSecs;
  if (age != null && age > RISK.STALE_CRISIS_SECS) {
    parts.push({ since: a.now - Math.round(age), trigger: { kind: "stale-feed", feedAgeSecs: Math.round(age) }, resume: null });
  }
  const hard = a.mode?.mode === "HARD" ? a.mode : null;
  if (hard && hard.trigger !== "stale") {
    parts.push({
      since: hard.since,
      trigger:
        hard.trigger === "vol"
          ? { kind: "volatility", sigmaRatio: finite(hard.sigmaRatio) ? round2(hard.sigmaRatio) : a.regime.sigmaRatio }
          : { kind: "move", movePct: round2(hard.movePct ?? 0), windowMins: hard.windowMins ?? (hard.trigger === "move60" ? 60 : 5) },
      resume: hard.calmAt,
    });
  } else if (hard && !parts.some((p) => p.trigger.kind === "stale-feed")) {
    parts.push({ since: hard.since, trigger: { kind: "stale-feed", feedAgeSecs: age != null ? Math.round(age) : null }, resume: null });
  }
  if (a.move) {
    parts.push({
      since: a.move.since,
      trigger: { kind: "move", movePct: round2(a.move.movePct), windowMins: a.move.windowMins ?? 5, feed: a.move.feed },
      resume: crisisCalmAt(a.move),
    });
  }
  if (a.vol?.level === "CRISIS") {
    parts.push({
      since: a.vol.since,
      trigger: { kind: "volatility", sigmaRatio: a.regime.sigmaRatio },
      resume: a.vol.calmSince != null ? a.vol.calmSince + CRISIS_CLEAR_SECS : null,
    });
  }
  // CRISIS with none of the three is not reachable (regimeOf); say volatility with no end rather than nothing.
  if (parts.length === 0) parts.push({ since: a.now, trigger: { kind: "volatility", sigmaRatio: a.regime.sigmaRatio }, resume: null });
  const since = Math.min(...parts.map((p) => p.since));
  const resume = parts.some((p) => p.resume == null) ? null : Math.max(...parts.map((p) => p.resume as number));
  const pulled = crisisPullsSince(a.pools, a.symbol, since);
  const landed = pulled.filter((m) => m.pull!.state === "landed" && finite(m.pull!.landedAt)).map((m) => m.pull!.landedAt as number);
  return {
    since,
    trigger: parts[0].trigger,
    poolsPulled: pulled.length,
    pullLatencySecs: landed.length > 0 ? Math.max(0, Math.max(...landed) - since) : null,
    earliestResumeTs: resume,
  };
}

const triggerOfRecord = (r: CrisisRecord): CrisisTrigger =>
  r.kind === "move"
    ? { kind: "move", movePct: r.movePct ?? 0, windowMins: r.windowMins ?? 5, ...(r.feed ? { feed: r.feed } : {}) }
    : { kind: "volatility", sigmaRatio: r.sigmaRatio ?? null };

/** The trigger a pull recorded about itself (pulls from Dec 6 on record the move or the σ ratio). */
function triggerOfPull(m: CrisisPool): CrisisTrigger | null {
  const p = m.pull!;
  if (finite(p.movePct)) return { kind: "move", movePct: p.movePct, windowMins: p.windowMins ?? 5 };
  if (finite(p.sigmaRatio)) return { kind: "volatility", sigmaRatio: p.sigmaRatio };
  return null;
}

type Point = { t: number; pool?: CrisisPool; rec?: CrisisRecord };

/**
 * /safety's crisis log (FINAL_SWEEP J5): the latest `limit` crisis events, newest first.
 *
 * An event is a run of crisis pulls and recorded crisis starts with less than CRISIS_LOG_GAP_SECS
 * between neighbours, across assets. Its time is the first of them: the keeper pulls in the same pass
 * that detects the crisis. Halt-zone pulls within CRISIS_LOG_HALT_JOIN_SECS of its pulls are listed
 * with it. Latency is from that time to the first and the last withdraw that landed. `buysAfterPull`
 * counts buys by outside wallets (not the keeper, not `ours`) on the event's live pools after each
 * pool's pull; sandbox pools are left out of it, as the health count leaves them out.
 */
export function crisisLog(a: {
  pools: Iterable<CrisisPool>;
  events: readonly Pick<PolicyEvent, "market" | "kind" | "ts" | "wallet">[];
  history: readonly CrisisRecord[];
  keeper: string | null;
  ours: ReadonlySet<string>;
  limit?: number;
}): CrisisLogEntry[] {
  const pools = [...a.pools];
  const points: Point[] = [];
  for (const m of pools) if (m.pull?.reason === "crisis" && finite(m.pull.requestedAt)) points.push({ t: m.pull.requestedAt, pool: m });
  for (const r of a.history) if (finite(r.since)) points.push({ t: r.since, rec: r });
  points.sort((x, y) => x.t - y.t);
  const runs: Point[][] = [];
  for (const p of points) {
    const run = runs[runs.length - 1];
    if (run && p.t - run[run.length - 1].t < CRISIS_LOG_GAP_SECS) run.push(p);
    else runs.push([p]);
  }
  const halts = pools.filter((m) => m.pull?.reason === "halt-zone" && finite(m.pull.requestedAt));
  const buysByPool = new Map<string, { ts: number; wallet: string }[]>();
  for (const e of a.events) {
    if (e.kind !== "buy" || e.wallet === a.keeper || a.ours.has(e.wallet)) continue;
    const list = buysByPool.get(e.market) ?? [];
    list.push({ ts: e.ts, wallet: e.wallet });
    buysByPool.set(e.market, list);
  }

  const entries = runs.map((run): CrisisLogEntry => {
    const at = run[0].t;
    const last = run[run.length - 1].t;
    const inRun = new Map<string, CrisisPool>();
    for (const p of run) if (p.pool) inRun.set(p.pool.pda, p.pool);
    const crisisPools = [...inRun.values()];
    for (const m of halts) {
      const t = m.pull!.requestedAt as number;
      if (crisisPools.length > 0 && t >= at - CRISIS_LOG_HALT_JOIN_SECS && t <= last + CRISIS_LOG_HALT_JOIN_SECS) inRun.set(m.pda, m);
    }
    const listed: CrisisLogPool[] = [...inRun.values()]
      .map((m) => ({
        pda: m.pda,
        name: m.name,
        symbol: m.symbol,
        demo: Boolean(m.demo),
        standing: Boolean(m.standing),
        reason: m.pull!.reason === "halt-zone" ? ("halt-zone" as const) : ("crisis" as const),
        state: m.pull!.state,
        requestedAt: m.pull!.requestedAt as number,
        landedAt: finite(m.pull!.landedAt) ? m.pull!.landedAt : null,
        withdrawSig: m.pull!.withdrawSig ?? null,
        withdrawnUsdc: finite(m.pull!.redeemedUsdc) ? m.pull!.redeemedUsdc : null,
      }))
      .sort((x, y) => x.requestedAt - y.requestedAt || symOrder(x.symbol) - symOrder(y.symbol));

    // Assets and their triggers: the recorded starts first, else what each pull recorded about itself.
    const bySym = new Map<Sym, CrisisTrigger[]>();
    for (const p of run) {
      if (p.rec) bySym.set(p.rec.symbol, [...(bySym.get(p.rec.symbol) ?? []), triggerOfRecord(p.rec)]);
    }
    for (const m of crisisPools) {
      if (!bySym.has(m.symbol)) bySym.set(m.symbol, []);
    }
    for (const [sym, triggers] of bySym) {
      if (triggers.length > 0) continue;
      const t = crisisPools.filter((m) => m.symbol === sym).map(triggerOfPull).find((x) => x != null);
      if (t) triggers.push(t);
    }

    const landed = listed.filter((p) => p.state === "landed" && p.landedAt != null).map((p) => p.landedAt as number);
    const known = listed.filter((p) => p.withdrawnUsdc != null);
    let buysAfterPull = 0;
    for (const p of listed) {
      if (p.demo) continue;
      const from = p.landedAt ?? p.requestedAt;
      buysAfterPull += (buysByPool.get(p.pda) ?? []).filter((b) => b.ts > from).length;
    }
    const recs = run.filter((p) => p.rec).map((p) => p.rec!);
    const ongoing = recs.some((r) => r.endedAt == null);
    const endedAt = !ongoing && recs.length > 0 ? Math.max(...recs.map((r) => r.endedAt as number)) : null;
    return {
      at,
      assets: [...bySym.entries()].sort((x, y) => symOrder(x[0]) - symOrder(y[0])).map(([symbol, triggers]) => ({ symbol, triggers })),
      pools: listed,
      firstWithdrawSecs: landed.length > 0 ? Math.max(0, Math.min(...landed) - at) : null,
      allWithdrawnSecs: landed.length > 0 ? Math.max(0, Math.max(...landed) - at) : null,
      withdrawnUsdc: known.length > 0 ? Math.round(known.reduce((s, p) => s + (p.withdrawnUsdc as number), 0) * 100) / 100 : null,
      buysAfterPull,
      endedAt,
      ongoing,
    };
  });
  return entries.reverse().slice(0, a.limit ?? CRISIS_LOG_LIMIT);
}
