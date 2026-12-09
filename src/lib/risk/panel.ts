/**
 * The "Risk rules" panel on Get Covered (DEV_POLISH_ROUND P0-3), as rows of text. Pure, so every
 * branch is unit-tested. Values are read live from the keeper's `/state`:
 *
 *   a failed read (or an older keeper that does not report the field) shows "unavailable"
 *   a signal the keeper reports as not measured (null) shows "not measured"
 *   zero shows as zero
 */
import { fmtUsd } from "../format";
import { SYMBOLS, type KeeperState, type Regime, type Sym } from "../types";
import { CRISIS_CLEAR_SECS, RISK } from "./config";
import { andList } from "./breaker";
import { regimeRefusal, SETTLE_AS_USUAL, staleOf, takeMeasuring, worstRegime } from "./regime";
import { STUCK_CANDLE_FREEZE_MINS, STUCK_FLAT_MOVE, STUCK_FLAT_SECS, STUCK_GAP, STUCK_GAP_SECS, STUCK_RECOVER_GAP, STUCK_RECOVER_READINGS } from "./stuck-mark";

export const UNAVAILABLE = "unavailable";
export const NOT_MEASURED = "not measured";

export interface RiskRow {
  key: "max-payout" | "seed" | "utilization" | "regime" | "pause";
  label: string;
  value: string;
  tone: "ok" | "warn" | "down" | "quiet";
}

export interface RiskRulesView {
  rows: RiskRow[];
  /** Per asset, for the regime chips: null = not measured, undefined = unavailable. */
  regimes: Record<Sym, Regime | null | undefined>;
  /** The rules the keeper and the buy page enforce, in plain words. */
  rules: string[];
}

/** A fraction as a percent for a rule line: 0.0025 -> 0.25. */
const pctOf = (f: number): number => Number((f * 100).toFixed(4));

/** Sale rules that are enforced today. A rule is added here only when its code ships. */
export const RISK_RULE_LINES: readonly string[] = [
  `Cover pays at most your verified Phoenix margin and ${fmtUsd(RISK.MAX_PAYOUT_PER_COVER_USDC, 0)} per policy, checked by the server against Phoenix itself. The simulated preset is exempt.`,
  `No cover for a position within ${RISK.MIN_POS_DIST_TO_LIQ_PCT}% of its liquidation price, or without one.`,
  `No sale once a pool is touched, within ${RISK.HALT_ZONE_PCT}% of its trigger (its halt zone), or in the last minute before it ends. A live 5-minute trigger sits at least ${RISK.LIVE_5M_MIN_STRIKE_PCT}% away.`,
  `No sale on a price older than ${RISK.STALE_SALES_SECS} s; older than ${RISK.STALE_CRISIS_SECS} s, the asset is in CRISIS and sells nothing until the price is fresh.`,
  `A Phoenix price that stops updating pauses new cover on that asset: its mark unchanged for ${STUCK_FLAT_SECS} s while Phoenix's oracle or Pyth moved over ${pctOf(STUCK_FLAT_MOVE)}%, or over ${pctOf(STUCK_GAP)}% from the nearer of them for ${STUCK_GAP_SECS} s. Meanwhile the mark does not count towards a touch, and a pool whose window overlaps the stuck time, or ${STUCK_CANDLE_FREEZE_MINS} or more frozen minutes in Phoenix's candles, is held for review instead of settling NO. Cover resumes after ${STUCK_RECOVER_READINGS} readings in a row with the mark moving and within ${pctOf(STUCK_RECOVER_GAP)}% of them.`,
  `CRISIS when volatility passes ${RISK.CRISIS_X}x its usual level or the price ranges ${RISK.CRISIS_MOVE_5M_PCT}% in 5 minutes or ${RISK.CRISIS_MOVE_60M_PCT}% in an hour: new cover on that asset pauses, the keeper withdraws its liquidity from its pools there, and sales resume after ${Math.round(CRISIS_CLEAR_SECS / 60)} calm minutes. Covers already bought keep tracking and settle as usual.`,
  `Live 24h cover is paused while volatility is elevated, and open 24h pools hold at most ${RISK.MAX_24H_SEED_FRAC * 100}% of the keeper's capital.`,
  `Live pools are priced at ${RISK.PRICE_MULT}x the model's touch odds, more on the side buyers are crowding into or the price is moving toward (the busy-side surcharge).`,
];

const UTIL_WARN_PCT = 60;

