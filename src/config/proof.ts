/**
 * `/proof`: the SIMULATED solvency result, copied from the data it comes from and never from memory.
 *
 * Source: the LP solvency grid of the pause study (`docs/pause-study/lpgrid.cjs`, run with
 * `SETS=current,P3e`). Its totals are in `docs/pause-study/results-final-lp.txt`, and the rerun kept
 * with "Why Airbag works" agrees (`docs/why-airbag-verify/lp-grid-summary.txt`, from
 * `lp-grid-rerun.json`: 210 rows × 4 seeds per rule set). tests/proof.test.ts reads the totals file
 * and fails if a number here differs from it.
 *
 * What the two counts mean in the simulator (`docs/pause-study/sim_pause.cjs`):
 *   breaches         a pool whose YES or NO claims were larger than its own vault ("underfunded")
 *   lossBeyondSeed   a pool whose LPs lost more than they had put in
 */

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

/** In the files' order: the rules the keeper runs, then the planned set that is not shipped. */
export const SIM_RULE_SETS: readonly SimRuleSet[] = [
  {
    id: "current",
    label: "Live rules",
    note: "the pause rules the keeper runs today",
    runs: 840,
    underfunded: 0,
    lossBeyondSeed: 0,
    worstAnyPct: -40.3,
    worstHonestPct: -3.0,
    worstPoolLossOverSeed: 0.94,
  },
  {
    id: "P3e",
    label: "Planned rules (P3e)",
    note: "the pause-reduction plan, not shipped",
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
export const SIM_DOC = "docs/WHY_AIRBAG_WORKS.md";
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
