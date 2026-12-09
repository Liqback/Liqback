/**
 * Proof of Solvency (F4): the whole `/api/safety` answer, from injected sources
 * so the unit tests can run it on fixtures and failures. The route wires the real
 * keeper, chain and price reads (src/app/api/safety/route.ts).
 */
import { BACKING_RULE, SAFETY_MAX_POOLS } from "../../config/safety";
import { SYMBOLS, type AssetMode, type CrisisLogEntry, type KeeperState, type MarkStuck, type RiskModeSummary, type Sym } from "../types";
import { VENUE_PREFIX } from "../venues/pool-name";
import { pulledSummary } from "./crisis-log";
import { keeperCapital, ledgerBadge, ledgerPool, ledgerTotals, type Badge, type LedgerPool, type LedgerTotals, type PoolMeta, type PoolRead, type SideShare } from "./ledger";
import { runwayDays } from "./runway";
import { KEEPER_FLOOR_SOL } from "../engine/keeper-status";
import type { SolMoveKind, SolSpend } from "@keeper/sol-ledger";

/** The keeper's SOL out over the last day by kind, largest first; null until its ledger has read anything. */
function solOut(s: SolSpend | null | undefined): SafetyReport["keeper"]["solOut"] {
  if (!s || s.since == null || !Number.isFinite(s.outSol)) return null;
  const kinds = (Object.entries(s.byKind) as [SolMoveKind, { count: number; sol: number }][])
    .map(([kind, v]) => ({ kind, count: v.count, sol: v.sol }))
    .sort((a, b) => b.sol - a.sol);
  const behind = s.behind && s.behind.waiting > 0 ? { behind: { readTo: s.behind.readTo ?? null, waiting: s.behind.waiting } } : {};
  return { hours: s.hours, sol: s.outSol, kinds, gapAt: s.gapAt ?? null, ...behind };
}

/** The keeper health fields the report shows (a subset of keeper/health.ts KeeperHealth). */
export interface HealthLike {
  status?: string;
  /** "safety-pause": amber only because the safety system paused cover on purpose (FINAL_SWEEP J1). */
  mode?: string;
  keeperSol?: number | null;
  keeperUsdc?: number | null;
  regime?: string | null;
  haltReason?: string;
  /** The kill switch is on: no new pools and no sales (keeper/health.ts). */
  killSwitch?: boolean;
  /** Outside wallets' buys on live pools after a touch (pages), and sandbox / our test wallets' (information). */
  swapsAfterTouch?: number;
  swapsAfterTouchDemoOrTest?: number;
  /** Each asset's stuck Phoenix mark, or null while it updates (keeper/health.ts `markStuckByAsset`). */
  markStuckByAsset?: Record<string, MarkStuck | null> | null;
}

export interface SafetySources {
  /** The keeper's state (pool list), or null when it could not be read. */
  state(): Promise<KeeperState | null>;
  health(): Promise<HealthLike | null>;
  /** Chain reads for these pools, in the same order. May throw: every pool is then unknown. */
  readPools(pdas: string[], keeper: string | null): Promise<PoolRead[]>;
  spot(): Promise<Partial<Record<Sym, number>>>;
  now(): number;
  /** Seed cap: keeper/limits.ts GLOBAL_SEED_CAP_FRAC. */
  globalCapFrac: number;
  /** The per-asset and per-side seed caps, when keeper/limits.ts enforces them; absent = not enforced. */
  assetCapFrac?: number | null;
  sideCapFrac?: number | null;
  ruleConfirmed?: boolean;
}

