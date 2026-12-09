/**
 * The circuit breaker as the site shows it (FINAL_SWEEP §3 J2, PAUSE_REDUCTION_SPEC §4.5): one calm
 * banner while new cover on any asset is paused, and a chip per asset. Pure, from the keeper's
 * `/state`, so every branch is unit-tested.
 *
 * A pause is the safety system working, so nothing here is red. Nothing is hidden or made up either:
 *
 *   a failed read shows no banner (the header already says the keeper is unreachable) and
 *   "unavailable" chips; a regime the keeper did not measure says "not measured", and while it is
 *   measuring volatility again after a restart, "Measuring volatility" (no live cover yet; no banner)
 *   the trigger, the pull count and the pull time are the keeper's own (`/state` crisis, J2);
 *   a keeper older than that shows its regime reason instead, and claims no count or time
 *   "resumes ~7:52 AM CST" only when the keeper published that time; while a trigger is still
 *   live the chip says "cooling" (or, for a stale price, "until the price is fresh")
 */
import { fmtCstClock } from "../format";
import { SYMBOLS, type AssetCrisis, type CrisisTrigger, type KeeperState, type Regime, type Sym } from "../types";
import { CRISIS_CLEAR_SECS, RISK } from "./config";
import { SURGE_CHIP } from "./modes";
import { SETTLE_AS_USUAL } from "./regime";
import { MARK_STUCK_SHORT } from "./stuck-mark";

export const BREAKER_TITLE = "Circuit breaker on — Liqback's safety system is working";
export const BREAKER_SANDBOX = "Try the full flow in the sandbox";
export const BREAKER_LOG = "See what happened";
export const BREAKER_VIDEO = "Watch the 2-min demo";
/**
 * The video "Watch the 2-min demo" opens, once it is public. Null until then: the banner shows no video
 * link rather than a dead one.
 */
export const BREAKER_VIDEO_URL: string | null = null;
/** Where "See what happened" goes: the crisis log on /safety (J5). */
export const CRISIS_LOG_HREF = "/safety#crisis-log";
/** Where "Try the full flow in the sandbox" goes: the card on Get Covered, which opens on the simulated position. */
export const SANDBOX_HREF = "/#protect";

/**
 * A chip's tier. PAUSE_REDUCTION_SPEC §4.5: "surge" (cover on sale on surge terms) sits between
 * "elevated" and "paused", shown only while the keeper publishes the asset's mode as SURGE
 * (RISK_MODES_V2; with the flag off no mode is published and no chip reads surge).
 */
export type ChipTier = "open" | "elevated" | "surge" | "paused" | "unmeasured" | "unavailable";

export interface RegimeChipView {
  symbol: Sym;
  tier: ChipTier;
  /** The words after the symbol: "Open", "Paused · 1.7× · resumes ~7:52 AM CST if calm". */
  text: string;
  /** While volatility is being measured after a keeper restart: when live cover opens (unix seconds). */
  until?: number;
}

const clearMins = Math.round(CRISIS_CLEAR_SECS / 60);

/** The short trigger on a chip (J2): "1.7×", "price move", "stale price". */
export function triggerShort(t: CrisisTrigger): string {
  if (t.kind === "move") return "price move";
  if (t.kind === "volatility") return t.sigmaRatio != null && Number.isFinite(t.sigmaRatio) ? `${t.sigmaRatio.toFixed(1)}×` : "volatility";
  if (t.kind === "stuck-mark") return MARK_STUCK_SHORT;
  return "stale price";
}

/** When the pause ends, as the chip says it. */
function resumeWords(c: AssetCrisis): string {
  if (c.earliestResumeTs != null) return `resumes ~${fmtCstClock(c.earliestResumeTs)} if calm`;
  if (c.trigger.kind === "stuck-mark") return "until it moves with the other prices";
  return c.trigger.kind === "stale-feed" ? "until the price is fresh" : "cooling";
}

const regimeOf = (keeper: KeeperState | null, s: Sym): Regime | null | undefined => {
  const r = keeper?.risk?.[s];
  return r && "regime" in r ? (r.regime ?? null) : undefined;
};
/** While the asset's volatility is being measured again after a keeper restart: when it should be (unix seconds). */
export const measuringUntilOf = (keeper: KeeperState | null | undefined, s: Sym): number | null => {
  const r = keeper?.risk?.[s];
  return r && r.regime == null && typeof r.measuringUntil === "number" ? r.measuringUntil : null;
};
const crisisOf = (keeper: KeeperState | null, s: Sym): AssetCrisis | null => {
  const c = keeper?.crisis?.[s];
  return c && typeof c.since === "number" && c.trigger ? c : null;
};