export function riskRulesView(keeper: KeeperState | null | undefined, unreachable: boolean): RiskRulesView {
  const read = !unreachable && keeper != null ? keeper : null;
  const regimes = {} as Record<Sym, Regime | null | undefined>;
  for (const s of SYMBOLS) {
    const r = read?.risk?.[s];
    regimes[s] = r && "regime" in r ? (r.regime ?? null) : undefined;
  }

  const maxPayout: RiskRow = {
    key: "max-payout",
    label: "Max payout",
    value: read && Number.isFinite(read.maxPayoutUsdc) ? `${fmtUsd(read.maxPayoutUsdc, 0)} per cover` : UNAVAILABLE,
    tone: read ? "ok" : "down",
  };
  // MASTER_DEV_HANDOFF D5: a visitor's pool and a standing 24h pool are seeded differently; both from the keeper.
  const known = (n: number | undefined): n is number => typeof n === "number" && Number.isFinite(n);
  const visitorSeed = read && known(read.seedUsdc) ? read.seedUsdc : null;
  const standingSeed = read && known(read.standingSeedUsdc) ? read.standingSeedUsdc : null;
  const seed: RiskRow = {
    key: "seed",
    label: "Seed per pool",
    value:
      visitorSeed == null
        ? UNAVAILABLE
        : `${fmtUsd(visitorSeed, 0)} per visitor pool · ${standingSeed == null ? "standing pool unavailable" : `${fmtUsd(standingSeed, 0)} per standing pool`}`,
    tone: visitorSeed == null ? "down" : "ok",
  };

  let utilization: RiskRow;
  if (!read || !("utilization" in read)) utilization = { key: "utilization", label: "Utilization", value: UNAVAILABLE, tone: "down" };
  else if (read.utilization == null) utilization = { key: "utilization", label: "Utilization", value: NOT_MEASURED, tone: "quiet" };
  else {
    const u = read.utilization;
    utilization = {
      key: "utilization",
      label: "Utilization",
      value: `${u.pct.toFixed(1)}% of the seed cap (${fmtUsd(u.deployedUsdc, 0)} of ${fmtUsd(u.capUsdc, 0)})`,
      tone: u.pct >= UTIL_WARN_PCT ? "warn" : "ok",
    };
  }

  const measured = Object.values(regimes).filter((r) => r !== undefined);
  const worst = worstRegime(Object.values(regimes));
  const regime: RiskRow = {
    key: "regime",
    label: "Regime",
    value: !read || measured.length === 0 ? UNAVAILABLE : (worst ?? NOT_MEASURED),
    tone: !read || measured.length === 0 ? "down" : worst === "CRISIS" ? "warn" : worst == null ? "quiet" : worst === "ELEVATED" ? "warn" : "ok",
  };

  let pause: RiskRow;
  if (!read || !("haltReason" in read)) pause = { key: "pause", label: "Pause", value: UNAVAILABLE, tone: "down" };
  else {
    const line = pauseLine(read);
    pause = line ? { key: "pause", label: "Pause", value: line, tone: "warn" } : { key: "pause", label: "Pause", value: "None: cover is on sale", tone: "ok" };
  }

  return { rows: [maxPayout, seed, utilization, regime, pause], regimes, rules: [...RISK_RULE_LINES] };
}

/** The assets in CRISIS, with the keeper's reason, for the banner. Empty on a failed read. */
export function crisisAssets(keeper: KeeperState | null | undefined, unreachable: boolean): { symbol: Sym; reason: string | null }[] {
  if (unreachable || !keeper) return [];
  return SYMBOLS.filter((s) => keeper.risk?.[s]?.regime === "CRISIS").map((s) => ({ symbol: s, reason: keeper.risk?.[s]?.regimeReason ?? null }));
}

/**
 * The Pause row (FINAL_SWEEP J2): the keeper's per-asset pause lines ("New SOL cover is paused (market
 * volatility): …", one per asset) become one calm line naming the assets in a circuit breaker. Anything
 * else the keeper said (the kill switch, its SOL reserve) is kept after it, word for word.
 */
export function pauseLine(keeper: Pick<KeeperState, "haltReason" | "risk">): string | null {
  const halt = keeper.haltReason ?? null;
  const paused = SYMBOLS.filter((s) => keeper.risk?.[s]?.regime === "CRISIS");
  let rest = halt ?? "";
  const stale: { symbol: Sym; ageSecs: number }[] = [];
  const fast: Sym[] = [];
  for (const s of paused) {
    const reason = keeper.risk?.[s]?.regimeReason ?? null;
    const raw = regimeRefusal(s, { regime: "CRISIS", reason, markStuck: keeper.risk?.[s]?.markStuck ?? null });
    if (raw) rest = rest.split(raw).join(" ");
    // Finding 12: a price Phoenix stopped sending is not "the market moving too fast".
    const old = staleOf(reason);
    if (old) stale.push({ symbol: s, ageSecs: old.ageSecs });
    else fast.push(s);
  }
  // Finding 7: after a restart the keeper gives one measuring sentence per asset; say it once.
  const measuring = takeMeasuring(rest);
  rest = measuring.rest;
  const measuringSyms = measuring.found > 0 ? SYMBOLS.filter((s) => (halt ?? "").includes(`still measuring ${s} volatility`)) : [];
  if (paused.length === 0 && measuring.found === 0) return halt;

  const parts: string[] = [];
  if (fast.length > 0) parts.push(`Circuit breaker on ${andList(fast)}: new cover there is paused while the market moves too fast.`);
  for (const o of stale) parts.push(`New ${o.symbol} cover is paused: Phoenix's ${o.symbol} price is ${o.ageSecs} s old. It resumes by itself when the price is fresh.`);
  if (measuringSyms.length > 0) {
    const left = measuring.leftMins == null ? "" : measuring.leftMins === 0 ? " (under a minute left)" : ` (about ${measuring.leftMins} min left)`;
    parts.push(`New cover is paused for ${andList(measuringSyms)}: the keeper restarted and is measuring volatility${left}.`);
  }
  const calm = `${parts.join(" ")} ${SETTLE_AS_USUAL}`;
  return rest ? `${calm} ${rest}` : calm;
}
