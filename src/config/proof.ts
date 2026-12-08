/**
 * `/proof`: the SIMULATED solvency result, copied from the data it comes from and never from memory.
 *
 * Source: the LP solvency grid of the pause study (`docs/pause-study/lpgrid.cjs`, run with
 * `SETS=current,P3e`). Its totals are in `docs/pause-study/results-final-lp.txt`, and the rerun kept
 * with "Why Liqback works" agrees (`docs/why-liqback-verify/lp-grid-summary.txt`, from
 * `lp-grid-rerun.json`: 210 rows × 4 seeds per rule set). tests/proof.test.ts reads the totals file
 * and fails if a number here differs from it.
 *
 * WHICH RULES THE GRID COVERS (docs/pause-study/rules.cjs). Two rule sets, and neither is the one the
 * keeper runs today:
 *   current   "current e2ac717": the keeper's rules as of that build (the morning of Dec 6 2026), at
 *             base volatility SOL 0.85 / BTC 0.55 / ETH 0.65 (`CUR_BASE`)
 *   P3e       a planned rule set that is not shipped, at SOL 0.85 / BTC 0.75 / ETH 0.80 (`CAL_BASE`): the
 *             keeper's bases today, but with the planned risk modes and looser pause rules, which are off
 * The keeper moved to BTC 0.75 / ETH 0.80 later on Dec 6 (src/lib/engine/barrier.ts DEFAULT_VOL), and
 * the grid has no run of today's rules at those bases. The page says so beside the result
 * (`simScopeNote`), and tests/proof.test.ts fails if the bases here stop matching the study's or if
 * a row's "live today" answer stops matching DEFAULT_VOL.
 *
 * What the two counts mean in the simulator (`docs/pause-study/sim_pause.cjs`):
 *   breaches         a pool whose YES or NO claims were larger than its own vault ("underfunded")
 *   lossBeyondSeed   a pool whose LPs lost more than they had put in
 */
import { DEFAULT_VOL } from "../lib/engine/barrier";
import type { Sym } from "../lib/types";

/** The grid: 5 × 3 × 2 × 7 × 4 = 840 runs for each rule set. */
export const SIM_GRID = {
  /** `PERIODS` in docs/pause-study/rules.cjs: last12, last30, dec1to6, ftx, aug24. */
  periods: ["Dec 6 2025 – Dec 6 2026", "Nov 6 – Dec 6 2026", "Dec 1–6 2026", "Nov 6–15 2022 (the FTX collapse)", "Aug 1–11 2024 (the August 2024 crash)"],
  assets: ["SOL", "BTC", "ETH"],
  /** LP book sizes, `TIERS` in docs/pause-study/sim_pause.cjs (capital in simulated USDC). */
  tiers: [
    { id: "B", capitalUsd: 1000 },
    { id: "C", capitalUsd: 5000 },
  ],
  /** Buyer flows, by their names in lpgrid.cjs. The first four are honest demand; the last three trade against the pool. */
  flows: ["low", "med", "high", "skew", "informed", "arb", "competitive"],
  seeds: 4,
} as const;

export const SIM_RUNS_PER_RULE_SET = SIM_GRID.periods.length * SIM_GRID.assets.length * SIM_GRID.tiers.length * SIM_GRID.flows.length * SIM_GRID.seeds;

export interface SimRuleSet {
  /** The rule set's name in the data files. */
  id: "current" | "P3e";
  label: string;
  note: string;
  /** The base volatility the runs used, per asset (`CUR_BASE` or `CAL_BASE` in rules.cjs). */
  bases: Record<Sym, number>;
  /** False for a plan: rules the keeper has never run. */
  shipped: boolean;
  runs: number;
  /** Pools whose claims were larger than their own vault. */
  underfunded: number;
  /** Pools whose LPs lost more than their seed. */
  lossBeyondSeed: number;
  /** Worst result of a whole LP book, any buyer flow, in % of the book. */
  worstAnyPct: number;
  /** The same over the four honest demand flows (low, medium, high, skewed). */
  worstHonestPct: number;
  /** Worst loss of a single pool as a share of its seed (1 would be the whole seed). */
  worstPoolLossOverSeed: number;
}

