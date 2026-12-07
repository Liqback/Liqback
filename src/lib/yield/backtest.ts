/**
 * The Earn panel's backtest figures (YIELD_SPEC §4.2), read from `public/yield/backtest.json`, a copy of
 * `regime-backtest/results/yield-backtest.json`. Every range /earn shows is computed here from that file;
 * none is typed in. Prices in the backtest are real (Binance SOL 1-minute candles); buyer demand is
 * assumed, so every figure is a backtest estimate, never a promise.
 *
 * Window returns (the 9 market regimes) are shown as they are, never annualised: a 9-day crash
 * annualises to nonsense (§1.3).
 */
import { MIN_DEPOSIT_USDC } from "./params";

export type Tranche = "safe" | "boost";
/** Typical: honest buyers at launch pace. Stress: fast bots (1-minute perfect foresight, an upper bound). */
export type Scenario = "typical" | "stress";
/** gross_1k: before pool rent (devnet). afterRent_20k: rent charged to a $20k book (mainnet copy). */
export type AnnualView = "gross_1k" | "afterRent_5k" | "afterRent_20k";

/** Devnet copy uses the figures before pool rent, labelled so (§4.2). */
export const DEVNET_VIEW: AnnualView = "gross_1k";

/** The minimum deposit, from the ledger's constant. There is no maximum: the estimate is amount × rate. */
export const AMOUNT_MIN = MIN_DEPOSIT_USDC;

/** One long run (a year or more), as a simple annual rate: total × 365 / days. */
export interface AnnualRow {
  safeAprPct: number;
  safeWorstSeedAprPct: number;
  boostAprPct: number;
  boostWorstSeedAprPct: number;
  safeMaxDDPct: number;
  boostMaxDDPct: number;
  singlePoolAprPct: number;
}

/** A window return in percent: the mean over seeds and the worst seed. */
export interface WindowStat {
  meanPct: number;
  worstSeedPct: number;
}

export interface RegimeFlow {
  safe: WindowStat;
  boost: WindowStat;
  single: WindowStat;
  safeMaxDDPct: number;
  boostMaxDDPct: number;
}

/** The three buyer flows each regime window was run with, as the file names them. */
export const FLOW = {
  honest: "honest",
  bots: "bots (preBot1m+sniper)",
  botsLag: "bots + 2m oracle lag",
} as const;
export type FlowKey = (typeof FLOW)[keyof typeof FLOW];

export interface Regime {
  key: string;
  name: string;
  days: number;
  flows: Partial<Record<FlowKey, RegimeFlow>> & { [FLOW.honest]: RegimeFlow; [FLOW.bots]: RegimeFlow };
}

export interface Backtest {
  generated: string;
  source: string;
  disclaimer: string;
  annual: Record<AnnualView, Record<string, AnnualRow>>;
  /** In file order. */
  regimes: Regime[];
}

/** The long runs the calculator reads, per scenario (§4.2): full 2025 and Jan 2023 – Oct 2026, at launch pace. */
export const SCENARIO_ROWS: Record<Scenario, readonly [string, string]> = {
  typical: ["full2025_launch_honest", "jan2023_oct2026_launch_honest"],
  stress: ["full2025_launch_bots", "jan2023_oct2026_launch_bots"],
};
/** The regime flow the market chips show for each scenario. */
export const SCENARIO_FLOW: Record<Scenario, FlowKey> = { typical: FLOW.honest, stress: FLOW.bots };

const VIEWS: AnnualView[] = ["gross_1k", "afterRent_5k", "afterRent_20k"];
const ANNUAL_FIELDS: (keyof AnnualRow)[] = [
  "safeAprPct",
  "safeWorstSeedAprPct",
  "boostAprPct",
  "boostWorstSeedAprPct",
  "safeMaxDDPct",
  "boostMaxDDPct",
  "singlePoolAprPct",
];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function windowStat(v: unknown): WindowStat | null {
  if (!isObj(v)) return null;
  const meanPct = num(v.meanPct);
  const worstSeedPct = num(v.worstSeedPct);
  return meanPct == null || worstSeedPct == null ? null : { meanPct, worstSeedPct };
}

function regimeFlow(v: unknown): RegimeFlow | null {
  if (!isObj(v)) return null;
  const safe = windowStat(v.safe);
  const boost = windowStat(v.boost);
  const single = windowStat(v.single);
  const safeMaxDDPct = num(v.safeMaxDDPct);
  const boostMaxDDPct = num(v.boostMaxDDPct);
  if (!safe || !boost || !single || safeMaxDDPct == null || boostMaxDDPct == null) return null;
  return { safe, boost, single, safeMaxDDPct, boostMaxDDPct };
}