/** One chip per asset, in SYMBOLS order. */
export function regimeChips(keeper: KeeperState | null | undefined, unreachable: boolean): RegimeChipView[] {
  const read = !unreachable && keeper != null ? keeper : null;
  return SYMBOLS.map((symbol): RegimeChipView => {
    const regime = read ? regimeOf(read, symbol) : undefined;
    if (regime === undefined) return { symbol, tier: "unavailable", text: "unavailable" };
    if (regime === null) {
      const until = measuringUntilOf(read, symbol);
      return until == null
        ? { symbol, tier: "unmeasured", text: "not measured" }
        : { symbol, tier: "unmeasured", text: `Measuring volatility · live cover ~${fmtCstClock(until)}`, until };
    }
    // RISK_MODES_V2 SURGE: cover still sells, on surge terms. A paused asset (CRISIS) stays paused.
    if (regime !== "CRISIS" && read?.risk?.[symbol]?.mode?.mode === "SURGE") return { symbol, tier: "surge", text: SURGE_CHIP };
    if (regime === "NORMAL") return { symbol, tier: "open", text: "Open" };
    if (regime === "ELEVATED") return { symbol, tier: "elevated", text: "Open · 24h cover paused" };
    const c = crisisOf(read, symbol);
    return { symbol, tier: "paused", text: c ? `Paused · ${triggerShort(c.trigger)} · ${resumeWords(c)}` : "Paused" };
  });
}

/**
 * Finding 15: the cover card's chips are for the card's asset only (a SOL card does not list BTC and ETH),
 * and a measuring asset says when its cover opens: "SOL · cover opens in ~4 min". With no position on
 * the card, every asset, as before.
 */
export function cardChips(chips: readonly RegimeChipView[], symbol: Sym | null, nowSecs: number): RegimeChipView[] {
  const mine = symbol == null ? [...chips] : chips.filter((c) => c.symbol === symbol);
  return mine.map((c) => {
    if (c.tier !== "unmeasured" || c.until == null) return c;
    const left = c.until - nowSecs;
    return { ...c, text: left > 60 ? `cover opens in ~${Math.ceil(left / 60)} min` : "cover opens in under a minute" };
  });
}

/**
 * DECLUTTER_SPEC §2.2 B1: on a page that shows one position, the banner is for that position's asset.
 * `asset` undefined: the page has no position on it (Earn, Safety, Stats), so the banner shows while any
 * asset is paused, as before. A symbol: only while that asset is paused. Null: the page shows positions but
 * none is on screen yet, so no banner. The other assets' pauses are not hidden: the cover card carries a chip
 * per asset (`compactChip`), and the status strip and the Risk rules panel say the same.
 */
export function breakerShownFor(view: BreakerView | null, asset: Sym | null | undefined): boolean {
  if (!view) return false;
  if (asset === undefined) return true;
  return asset !== null && view.assets.includes(asset);
}

/**
 * A chip in the cover card: the first words of the full chip ("Paused", "Measuring volatility"), with the
 * whole of it as the note a pointer or a long press shows. A chip that is one phrase stays whole, and so
 * does "Open · 24h cover paused": cut to "Open" it would say more than is true.
 */
export function compactChip(chip: RegimeChipView): { text: string; note: string } {
  return { text: chip.tier === "elevated" ? chip.text : chip.text.split(" · ")[0], note: `${chip.symbol}: ${chip.text}` };
}