/** In the files' order: the keeper's rules as of build e2ac717 (the morning of Dec 6 2026), then the planned set that is not shipped. */
export const SIM_RULE_SETS: readonly SimRuleSet[] = [
  {
    id: "current",
    label: "Earlier rules (morning of Dec 6 2026)",
    note: "the keeper's rules on the morning of Dec 6 2026, before its BTC and ETH base volatility was raised",
    bases: { SOL: 0.85, BTC: 0.55, ETH: 0.65 },
    shipped: true,
    runs: 840,
    underfunded: 0,
    lossBeyondSeed: 0,
    worstAnyPct: -40.3,
    worstHonestPct: -3.0,
    worstPoolLossOverSeed: 0.94,
  },
  {
    id: "P3e",
    label: "Planned rules (not shipped)",
    note: "a planned rule set from the same study: the keeper's base volatility today, but other rules differ; not shipped",
    bases: { SOL: 0.85, BTC: 0.75, ETH: 0.8 },
    shipped: false,
    runs: 840,
    underfunded: 0,
    lossBeyondSeed: 0,
    worstAnyPct: -38.8,
    worstHonestPct: -8.4,
    worstPoolLossOverSeed: 0.77,
  },
];

/** The label every simulated figure on the page carries. */
export const SIM_LABEL = "Simulated";

/** The repo paths the simulated block names, and links when the source link is set. */
export const SIM_DOC = "docs/WHY_LIQBACK_WORKS.md";
export const SIM_DATA = "docs/pause-study/results-final-lp.txt";

/** The headline, built from the numbers above so the sentence cannot drift from them. */
export function simHeadline(sets: readonly SimRuleSet[] = SIM_RULE_SETS): string {
  const same = (pick: (s: SimRuleSet) => number) => sets.every((s) => pick(s) === pick(sets[0]));
  if (!sets.length || !same((s) => s.underfunded) || !same((s) => s.lossBeyondSeed) || !same((s) => s.runs)) {
    return sets.map((s) => `${s.label}: ${s.underfunded} underfunded pools, ${s.lossBeyondSeed} losses beyond seed in ${s.runs} runs`).join(" · ");
  }
  const s = sets[0];
  return `${s.underfunded} underfunded pools, ${s.lossBeyondSeed} losses beyond seed in ${s.runs} runs per rule set`;
}

const SIM_ASSETS: readonly Sym[] = ["SOL", "BTC", "ETH"];

/** "SOL 0.85 · BTC 0.75 · ETH 0.80". */
export const fmtBases = (b: Record<Sym, number>): string => SIM_ASSETS.map((a) => `${a} ${b[a].toFixed(2)}`).join(" · ");

/**
 * Why a simulated rule set is not the one the keeper runs today, printed in the table row by row.
 * A "yes" is never worked out here: matching bases alone would not prove the other rules match, so
 * a rule set that passes both checks reads "Not confirmed" until the grid is rerun on the keeper's
 * rules and this file is changed with it.
 */
export function simLiveToday(s: SimRuleSet, live: Record<Sym, number> = DEFAULT_VOL): string {
  if (!s.shipped) return "No: a plan, not shipped";
  if (!SIM_ASSETS.every((a) => s.bases[a] === live[a])) return "No: not the keeper's base volatility";
  return "Not confirmed";
}

/** The line beside the headline that says which rules the figure is for, with the keeper's own bases read from DEFAULT_VOL. */
export function simScopeNote(sets: readonly SimRuleSet[] = SIM_RULE_SETS, live: Record<Sym, number> = DEFAULT_VOL): string {
  const keeper = `the keeper's current rule set (base volatility ${fmtBases(live)}, since Dec 6 2026)`;
  if (sets.every((s) => simLiveToday(s, live).startsWith("No:"))) {
    // A set can share the keeper's bases and still not be its rules (the planned set does): say so.
    const same = sets.filter((s) => SIM_ASSETS.every((a) => s.bases[a] === live[a]));
    const shared = same.length
      ? `: ${same.map((s) => `“${s.label}”`).join(" and ")} ${same.length === 1 ? "has" : "have"} the same base volatility, but other rules differ`
      : "";
    return `Not a test of the rules live today. The grid covers ${sets.length} rule sets, named in the table, and ${sets.length === 2 ? "neither" : "none"} is ${keeper}${shared}.`;
  }
  return `Not confirmed as a test of the rules live today. The grid covers ${sets.length} rule sets, named in the table; whether one of them is ${keeper} has not been checked.`;
}