export interface SafetyReport {
  ok: true;
  asOf: number;
  badge: Badge;
  reason: string;
  /** The keeper's health mode; null when its health could not be read. */
  mode?: "normal" | "safety-pause" | null;
  /** B7: the line above a ledger where every open pool is pulled and nothing is owed; null otherwise. */
  pulledSummary?: string | null;
  /** J5: the keeper's crisis events, newest first; null when the keeper did not report them (unavailable). */
  crisisLog?: CrisisLogEntry[] | null;
  rule: { confirmed: boolean; checkedOn: string; text: string };
  pools: LedgerPool[];
  totals: LedgerTotals;
  keeper: {
    address: string | null;
    sol: number | null;
    usdc: number | null;
    capitalUsd: number | null;
    deployedUsd: number | null;
    deployedShare: number | null;
    globalCapFrac: number;
    /** Enforced per-asset and per-side caps; null = not enforced by the keeper. */
    assetCapFrac: number | null;
    sideCapFrac: number | null;
    sides: SideShare[];
    /** SOL spent per day (null until the keeper has ~6 h of samples), and the hours it is measured over. */
    burnPerDay: number | null;
    burnHours: number | null;
    /** Days of SOL at that burn down to the keeper's 1 SOL reserve; null when unknown or when nothing was spent. */
    runwayDays: number | null;
    /**
     * Before `burnPerDay` is known (under 6 h of samples, from 1 h): the burn so far, and the days of
     * SOL at it, to be shown as an early estimate over `burnHours`. Null otherwise.
     */
    burnEarlyPerDay: number | null;
    runwayEarlyDays: number | null;
    /**
     * Where the keeper's SOL went over the last day, read from its own transactions (keeper/sol-ledger):
     * the total out, and per kind (pools opened, fee grants...) largest first. Null until the keeper has
     * read any; `gapAt` when a pass could not read them all; `behind` while transactions are still waiting
     * to be read (the sums then only go up to `readTo`).
     */
    solOut: {
      hours: number;
      sol: number;
      kinds: { kind: SolMoveKind; count: number; sol: number }[];
      gapAt: number | null;
      behind?: { readTo: number | null; waiting: number };
    } | null;
    regime: string | null;
    haltReason: string | null;
    health: string | null;
    /** The kill switch is on; null when the keeper did not say. */
    killSwitch?: boolean | null;
    /**
     * Each asset's Phoenix mark (keeper /health `markStuckByAsset`): a stuck spell, or null while it updates.
     * Null where the keeper did not report it.
     */
    markStuck: Partial<Record<Sym, MarkStuck | null>> | null;
    /**
     * Buys that landed after a pool's touch over the last day of touches: by outside wallets on live
     * pools (`live`, red health) and on sandbox pools or by our own test wallets (`demoOrTest`, shown
     * as information). Null where the keeper did not report the figure.
     */
    buysAfterTouch: { live: number | null; demoOrTest: number | null };
  };
  /**
   * /safety's "Risk modes" row (PAUSE_REDUCTION_SPEC §4.5 item 5): "on" with the keeper's minutes per
   * mode and each asset's mode now (an asset without one is not measured yet), "off" while the keeper runs
   * without RISK_MODES_V2 (one strict rule set; an older keeper counts as off), "unavailable" when the
   * keeper's state could not be read.
   */
  riskModes: { state: "on"; summary: RiskModeSummary; now: Partial<Record<Sym, AssetMode>> } | { state: "off" } | { state: "unavailable" };
  spot: Partial<Record<Sym, number>>;
  errors: string[];
}

const SYMS: Sym[] = ["SOL", "BTC", "ETH"];

/** The "Risk modes" row from the keeper's state (null: not read). */
export function riskModesOf(state: KeeperState | null): SafetyReport["riskModes"] {
  if (!state) return { state: "unavailable" };
  if (!state.riskModes) return { state: "off" };
  const now: Partial<Record<Sym, AssetMode>> = {};
  for (const s of SYMS) {
    const m = state.risk?.[s]?.mode;
    if (m) now[s] = m;
  }
  return { state: "on", summary: state.riskModes, now };
}

const settled = <T>(p: Promise<T>): Promise<{ ok: true; v: T } | { ok: false; e: string }> =>
  p.then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e: e instanceof Error ? e.message : String(e) }),
  );

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** The keeper's stuck-mark field, per asset; null when the keeper did not report it (an older keeper, no regimes). */
function markStuckOf(by: HealthLike["markStuckByAsset"]): Partial<Record<Sym, MarkStuck | null>> | null {
  if (by == null || typeof by !== "object") return null;
  const out: Partial<Record<Sym, MarkStuck | null>> = {};
  for (const s of SYMBOLS) if (s in by) out[s] = by[s] && typeof by[s]!.since === "number" ? by[s] : null;
  return out;
}