function annualRow(v: unknown): AnnualRow | null {
  if (!isObj(v)) return null;
  const out = {} as AnnualRow;
  for (const f of ANNUAL_FIELDS) {
    const n = num(v[f]);
    if (n == null) return null;
    out[f] = n;
  }
  return out;
}

/**
 * The backtest file, checked. Null when anything the panel reads is missing or not a number: the panel
 * then says the backtest is unavailable rather than drawing a figure from a half-read file.
 */
export function parseBacktest(raw: unknown): Backtest | null {
  if (!isObj(raw) || !isObj(raw.annual) || !isObj(raw.regimes)) return null;
  const annual = {} as Backtest["annual"];
  for (const view of VIEWS) {
    const rows = raw.annual[view];
    if (!isObj(rows)) return null;
    annual[view] = {};
    for (const [k, v] of Object.entries(rows)) {
      const row = annualRow(v);
      if (row) annual[view][k] = row;
    }
  }
  // The rows the calculator and the cards read must all be there, in the two views the site uses.
  for (const view of ["gross_1k", "afterRent_20k"] as const) {
    for (const k of [...SCENARIO_ROWS.typical, ...SCENARIO_ROWS.stress]) if (!annual[view][k]) return null;
  }
  const regimes: Regime[] = [];
  for (const [key, v] of Object.entries(raw.regimes)) {
    if (!isObj(v) || typeof v.name !== "string") return null;
    const days = num(v.days);
    const honest = regimeFlow(v[FLOW.honest]);
    const bots = regimeFlow(v[FLOW.bots]);
    if (days == null || days <= 0 || !honest || !bots) return null;
    const lag = regimeFlow(v[FLOW.botsLag]);
    regimes.push({ key, name: v.name, days, flows: { [FLOW.honest]: honest, [FLOW.bots]: bots, ...(lag ? { [FLOW.botsLag]: lag } : {}) } });
  }
  if (regimes.length === 0) return null;
  return {
    generated: typeof raw.generated === "string" ? raw.generated : "",
    source: typeof raw.source === "string" ? raw.source : "",
    disclaimer: typeof raw.disclaimer === "string" ? raw.disclaimer : "",
    annual,
    regimes,
  };
}

const meanApr = (r: AnnualRow, t: Tranche) => (t === "safe" ? r.safeAprPct : r.boostAprPct);
const worstApr = (r: AnnualRow, t: Tranche) => (t === "safe" ? r.safeWorstSeedAprPct : r.boostWorstSeedAprPct);

export interface YearEstimate {
  amount: number;
  lowPct: number;
  highPct: number;
  /** amount × lowPct / 100: negative is a loss. Never below −amount (a tranche can lose all of it, not more). */
  lowUsd: number;
  highUsd: number;
  view: AnnualView;
  rows: readonly [string, string];
}

/**
 * "Estimated USDC in 12 months" (§4.2): amount × [worst-seed rate, mean rate] from the scenario's two
 * long runs, showing the lower of the two lows and the higher of the two highs. The amount is used as
 * typed (DECLUTTER_SPEC §8.3): $10.50 stays $10.50 and $25,000 is estimated on $25,000. Only a value
 * that is not a positive number counts as 0.
 */
export function estimateYear(
  bt: Backtest,
  { amount, tranche, scenario, view = DEVNET_VIEW }: { amount: number; tranche: Tranche; scenario: Scenario; view?: AnnualView },
): YearEstimate {
  const keys = SCENARIO_ROWS[scenario];
  const rows = keys.map((k) => bt.annual[view][k]);
  const lowPct = Math.min(...rows.map((r) => Math.min(worstApr(r, tranche), meanApr(r, tranche))));
  const highPct = Math.max(...rows.map((r) => Math.max(worstApr(r, tranche), meanApr(r, tranche))));
  const a = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const usd = (pct: number) => Math.max(-a, (a * pct) / 100);
  return { amount: a, lowPct, highPct, lowUsd: usd(lowPct), highUsd: usd(highPct), view, rows: keys };
}

export interface PctRange {
  lowPct: number;
  highPct: number;
}

export interface WorstWindow {
  pct: number;
  regime: string;
  flow: FlowKey;
}

export interface TrancheFigures {
  /** Launch pace, honest buyers, full 2025: after rent at a $20k book to before pool rent. */
  headline: PctRange;
  /** Launch pace long runs before pool rent, honest buyers to fast bots (mean of the seeds). */
  range: PctRange;
  /** Safe: the worst seed of any window, any flow. Boost: the worst seed with honest buyers. */
  worstWindow: WorstWindow;
  /** The worst seed of any window under bots (both bot flows). */
  worstBotWindow: WorstWindow;
}

