/**
 * F5 Guardian, the decisions (pure: no browser, no RPC). The hook (use-guardian.ts) feeds it the
 * watched positions, the wallet and what Guardian already did, and does what it returns.
 *
 * Guardian has no price rule of its own. It buys through the same pool lookup and fresh quote as the
 * Activate button, so the keeper's rules apply unchanged (the margin check on a live position, no
 * pulled pool offered, no new pool in a crisis pause), and buy.ts runs pull-halt's two page checks
 * exactly as Activate does (a closed pool, the model price floor). What Guardian adds is when to buy,
 * and caps on how much.
 */
import { GUARDIAN } from "@/config/guardian";
import { readRiskSignals, type RiskSignals } from "@/lib/engine/cover-value";
import { liqDistance } from "@/lib/engine/strikes";
import { regimeRefusal, unmeasuredRefusal } from "@/lib/risk/regime";
import type { PerpPosition, PolicyReceipt, Regime } from "@/lib/types";

export interface SimPosition {
  id: string;
  entryPrice: number;
  /** ms */
  openedAt: number;
}

export interface GuardianAction {
  id: string;
  /** ms */
  ts: number;
  kind: "armed" | "skipped";
  /** The burner that paid (caps count per wallet). */
  wallet: string;
  positionKey: string;
  label: string;
  simulated: boolean;
  premiumUsd?: number;
  sig?: string;
  policyId?: string;
  /** End of the cover window (unix seconds). */
  endTs?: number;
  reason?: string;
}

export interface GuardianState {
  v: 1;
  /** On until this time (ms); null when off. */
  enabledUntil: number | null;
  /** Keys of the positions already open when Guardian was turned on: not "new". */
  baseline: string[];
  /** The first premium Guardian paid for each position (the 1.5× rule). */
  firstPremium: Record<string, number>;
  sims: SimPosition[];
  /** Newest first. */
  log: GuardianAction[];
}

export const emptyState = (): GuardianState => ({ v: 1, enabledUntil: null, baseline: [], firstPremium: {}, sims: [], log: [] });

export const isOn = (s: GuardianState, nowMs: number): boolean => s.enabledUntil != null && nowMs < s.enabledUntil;

/**
 * A real Phoenix position: `authority:symbol:side:entryRounded`. A simulated one is its own: `sim:<id>:symbol:side`,
 * from the id it was opened with, so two simulations opened at the same price (SOL's mark unmoved to the
 * cent) are two positions, never one.
 */
export function positionKey(p: Pick<PerpPosition, "source" | "id" | "authority" | "symbol" | "side" | "entryPrice">): string {
  if (p.source === "simulated") return `sim:${p.id}:${p.symbol}:${p.side}`;
  return `${p.authority}:${p.symbol}:${p.side}:${p.entryPrice.toFixed(2)}`;
}

/**
 * Does an open policy this browser holds already cover this position? A Phoenix position by its id; a
 * Guardian simulation by the id its receipt records. A simulated receipt without one (a manual demo
 * cover, or one bought before receipts carried it) covers no Guardian simulation: matching on the entry
 * price let one simulation's policy cover another opened at the same price.
 */
export function coveredByPolicy(
  p: Pick<PerpPosition, "source" | "id" | "symbol" | "side">,
  policies: readonly Pick<PolicyReceipt, "exitSig" | "endTs" | "symbol" | "side" | "positionSource" | "positionId">[],
  nowSecs: number,
): boolean {
  return policies.some(
    (r) =>
      !r.exitSig &&
      r.endTs > nowSecs &&
      r.symbol === p.symbol &&
      r.side === p.side &&
      r.positionId != null &&
      r.positionId === p.id &&
      // The receipt's source is the position's own (a Phoenix read never matches a Hyperliquid receipt, or back).
      r.positionSource === p.source,
  );
}

export interface Watched {
  position: PerpPosition;
  key: string;
  simulated: boolean;
  /** Fraction of mark to the liquidation line; null when there is none. */
  distance: number | null;
  /** Cover in force: Guardian's own, or any open policy this browser holds on the position. */
  covered: boolean;
  /** Not open when Guardian was turned on. */
  isNew: boolean;
  risky: boolean;
}

export function watch(positions: PerpPosition[], s: GuardianState, nowMs: number, coveredKeys: ReadonlySet<string> = new Set()): Watched[] {
  const coveredByGuardian = new Set(s.log.filter((a) => a.kind === "armed" && (a.endTs ?? 0) * 1000 > nowMs).map((a) => a.positionKey));
  return positions.map((position) => {
    const key = positionKey(position);
    const distance = liqDistance(position.side, position.markPrice, position.liqPrice);
    return {
      position,
      key,
      simulated: position.source === "simulated",
      distance,
      covered: coveredByGuardian.has(key) || coveredKeys.has(key),
      isNew: !s.baseline.includes(key),
      risky: distance != null && distance > 0 && distance < GUARDIAN.RISKY_LIQ_DISTANCE,
    };
  });
}