export async function buildSafetyReport(src: SafetySources): Promise<SafetyReport> {
  const errors: string[] = [];
  const [stateR, healthR, spotR] = await Promise.all([settled(src.state()), settled(src.health()), settled(src.spot())]);
  const now = src.now();
  const state = stateR.ok ? stateR.v : null;
  const listOk = Boolean(state && Array.isArray(state.markets));
  if (!listOk) errors.push("The keeper's pool list could not be read.");
  const health = healthR.ok ? healthR.v : null;
  if (!health) errors.push("The keeper's health could not be read.");
  const spot = spotR.ok ? spotR.v : {};

  const open: PoolMeta[] = (listOk ? state!.markets : [])
    // Every venue's pools (security review M3): "ABG:" Phoenix, "ABG-HL:" Hyperliquid, "ABG-JP:" Jupiter.
    .filter((m) => !m.resolved && typeof m.name === "string" && Object.values(VENUE_PREFIX).some((p) => m.name.startsWith(`${p}:`)))
    .sort((a, b) => a.endTs - b.endTs)
    .map((m) => ({
      pda: m.pda,
      name: m.name,
      symbol: m.symbol,
      dir: m.dir,
      strike: m.strike,
      endTs: m.endTs,
      demo: m.demo,
      touched: Boolean(m.touch),
      pullReason: m.pull?.reason ?? null,
      pulledAt: m.pull?.landedAt ?? m.pull?.requestedAt ?? null,
    }));
  const metas = open.slice(0, SAFETY_MAX_POOLS);

  let reads: PoolRead[];
  const r = await settled(src.readPools(metas.map((m) => m.pda), state?.keeper ?? null));
  if (r.ok && r.v.length === metas.length) reads = r.v;
  else {
    const why = r.ok ? "the chain read returned the wrong number of pools" : "the chain read failed";
    errors.push(`Devnet: ${why}.`);
    reads = metas.map(() => ({ ok: false, error: why }));
  }
  // The keeper lists it as open but chain says it resolved: it is settled, not open.
  const pools: LedgerPool[] = metas
    .map((m, i) => ({ m, read: reads[i] }))
    .filter(({ read }) => !(read.ok && read.chain.resolved))
    .map(({ m, read }) => ledgerPool(m, read, now));
  for (const m of open.slice(SAFETY_MAX_POOLS)) pools.push(ledgerPool(m, { ok: false, error: "over the ledger's page size" }, now));

  const ruleConfirmed = src.ruleConfirmed ?? BACKING_RULE.confirmed;
  const ledger = ledgerBadge(pools, { listOk, ruleConfirmed });
  const mode = health?.mode === "safety-pause" ? "safety-pause" : health?.mode === "normal" ? "normal" : null;
  // Every pool backed while new cover is paused on purpose: both, in one badge (J5).
  const badge: Badge = ledger.badge === "FULLY BACKED" && mode === "safety-pause" ? "FULLY BACKED · SAFETY PAUSE" : ledger.badge;
  const reason = ledger.reason;
  const sol = num(health?.keeperSol) ?? num(state?.keeperSol);
  const usdc = num(health?.keeperUsdc);
  const cap = keeperCapital(pools, usdc);
  const burn = state?.solBurn ?? null;
  // Counted to the keeper's 1 SOL reserve, not to zero: under it no pool opens (FINAL_SWEEP B2).
  const days = runwayDays(sol, burn, KEEPER_FLOOR_SOL);
  const earlyPerDay = burn?.perDay == null ? num(burn?.earlyPerDay) : null;
  const earlyDays = runwayDays(sol, { perDay: earlyPerDay }, KEEPER_FLOOR_SOL);
  const tenths = (d: number | null) => (d != null && Number.isFinite(d) ? Math.round(d * 10) / 10 : null);

  return {
    ok: true,
    asOf: now,
    badge,
    reason,
    mode,
    pulledSummary: pulledSummary(pools),
    crisisLog: state && Array.isArray(state.crisisLog) ? state.crisisLog : null,
    rule: { confirmed: ruleConfirmed, checkedOn: BACKING_RULE.checkedOn, text: BACKING_RULE.text },
    pools,
    totals: ledgerTotals(pools),
    keeper: {
      address: state?.keeper ?? null,
      sol,
      usdc,
      capitalUsd: cap.capitalUsd,
      deployedUsd: cap.deployedUsd,
      deployedShare: cap.deployedShare,
      globalCapFrac: src.globalCapFrac,
      assetCapFrac: num(src.assetCapFrac),
      sideCapFrac: num(src.sideCapFrac),
      sides: cap.sides,
      burnPerDay: burn?.perDay ?? null,
      burnHours: burn ? burn.hours : null,
      runwayDays: tenths(days),
      burnEarlyPerDay: earlyPerDay,
      runwayEarlyDays: tenths(earlyDays),
      solOut: solOut(state?.solSpend),
      regime: health?.regime ?? null,
      haltReason: health?.haltReason ?? null,
      health: typeof health?.status === "string" ? health.status : null,
      killSwitch: typeof health?.killSwitch === "boolean" ? health.killSwitch : null,
      markStuck: markStuckOf(health?.markStuckByAsset),
      // A keeper from before the split reports one total and no demo/test figure: neither is shown as a split.
      buysAfterTouch:
        num(health?.swapsAfterTouchDemoOrTest) == null
          ? { live: null, demoOrTest: null }
          : { live: num(health?.swapsAfterTouch), demoOrTest: num(health?.swapsAfterTouchDemoOrTest) },
    },
    riskModes: riskModesOf(state),
    spot,
    errors,
  };
}