function worstOf(bt: Backtest, tranche: Tranche, flows: FlowKey[]): WorstWindow {
  let worst: WorstWindow | null = null;
  for (const r of bt.regimes) {
    for (const f of flows) {
      const stat = r.flows[f]?.[tranche];
      if (stat && (!worst || stat.worstSeedPct < worst.pct)) worst = { pct: stat.worstSeedPct, regime: r.name, flow: f };
    }
  }
  // parseBacktest only lets through a file with at least one regime holding honest and bot flows.
  return worst!;
}

/** The figures on a Safe or Boost card (§4.1), all from the file. */
export function trancheFigures(bt: Backtest, tranche: Tranche): TrancheFigures {
  const fullHonest = SCENARIO_ROWS.typical[0];
  const heads = (["afterRent_20k", "gross_1k"] as const).map((v) => meanApr(bt.annual[v][fullHonest], tranche));
  const launch = [...SCENARIO_ROWS.typical, ...SCENARIO_ROWS.stress].map((k) => meanApr(bt.annual.gross_1k[k], tranche));
  const allFlows = [FLOW.honest, FLOW.bots, FLOW.botsLag];
  return {
    headline: { lowPct: Math.min(...heads), highPct: Math.max(...heads) },
    range: { lowPct: Math.min(...launch), highPct: Math.max(...launch) },
    worstWindow: worstOf(bt, tranche, tranche === "safe" ? allFlows : [FLOW.honest]),
    worstBotWindow: worstOf(bt, tranche, [FLOW.bots, FLOW.botsLag]),
  };
}

export interface RegimeChip {
  key: string;
  name: string;
  days: number;
  flow: FlowKey;
  safe: WindowStat;
  boost: WindowStat;
  single: WindowStat;
}

/** One chip per market regime: window returns for the scenario's flow, exactly as the file has them. */
export function regimeChips(bt: Backtest, scenario: Scenario): RegimeChip[] {
  const flow = SCENARIO_FLOW[scenario];
  return bt.regimes.map((r) => {
    const f = r.flows[flow]!;
    return { key: r.key, name: r.name, days: r.days, flow, safe: f.safe, boost: f.boost, single: f.single };
  });
}

// ---- display ---------------------------------------------------------------

const MINUS = "−";

/** "+1.3%", "−50.8%", "0.0%": a signed window return. */
export function fmtSignedPct(v: number, decimals = 1): string {
  const r = Number(Math.abs(v).toFixed(decimals));
  if (r === 0) return `${(0).toFixed(decimals)}%`;
  return `${v < 0 ? MINUS : "+"}${r.toFixed(decimals)}%`;
}

/** "~39–40%/yr" or "~39%/yr" when both ends round to the same whole number. */
export function fmtApproxYearly({ lowPct, highPct }: PctRange): string {
  const lo = Math.round(lowPct);
  const hi = Math.round(highPct);
  const n = (x: number) => (x < 0 ? `${MINUS}${Math.abs(x)}` : `${x}`);
  return lo === hi ? `~${n(lo)}%/yr` : `~${n(lo)}–${n(hi)}%/yr`;
}

/** "7–40%/yr", or "−100% to +85%/yr" once the low end is a loss. */
export function fmtYearlyRange({ lowPct, highPct }: PctRange): string {
  const lo = Math.round(lowPct);
  const hi = Math.round(highPct);
  if (lo < 0) return `${fmtSignedPct(lo, 0)} to ${fmtSignedPct(hi, 0)}/yr`;
  return lo === hi ? `${lo}%/yr` : `${lo}–${hi}%/yr`;
}

/** Dollars for the estimate: whole dollars from $1,000 up, cents below (a $10 deposit earns cents). */
export function fmtEstimateUsd(v: number, amount: number): string {
  const decimals = amount >= 1000 ? 0 : 2;
  const r = Number(Math.abs(v).toFixed(decimals));
  const body = `$${r.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  return v < 0 && r !== 0 ? `${MINUS}${body}` : body;
}

/** "$378 – $396", or one figure when both ends are the same (Boost wiped under bots: "−$1,000"). */
export function fmtEstimateRange(e: YearEstimate): string {
  const lo = fmtEstimateUsd(e.lowUsd, e.amount);
  const hi = fmtEstimateUsd(e.highUsd, e.amount);
  return lo === hi ? lo : `${lo} – ${hi}`;
}