export interface Spend {
  hour: number;
  day: number;
  premiumDayUsd: number;
}

/** Covers bought and premium paid by this wallet in the last hour and the last 24 hours. */
export function spend(s: GuardianState, wallet: string, nowMs: number): Spend {
  const mine = s.log.filter((a) => a.kind === "armed" && a.wallet === wallet);
  const since = (ms: number) => mine.filter((a) => a.ts > nowMs - ms);
  const day = since(24 * 3_600_000);
  return { hour: since(3_600_000).length, day: day.length, premiumDayUsd: day.reduce((t, a) => t + (a.premiumUsd ?? 0), 0) };
}

/**
 * Why the keeper's risk signals stop a buy (null: they do not). Read keeper-wide for every position,
 * and per asset (pull-halt's crisis pause) for the position about to be covered.
 */
export function riskHold(risk: RiskSignals): string | null {
  if (risk.salesHalted) return `New cover is paused${risk.haltReason ? ` (${risk.haltReason.replace(/\.\s*$/, "")})` : ""}.`;
  // An unpublished regime (null) is not a reason to hold; only a published one other than NORMAL is.
  if (risk.regime && risk.regime !== "NORMAL") return `The market regime is ${risk.regime}: Guardian buys only in NORMAL.`;
  return null;
}

const REGIMES: readonly Regime[] = ["NORMAL", "ELEVATED", "CRISIS"];
const rec = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);

/**
 * The keeper's risk signals as Guardian reads them. A P0-3 keeper reports a regime per asset (`risk`);
 * its keeper-wide `regime` is the worst asset and its `haltReason` every asset's pause put together.
 * Guardian reads the position's own asset, as Activate does, so a BTC pause never holds a SOL cover.
 * Keeper-wide (no symbol) only the kill switch holds: it stops every sale. A keeper with no regime
 * per asset is read as before (readRiskSignals). `simulated`: the position is the sandbox's, which is not
 * held while the asset's volatility is still being measured after a keeper restart (live cover is).
 */
export function guardianRisk(keeper: unknown, symbol?: string, opts: { simulated?: boolean; nowSecs?: number } = {}): RiskSignals {
  const o = rec(keeper) ?? {};
  const perAsset = rec(o.risk);
  const hasRegimes = perAsset != null && Object.values(perAsset).some((v) => rec(v) != null && "regime" in rec(v)!);
  if (!perAsset || !hasRegimes) return readRiskSignals(keeper, symbol);
  if (rec(o.killSwitch)?.on === true) {
    const why = typeof o.haltReason === "string" && o.haltReason.trim() ? o.haltReason.trim() : "the kill switch is on";
    return { regime: null, salesHalted: true, haltReason: why };
  }
  if (!symbol) return { regime: null, salesHalted: o.salesHalted === true, haltReason: null };
  const a = rec(perAsset[symbol]) ?? {};
  const regime = REGIMES.includes(a.regime as Regime) ? (a.regime as Regime) : null;
  const reason = typeof a.regimeReason === "string" && a.regimeReason.trim() ? a.regimeReason.trim() : null;
  // The asset's CRISIS (its reason alone: riskHold says "New cover is paused"), else pull-halt's crisis pause on it.
  const crisis = regimeRefusal(symbol, { regime, reason }) ? (reason ?? `${symbol} is in a crisis pause`) : null;
  const measuringUntil = typeof a.measuringUntil === "number" ? a.measuringUntil : null;
  const measuring = opts.simulated
    ? null
    : unmeasuredRefusal(symbol, { regime, measuringUntil }, opts.nowSecs ?? Math.floor(Date.now() / 1000));
  const haltReason = crisis ?? measuring ?? readRiskSignals({ risk: { [symbol]: a } }, symbol).haltReason;
  return { regime, salesHalted: haltReason != null, haltReason };
}

/**
 * Why Guardian buys nothing right now, whatever the positions (null: it may buy). `maxPremiumUsdDay` is
 * the profile's cap (`guardianMaxPremiumUsdDay` in src/config/guardian.ts).
 */
export function holdReason(a: { wallet: string | null; balanceUsd: number | null; risk: RiskSignals; spent: Spend; maxPremiumUsdDay: number }): string | null {
  if (!a.wallet) return "The wallet is still loading.";
  if (a.balanceUsd != null && a.balanceUsd < GUARDIAN.MIN_BALANCE_USD) return `The wallet holds under $${GUARDIAN.MIN_BALANCE_USD} mUSDC.`;
  const risky = riskHold(a.risk);
  if (risky) return risky;
  if (a.spent.hour >= GUARDIAN.MAX_PER_HOUR) return `${GUARDIAN.MAX_PER_HOUR} covers in the last hour: the hourly cap.`;
  if (a.spent.day >= GUARDIAN.MAX_PER_DAY) return `${GUARDIAN.MAX_PER_DAY} covers in the last 24 hours: the daily cap.`;
  if (a.spent.premiumDayUsd >= a.maxPremiumUsdDay) return `$${a.maxPremiumUsdDay} of premium in the last 24 hours: the daily budget.`;
  return null;
}