/** "SOL", "SOL and BTC", "SOL, BTC and ETH". */
export function andList(xs: readonly string[]): string {
  if (xs.length <= 1) return xs.join("");
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

/** What set one asset's pause off, as the banner's first sentence says it. */
export function triggerSentence(symbol: Sym, c: AssetCrisis): string {
  const at = fmtCstClock(c.since);
  const t = c.trigger;
  if (t.kind === "move") return `${symbol} moved ${t.movePct.toFixed(1)}% in ${t.windowMins} min at ${at}`;
  if (t.kind === "volatility") {
    return t.sigmaRatio != null && Number.isFinite(t.sigmaRatio)
      ? `${symbol} volatility hit ${t.sigmaRatio.toFixed(1)}× normal at ${at}`
      : `${symbol} volatility passed ${RISK.CRISIS_X}× normal at ${at}`;
  }
  if (t.kind === "stuck-mark") {
    return t.rule === "flat"
      ? `Phoenix's ${symbol} price stopped updating while the other prices moved, at ${at}`
      : `Phoenix's ${symbol} price sat ${t.gapPct.toFixed(1)}% from the other prices, at ${at}`;
  }
  return `the ${symbol} price went more than ${RISK.STALE_CRISIS_SECS} s without an update at ${at}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pools = (n: number) => `${n} pool${n === 1 ? "" : "s"}`;

export interface BreakerView {
  /** The paused assets, in SYMBOLS order. */
  assets: Sym[];
  /** The banner's text, sentence by sentence. */
  body: string[];
  chips: RegimeChipView[];
  /** Show "Try the full flow in the sandbox": the keeper says its sandbox runs during a circuit breaker (J3). */
  sandbox: boolean;
}

/**
 * The banner, or null when no asset is paused (or the keeper could not be read). Paused = the keeper
 * reports the asset in the CRISIS regime.
 */
export function breakerView(keeper: KeeperState | null | undefined, unreachable: boolean): BreakerView | null {
  const read = !unreachable && keeper != null ? keeper : null;
  if (!read) return null;
  const assets = SYMBOLS.filter((s) => regimeOf(read, s) === "CRISIS");
  if (assets.length === 0) return null;

  const known = assets.map((s) => ({ s, c: crisisOf(read, s) })).filter((x): x is { s: Sym; c: AssetCrisis } => x.c != null);
  const body: string[] = [];
  if (known.length === assets.length) {
    // The keeper published each pause (J2): the trigger, the pulls and when it can end.
    const byStart = [...known].sort((a, b) => a.c.since - b.c.since);
    body.push(`${cap(byStart.map((x) => triggerSentence(x.s, x.c)).join("; "))}.`);
    const pulled = known.reduce((n, x) => n + Math.max(0, x.c.poolsPulled), 0);
    const latencies = known.map((x) => x.c.pullLatencySecs).filter((x): x is number => x != null && Number.isFinite(x));
    const where = andList(assets);
    if (pulled > 0 && latencies.length > 0) {
      body.push(
        `Within ${Math.round(Math.max(...latencies))} s the keeper withdrew its liquidity from ${pools(pulled)} and paused new cover on ${where}, so nobody can buy cover at a stale price.`,
      );
    } else if (pulled > 0) {
      body.push(`The keeper is withdrawing its liquidity from ${pools(pulled)} and has paused new cover on ${where}, so nobody can buy cover at a stale price.`);
    } else {
      body.push(`The keeper paused new cover on ${where}, so nobody can buy cover at a stale price. No pool there held its liquidity, so it had none to withdraw.`);
    }
  } else {
    // An older keeper: its regime reason, and no count or time it did not publish.
    for (const s of assets) {
      const reason = read.risk?.[s]?.regimeReason;
      body.push(`${s}: ${reason && reason.trim() ? reason.trim() : "market volatility."}`);
    }
    body.push(`The keeper paused new cover on ${andList(assets)}, so nobody can buy cover at a stale price.`);
  }
  body.push(SETTLE_AS_USUAL);

  const open = SYMBOLS.filter((s) => {
    const r = regimeOf(read, s);
    return r === "NORMAL" || r === "ELEVATED";
  });
  if (open.length > 0) body.push(`New cover on ${andList(open)} is on sale as usual.`);

  const stale = known.length > 0 && known.every((x) => x.c.trigger.kind === "stale-feed" || x.c.trigger.kind === "stuck-mark");
  if (stale) body.push("New cover resumes as soon as the price is fresh again.");
  else {
    const resumes = known.map((x) => ({ s: x.s, ts: x.c.earliestResumeTs })).filter((x): x is { s: Sym; ts: number } => x.ts != null);
    const first = resumes.sort((a, b) => a.ts - b.ts)[0];
    const earliest = !first ? "" : assets.length === 1 ? `; earliest ~${fmtCstClock(first.ts)} if it stays calm` : `; earliest ~${fmtCstClock(first.ts)} on ${first.s} if it stays calm`;
    body.push(`New cover resumes after ${clearMins} calm minutes${earliest}.`);
  }

  return { assets, body, chips: regimeChips(read, false), sandbox: read.demoSimEnabled === true && read.demoInCrisis === true };
}
