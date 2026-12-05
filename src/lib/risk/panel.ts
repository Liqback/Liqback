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
import { RISK } from "./config";
import { worstRegime } from "./regime";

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

/** Sale rules that are enforced today. A rule is added here only when its code ships. */
export const RISK_RULE_LINES: readonly string[] = [
  `Cover pays at most your verified Phoenix margin and ${fmtUsd(RISK.MAX_PAYOUT_PER_COVER_USDC, 0)} per policy, checked by the server against Phoenix itself. The simulated preset is exempt.`,
  `No cover for a position within ${RISK.MIN_POS_DIST_TO_LIQ_PCT}% of its liquidation price, or without one.`,
  "No sale once a pool is touched, inside its halt zone, or in the last minute before it ends.",
  `No sale on a price older than ${RISK.STALE_SALES_SECS} s; older than ${RISK.STALE_CRISIS_SECS} s, the asset is in CRISIS.`,
  "CRISIS pauses new cover on that asset. Covers already bought keep tracking and settle as usual.",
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
  const seed: RiskRow = {
    key: "seed",
    label: "Seed per pool",
    value: read && typeof read.seedUsdc === "number" && Number.isFinite(read.seedUsdc) ? `${fmtUsd(read.seedUsdc, 0)} mUSDC` : UNAVAILABLE,
    tone: read && typeof read.seedUsdc === "number" ? "ok" : "down",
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
  else if (read.haltReason) pause = { key: "pause", label: "Pause", value: read.haltReason, tone: "warn" };
  else pause = { key: "pause", label: "Pause", value: "None: cover is on sale", tone: "ok" };

  return { rows: [maxPayout, seed, utilization, regime, pause], regimes, rules: [...RISK_RULE_LINES] };
}

/** The assets in CRISIS, with the keeper's reason, for the banner. Empty on a failed read. */
export function crisisAssets(keeper: KeeperState | null | undefined, unreachable: boolean): { symbol: Sym; reason: string | null }[] {
  if (unreachable || !keeper) return [];
  return SYMBOLS.filter((s) => keeper.risk?.[s]?.regime === "CRISIS").map((s) => ({ symbol: s, reason: keeper.risk?.[s]?.regimeReason ?? null }));
}