const recentlySkipped = (s: GuardianState, key: string, nowMs: number) =>
  s.log.some((a) => a.kind === "skipped" && a.positionKey === key && a.ts > nowMs - GUARDIAN.SKIP_RETRY_MS);

/**
 * The positions Guardian would cover now, best first (closest to liquidation). `all` is the
 * "Cover all N positions" button: every uncovered position, at most COVER_ALL_MAX. Otherwise only a
 * new position or a risky one. A position just refused is left for SKIP_RETRY_MS either way.
 */
export function candidates(w: Watched[], s: GuardianState, nowMs: number, all = false): Watched[] {
  const list = w
    .filter((x) => !x.covered && x.position.liqPrice != null && (all || x.isNew || x.risky) && !recentlySkipped(s, x.key, nowMs))
    .sort((a, b) => (a.distance ?? 1) - (b.distance ?? 1));
  return all ? list.slice(0, GUARDIAN.COVER_ALL_MAX) : list;
}

/** After the fresh quote: may Guardian pay this premium for this position, under the profile's daily cap? */
export function premiumAllowed(premiumUsd: number, a: { key: string; s: GuardianState; spent: Spend; maxPremiumUsdDay: number }): string | null {
  if (!(premiumUsd > 0)) return "The quote had no premium.";
  if (a.spent.premiumDayUsd + premiumUsd > a.maxPremiumUsdDay + 1e-9) {
    const left = Math.max(0, a.maxPremiumUsdDay - a.spent.premiumDayUsd);
    return `$${premiumUsd.toFixed(2)} is over what is left of the $${a.maxPremiumUsdDay} daily budget ($${left.toFixed(2)}).`;
  }
  const first = a.s.firstPremium[a.key];
  if (first != null && premiumUsd > first * GUARDIAN.MAX_PREMIUM_MULTIPLE + 1e-9) {
    return `$${premiumUsd.toFixed(2)} is over ${GUARDIAN.MAX_PREMIUM_MULTIPLE}× this position's first premium ($${first.toFixed(2)}).`;
  }
  return null;
}

/** Record what happened (newest first, capped), and the first premium per position. */
export function withAction(s: GuardianState, a: GuardianAction): GuardianState {
  const firstPremium = a.kind === "armed" && a.premiumUsd != null && s.firstPremium[a.positionKey] == null ? { ...s.firstPremium, [a.positionKey]: a.premiumUsd } : s.firstPremium;
  return { ...s, firstPremium, log: [a, ...s.log].slice(0, GUARDIAN.LOG_MAX) };
}

/** Turning it on: the positions already open become the baseline (still armed if risky). */
export function turnedOn(s: GuardianState, openKeys: string[], nowMs: number): GuardianState {
  return { ...s, enabledUntil: nowMs + GUARDIAN.ENABLED_FOR_MS, baseline: [...new Set(openKeys)] };
}

export const turnedOff = (s: GuardianState): GuardianState => ({ ...s, enabledUntil: null, baseline: [] });

// ---- two tabs ---------------------------------------------------------------

export interface Lease {
  tab: string;
  /** ms */
  until: number;
}

/** Only the tab holding a live lease buys; a lapsed lease (its tab closed or hidden) is free to take. */
export const mayHold = (lease: Lease | null, tab: string, nowMs: number): boolean => !lease || lease.tab === tab || lease.until <= nowMs;

export const renewLease = (tab: string, nowMs: number): Lease => ({ tab, until: nowMs + GUARDIAN.LOCK_LEASE_MS });

// ---- state from storage -------------------------------------------------------

/** Whatever was in storage, made safe: anything malformed reads as Guardian off with nothing done. */
export function readState(raw: unknown): GuardianState {
  const o = raw && typeof raw === "object" ? (raw as Partial<GuardianState>) : null;
  if (!o || o.v !== 1) return emptyState();
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    v: 1,
    enabledUntil: num(o.enabledUntil),
    baseline: Array.isArray(o.baseline) ? o.baseline.filter((k): k is string => typeof k === "string") : [],
    firstPremium:
      o.firstPremium && typeof o.firstPremium === "object"
        ? Object.fromEntries(Object.entries(o.firstPremium).filter(([, v]) => num(v) != null))
        : {},
    sims: Array.isArray(o.sims)
      ? o.sims.filter((x): x is SimPosition => Boolean(x) && typeof x.id === "string" && num(x.entryPrice) != null && num(x.openedAt) != null).slice(0, GUARDIAN.MAX_SIMS)
      : [],
    log: Array.isArray(o.log)
      ? o.log
          .filter((a): a is GuardianAction => Boolean(a) && (a.kind === "armed" || a.kind === "skipped") && typeof a.positionKey === "string" && num(a.ts) != null && typeof a.wallet === "string")
          .slice(0, GUARDIAN.LOG_MAX)
      : [],
  };
}
