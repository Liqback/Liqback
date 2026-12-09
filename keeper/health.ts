/**
 * The keeper's health in one answer: GET /health on the worker and GET /api/health on the site
 * (DEV_POLISH_ROUND P0-2, REAL_MONEY_TEST_PLAN §6 and Block F).
 *
 *   red    a "page" alert: the last keeper pass is older than RED_TICK_SECS, the keeper is under
 *          its SOL floor, no standing pool is open for any reason but a hold by design (or still
 *          none once that hold is over), a resolution is overdue, a touched pool still
 *          holds keeper liquidity, an outside wallet's buy landed on a live pool after its touch
 *          (a sandbox pool's or our own test wallets' late buys are counted apart, as information),
 *          the resolution verifier disagrees,
 *          pm-AMM was upgraded, the kill switch is on, or the keeper's SOL lasts under
 *          RUNWAY_PAGE_DAYS to its reserve at the firm burn rate (./runway)
 *   amber  a "warn" alert only (an asset in the CRISIS regime is one; so is a runway under
 *          RUNWAY_WARN_DAYS; so is Phoenix's mark stuck on an asset, "mark-stuck")
 *   green  no alert
 *
 * `mode` (FINAL_SWEEP J1): "safety-pause" when the status is amber only because the safety system
 * paused cover on purpose: assets in the CRISIS regime, and standing slots held closed by the crisis
 * rule (keeper/standing.ts). HTTP 200, a calm halt reason; never red. Otherwise "normal".
 *
 * Also the P0-3 risk fields: the volatility `regime` (worst asset, and per asset), `utilization`
 * (seed deployed against the global seed cap) and `haltReason` (why the status is red, else why
 * new cover is paused).
 *
 * Signals the keeper cannot measure yet are null ("not measured"), never a reassuring zero.
 * Public: the keeper's address and balances, never a key or an RPC URL.
 */
import pkg from "../package.json";
import { measuringWords, regimeRefusal, unmeasuredRefusal, worstRegime, type RegimeView } from "../src/lib/risk/regime";
import type { AssetMode, KeeperMarket, MarkStuck, ModeTrigger, PolicyEvent, Regime, RiskMode, Utilization } from "../src/lib/types";
import { markStuckWords } from "../src/lib/risk/stuck-mark";
import { fmtCstClock } from "../src/lib/format";
import type { RpcSponsor } from "../src/lib/rpc-sponsor";
import { KEEPER_MIN_SOL } from "./limits";
import { keeperRunway, runwayAlert, type KeeperRunway } from "./runway";
import type { SolBurn } from "../src/lib/safety/runway";
import type { ProgramCheck } from "./program-watch";
import { HOLD_REASONS, STANDING_REOPEN_GRACE_SECS, STANDING_SLOTS, standingCrisisHoldSecs, type HoldReason, type StandingStatus } from "./standing";
import type { TapeHealth } from "../src/lib/tape/tape";
import { claimsLeft, TEST_FUNDS_SOL, TEST_FUNDS_USDC, TEST_FUNDS_WARN_CLAIMS } from "../src/lib/test-funds";

/** P0-2: red once the last pass is older than this. */
export const RED_TICK_SECS = 30;
/** §6: a pass older than this pages. */
export const PAGE_TICK_SECS = 120;
/** Under this the site's top bar already reads KEEPER LOW ON SOL (2 × the 1 SOL reserve). */
export const LOW_SOL = 2 * KEEPER_MIN_SOL;
/** §6: a pool still unresolved this long after its end is overdue. */
export const OVERDUE_SECS = 10 * 60;
/** §6: keeper liquidity still in a touched pool this long after the touch pages. */
export const PULL_DEADLINE_SECS = 10;
/** §6: feeds further apart than this warn. */
export const FEED_DIVERGENCE_WARN = 0.005;
/** §6: deployed above this share of a cap warns. */
export const CAP_WARN_FRAC = 0.9;

export type HealthColor = "green" | "amber" | "red";

export interface HealthAlert {
  signal: string;
  level: "warn" | "page";
  detail: string;
  /**
   * The safety system working as designed, not a fault (FINAL_SWEEP J1): an asset in the CRISIS
   * regime, or standing slots held closed by the crisis rule. Absent on every other alert.
   */
  byDesign?: true;
}

/**
 * `safety-pause`: the status is amber only because the safety system paused cover on purpose (every
 * alert is `byDesign`). Red always reads `normal`: a real fault is never called a pause.
 */
export type HealthMode = "normal" | "safety-pause";

export interface KeeperHealth {
  status: HealthColor;
  /** FINAL_SWEEP J1. Absent from keepers older than Dec 6. */
  mode: HealthMode;
  keeperPubkey: string | null;
  /**
   * The sponsor whose RPC the keeper reads through now ("Helius", "OrbitFlare"); null on any other RPC
   * (the public devnet one). A name only: the RPC URL carries the API key and is never reported.
   * Absent from keepers older than Dec 7.
   */
  chainProvider?: RpcSponsor | null;
  /**
   * Whether the keeper trusts the client IP the site forwards (KEEPER_PROXY_SECRET is set on the keeper), as a
   * yes or no only (SECURITY_REVIEW L4). When it is false, every visitor who comes through the site shares the
   * site's own egress address in the per-network limits. Absent from keepers older than Dec 8.
   */
  forwardedIpTrusted?: boolean;
  lastTickAgeSecs: number | null;
  lastTickAgeMs: number | null;
  /** Single-writer lease holder (REAL_MONEY_TEST_PLAN I8, keeper/lease.ts); null when no keeper holds it. */
  leaseHolder: string | null;
  keeperSol: number | null;
  keeperUsdc: number | null;
  /** Days of SOL to the KEEPER_MIN_SOL reserve at the measured burn (./runway); null when not measured. */
  runway: KeeperRunway | null;
  openPools: number;
  /** Every standing slot the budget keeps has an open pool (null when the standing job is off here). */
  standingPoolsOk: boolean | null;
  /**
   * `held`: empty slots held closed by a rule (FINAL_SWEEP B1), with `heldUntil` (unix seconds) when
   * the last hold ends if the market stays calm, null while it has no end yet.
   */
  standing: { enabled: boolean; wanted: number; filled: number; dropped: number; slots: number; held: number; heldUntil: number | null };
  /** Seed deployed as a % of each cap; null where the cap is not measured yet. */
  deployedPctByCap: { global: number | null; perAsset: Record<string, number> | null; perSide: Record<string, number> | null };
  /** Pools past their end by more than OVERDUE_SECS and still unresolved. */
  overdueResolves: number;
  /** Touched, unresolved pools whose keeper liquidity was not pulled within PULL_DEADLINE_SECS. */
  unpulledTouchedPools: number;
  /**
   * Buys by an outside wallet that landed on a live pool after its touch, over the last day of
   * touches (invariant I4). Any one pages.
   */
  swapsAfterTouch: number;
  /**
   * The rest of the buys that landed after a touch: on a sandbox (`:D`) pool, or by one of our own
   * test wallets (the keeper's derived family, TRACTION_EXCLUDE_WALLETS). Shown as information, never
   * an alert: the demo wick and the sniper drill make these on purpose.
   */
  swapsAfterTouchDemoOrTest: number;
  /** pm-AMM matches the pinned build (I11); null when it could not be read. */
  programHashOk: boolean | null;
  killSwitch: boolean;
  /** The independent resolution verifier; null until it has run. */
  verifier: { lastRunTs: number; checked: number; mismatches: number; unknown: number } | null;
  /** Volatility regime (DEV_POLISH_ROUND P0-3): the worst asset's; null when no asset is measured. */
  regime: Regime | null;
  /** Each asset's regime; null when the keeper did not report regimes. */
  regimeByAsset: Record<string, Regime | null> | null;
  /**
   * Each asset's Phoenix mark: a stuck spell while it is stuck (src/lib/risk/stuck-mark.ts; the "mark-stuck"
   * state, a warn alert), null while it is trusted. Null when the keeper did not report regimes. Absent from
   * keepers older than this field.
   */
  markStuckByAsset?: Record<string, MarkStuck | null> | null;
  /**
   * RISK_MODES_V2 (PAUSE_REDUCTION_SPEC §4.2): each asset's mode, what set it off and when it ends if calm
   * (null: no mode yet, e.g. no price since the keeper started). Absent with the flag off.
   */
  modeByAsset?: Record<string, { mode: RiskMode; trigger: ModeTrigger | null; calmAt: number | null } | null>;
  /** Seed deployed against the global seed cap; null when the keeper's balance is not known. */
  utilization: Utilization | null;
  /** Why the status is red; when it is not red, why new cover is paused (an asset in CRISIS). */
  haltReason?: string;
  /** Wick Tape (F3): the keeper's 24h Phoenix liquidation snapshot, fresh / stale / unavailable. Informational: no alert. */
  tape?: TapeHealth;
  /**
   * Airbag's test-funds wallet (keeper/test-funds-wallet.ts): its address, what it holds and how many more
   * claims it can serve. `usdc`, `sol` and `claimsLeft` are null when its balance could not be read, never 0.
   * Absent from keepers older than Dec 6 and where test funds are off.
   */
  testFunds?: TestFundsHealth;
  alerts: HealthAlert[];
  version: string;
  now: number;
}

/** `KeeperHealth.testFunds`. */
export interface TestFundsHealth {
  address: string;
  usdc: number | null;
  sol: number | null;
  claimsLeft: number | null;
  /** Claims in the last 24 hours, across all wallets. */
  claimsToday: number;
  perClaim: { usdc: number; sol: number };
}

export interface HealthInput {
  configured: boolean;
  keeperPubkey: string | null;
  /** Unix seconds of the last completed pass, and its end in ms when this process ran it. */
  lastTickTs: number | null;
  lastTickMs?: number | null;
  now: number;
  nowMs?: number;
  sol: number | null;
  usdc: number | null;
  /** The keeper's measured SOL burn (src/lib/safety/runway.ts solBurn); absent: the runway is not measured. */
  solBurn?: SolBurn | null;
  /** The configured seed per pool (the USDC float warns under two of them). */
  seedUsdc?: number;
  openPools: number;
  standingEnabled: boolean;
  standing: StandingStatus | null;
  leaseHolder?: string | null;
  deployed?: { seededOpenUsdc: number; capUsdc: number } | null;
  overdueResolves?: number;
  unpulledTouchedPools?: number;
  /** Outside wallets' buys on live pools after a touch (`classifySwapsAfterTouch` `live`): any one pages. */
  swapsAfterTouch?: number;
  /** Sandbox pools' and our own test wallets' buys after a touch (`demoOrTest`): shown, never an alert. */
  swapsAfterTouchDemoOrTest?: number;
  program?: ProgramCheck | null;
  killSwitch?: boolean;
  verifier?: KeeperHealth["verifier"];
  /** |mark − oracle| / mark per asset, from the latest ticks. */
  feedDivergence?: Partial<Record<string, number>>;
  /** Each asset's volatility regime (src/lib/risk/regime.ts); absent where the keeper does not report them. */
  regimes?: Partial<Record<string, RegimeView>>;
  /** RISK_MODES_V2: each asset's mode (keeper/modes.ts); absent with the flag off. */
  modes?: Partial<Record<string, AssetMode | null>>;
  /** The test-funds wallet and its balances (null where the read failed); absent where test funds are off. */
  testFunds?: { address: string; usdc: number | null; sol: number | null; claimsToday: number } | null;
  /**
   * The RPC is refusing the keeper's transaction-status reads (./confirm `statusReadHold`): how many it
   * refused, since when (ms). A late pass then says so, instead of leaving the stale price to blame Phoenix.
   */
  statusReadHold?: { sinceMs: number; refused: number } | null;
  /** The sponsor whose RPC the keeper reads through now (../src/lib/rpc-sponsor): a name, never the URL. */
  chainProvider?: RpcSponsor | null;
  /** KEEPER_PROXY_SECRET is set on the keeper: a yes or no, never the value. */
  forwardedIpTrusted?: boolean;
}

/** "0.1.0+abc1234": the package version and the commit the build came from, when it is known. */
export function buildVersion(env: Record<string, string | undefined> = process.env): string {
  const sha = (env.GIT_SHA || env.VERCEL_GIT_COMMIT_SHA || env.BUILD_SHA || "").trim().slice(0, 7);
  return sha ? `${pkg.version}+${sha}` : pkg.version;
}

const pct = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const cents = (x: number) => Math.round(x * 100) / 100;

/** Seed deployed against the global cap, or null when either is not known (never a made-up zero). */
export function utilizationOf(deployed: { seededOpenUsdc: number; capUsdc: number } | null | undefined): Utilization | null {
  if (!deployed || !Number.isFinite(deployed.seededOpenUsdc) || !Number.isFinite(deployed.capUsdc)) return null;
  const p = pct(deployed.seededOpenUsdc, deployed.capUsdc);
  return p == null ? null : { deployedUsdc: cents(deployed.seededOpenUsdc), capUsdc: cents(deployed.capUsdc), pct: p };
}

/**
 * Why new cover is paused right now, one sentence per cause, or null while it sells: an asset in the
 * CRISIS regime (no sale, no new pool on it), an asset whose volatility is still being measured after a
 * restart (no live sale; `now` in unix seconds), and a keeper under its SOL reserve (no new pool).
 */
export function pauseReason(a: {
  regimes?: Partial<Record<string, Pick<RegimeView, "regime" | "reason" | "measuringUntil">>>;
  keeperSol?: number | null;
  now?: number;
}): string | null {
  const out: string[] = [];
  for (const [sym, v] of Object.entries(a.regimes ?? {})) {
    const r = regimeRefusal(sym, v) ?? unmeasuredRefusal(sym, v, a.now ?? Math.floor(Date.now() / 1000));
    if (r) out.push(r);
  }
  if (a.keeperSol != null && a.keeperSol < KEEPER_MIN_SOL) {
    out.push(`The keeper is under its ${KEEPER_MIN_SOL} SOL reserve, so no new pool opens until it is topped up.`);
  }
  return out.length ? out.join(" ") : null;
}

/** "SOL, BTC and ETH" */
const listWords = (xs: readonly string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

const RULE_WORDS: Record<HoldReason, string> = {
  crisis: "the crisis rule",
  measuring: "the restart rule (no live pool until volatility is measured again)",
  elevated: "the no-24h-cover-while-volatile rule",
  room: "the pool cap (open pools, pulled ones included, keep their place until they end)",
};

/** The rules holding standing slots closed, in words. */
function holdRuleWords(by: readonly string[] | undefined): string {
  const rules = HOLD_REASONS.filter((r) => by?.includes(r));
  return rules.length === 0 ? RULE_WORDS.crisis : listWords(rules.map((r) => RULE_WORDS[r]));
}

type HeldShape = Pick<StandingStatus, "heldAssets" | "heldBy" | "heldUntil" | "heldEmpty" | "heldOn" | "heldUntilBy">;

/** The held slots grouped by the rule holding them, each with its assets and when its hold ends. */
function holdGroups(s: HeldShape): { reason: HoldReason; assets: string[]; until: number | null }[] {
  const assets = s.heldAssets ?? [];
  const on = s.heldOn;
  if (!on) return [];
  return HOLD_REASONS.map((reason) => ({
    reason,
    assets: assets.filter((a) => on[a] === reason),
    until: s.heldUntilBy?.[reason] ?? null,
  })).filter((g) => g.assets.length > 0);
}

const untilWords = (until: number | null, reason: HoldReason | null): string =>
  until != null
    ? ` until ~${fmtCstClock(until)}`
    : reason === "room"
      ? " until enough open pools have ended"
      : reason === "measuring"
        ? " until volatility is measured again"
        : " until the market calms";

/**
 * The calm warn for standing slots held closed on purpose (FINAL_SWEEP B1): "Standing pools are closed
 * on SOL, BTC and ETH by the crisis rule until ~7:52 AM CST (by design)." Several rules read one after
 * another: "… closed on BTC and ETH by the crisis rule until the market calms and on SOL by the
 * pool cap (…) until ~10:02 PM CST (by design)."
 */
export function standingHeldWords(s: HeldShape): string {
  const groups = holdGroups(s);
  if (groups.length > 0) {
    const parts = groups.map((g) => ` on ${listWords(g.assets)} by ${RULE_WORDS[g.reason]}${untilWords(g.until, g.reason)}`);
    return `Standing pools are closed${parts.join(" and")} (by design).`;
  }
  const assets = s.heldAssets && s.heldAssets.length > 0 ? ` on ${listWords(s.heldAssets)}` : "";
  const only = s.heldBy?.length === 1 ? s.heldBy[0] : null;
  return `Standing pools are closed${assets} by ${holdRuleWords(s.heldBy)}${untilWords(s.heldUntil ?? null, only)} (by design).`;
}

/**
 * FINAL_SWEEP J1's halt reason while the safety system has paused cover on purpose: the assets in the
 * CRISIS regime, the assets whose volatility is still being measured after a keeper restart (`measuring`,
 * with when it should be), and when the standing pools reopen. Null when nothing is paused by design.
 */
export function safetyPauseWords(a: {
  crisisAssets: readonly string[];
  measuring?: readonly { symbol: string; until: number | null }[];
  standing: StandingStatus | null;
}): string | null {
  const held = (a.standing?.heldEmpty ?? 0) > 0 ? a.standing : null;
  const measuring = a.measuring ?? [];
  if (a.crisisAssets.length === 0 && measuring.length === 0 && !held) return null;
  const out: string[] = [];
  if (a.crisisAssets.length > 0) {
    out.push(
      `Safety pause: new cover is paused on ${listWords(a.crisisAssets)} because the market moved too fast. Open covers keep tracking and settle as usual.`,
    );
  }
  if (measuring.length > 0) {
    const ends = measuring.map((m) => m.until);
    const until = ends.every((t): t is number => t != null) ? Math.max(...ends) : null;
    out.push(
      `${a.crisisAssets.length > 0 ? "Measuring" : "Safety pause: measuring"} volatility after a keeper restart: no live ${listWords(measuring.map((m) => m.symbol))} cover until it is measured${until != null ? ` (~${fmtCstClock(until)})` : ""}. The sandbox runs as usual.`,
    );
  }
  if (a.crisisAssets.length === 0 && measuring.length === 0) {
    out.push("Safety pause: new cover is on sale; some standing pools stay closed for now.");
  }
  if (held) {
    // The hold in force: 2 hours, or 45 minutes after a HARD pull with RISK_MODES_V2 (./standing).
    const holdSecs = standingCrisisHoldSecs();
    const hold = holdSecs % 3600 === 0 ? `${holdSecs / 3600}-hour` : `${Math.round(holdSecs / 60)}-minute`;
    const on = (assets: readonly string[]) => (assets.length > 0 ? ` on ${listWords(assets)}` : "");
    let groups = holdGroups(held);
    if (groups.length === 0) {
      // A status from before `heldOn`: one rule for every held asset.
      const reason: HoldReason = held.heldBy && held.heldBy.length > 0 && !held.heldBy.includes("crisis") ? held.heldBy[0] : "crisis";
      groups = [{ reason, assets: held.heldAssets ?? [], until: held.heldUntil ?? null }];
    }
    for (const g of groups) {
      if (g.reason === "elevated") out.push(`Standing 24-hour pools${on(g.assets)} stay closed while volatility is elevated.`);
      else if (g.reason === "measuring") {
        out.push(`Standing pools${on(g.assets)} reopen once volatility is measured again${g.until != null ? ` (~${fmtCstClock(g.until)})` : ""}.`);
      }
      else if (g.reason === "room") {
        out.push(
          g.until != null
            ? `Standing pools${on(g.assets)} reopen at ~${fmtCstClock(g.until)}, when enough open pools have ended (pulled pools keep their place under the pool cap until they end).`
            : `Standing pools${on(g.assets)} reopen as open pools end (pulled pools keep their place under the pool cap until they end).`,
        );
      } else {
        out.push(
          g.until != null
            ? `Standing pools${on(g.assets)} reopen at ~${fmtCstClock(g.until)} if the market stays calm (a ${hold} cool-down follows each crisis pull).`
            : `Standing pools${on(g.assets)} reopen once the market has calmed and their ${hold} cool-down has passed.`,
        );
      }
    }
  }
  return out.join(" ");
}

export function healthOf(i: HealthInput, version = buildVersion()): KeeperHealth {
  const nowMs = i.nowMs ?? i.now * 1000;
  const ageMs = i.lastTickMs != null ? Math.max(0, nowMs - i.lastTickMs) : i.lastTickTs == null ? null : Math.max(0, nowMs - i.lastTickTs * 1000);
  const age = ageMs == null ? null : Math.floor(ageMs / 1000);
  const s = i.standing;
  const standingPoolsOk = i.standingEnabled && s ? s.wanted > 0 && s.filled === s.wanted : null;
  const alerts: HealthAlert[] = [];
  const page = (signal: string, detail: string) => alerts.push({ signal, level: "page", detail });
  const warn = (signal: string, detail: string) => alerts.push({ signal, level: "warn", detail });
  const byDesign = (signal: string, detail: string) => alerts.push({ signal, level: "warn", detail, byDesign: true });
  // P0-2 makes a pass older than RED_TICK_SECS red even though §6 only warns until PAGE_TICK_SECS.
  let redTick = false;

  if (!i.configured) page("keeper", "The keeper wallet is not configured.");
  // A pass held up by the RPC's rate limit says so (Dec 7: the price went stale only because the pass was stuck).
  const hold = i.statusReadHold;
  const held = hold
    ? ` The Solana RPC refused ${hold.refused} of the keeper's transaction-status reads in the last ${Math.max(1, Math.round((nowMs - hold.sinceMs) / 1000))} s (its rate limit): the pass is waiting on the RPC, not on Phoenix.`
    : "";
  if (age == null) page("heartbeat", "The keeper has not completed a pass yet.");
  else if (age > PAGE_TICK_SECS) page("heartbeat", `The last keeper pass was ${age} s ago.${held}`);
  else if (age > RED_TICK_SECS) {
    warn("heartbeat", `The last keeper pass was ${age} s ago.${held}`);
    redTick = true;
  }

  if (i.sol != null && i.sol < KEEPER_MIN_SOL) page("keeper-sol", `Keeper SOL ${i.sol.toFixed(3)} is under its ${KEEPER_MIN_SOL} SOL reserve.`);
  else if (i.sol != null && i.sol < LOW_SOL) warn("keeper-sol", `Keeper SOL ${i.sol.toFixed(3)} is under ${LOW_SOL} SOL.`);
  const runway = keeperRunway(i.sol, i.solBurn);
  const short = runwayAlert(i.sol, runway);
  if (short) (short.level === "page" ? page : warn)("runway", short.detail);
  if (i.usdc != null && i.seedUsdc && i.usdc < 2 * i.seedUsdc) {
    warn("keeper-usdc", `Keeper mUSDC ${Math.floor(i.usdc)} is under two pools' seed (${2 * i.seedUsdc}).`);
  }

  if (i.standingEnabled && s) {
    // FINAL_SWEEP B1: empty slots held closed by the crisis rule (or ELEVATED for 24h pools) are the
    // safety system at work, not a fault. They page only once their hold should be over and the set
    // is still empty, or when slots are empty for any other reason.
    const empty = s.wanted - s.filled;
    const held = Math.min(empty, s.heldEmpty ?? 0);
    const overdue = held > 0 && s.heldUntil != null && i.now > s.heldUntil + STANDING_REOPEN_GRACE_SECS;
    if (s.wanted === 0) page("standing", "The keeper's SOL no longer covers any standing pool.");
    else if (s.filled === 0 && (held < empty || overdue)) {
      const reopenBy = s.heldEndedAt != null ? s.heldEndedAt + STANDING_REOPEN_GRACE_SECS : null;
      if (overdue) page("standing", `Standing pools were due to reopen at ~${fmtCstClock(s.heldUntil!)} and none is open.`);
      else if (reopenBy != null && i.now <= reopenBy) warn("standing", "Standing pools are reopening after the crisis hold.");
      else page("standing", "No standing pool is open.");
    } else {
      const reopening = empty - (overdue ? 0 : held);
      if (held > 0 && !overdue) byDesign("standing", standingHeldWords(s));
      if (reopening > 0) warn("standing", `${reopening} of ${s.wanted} standing pools are being reopened.`);
      if (s.dropped > 0) warn("standing", `${s.dropped} of ${STANDING_SLOTS.length} standing pools are paused to save SOL.`);
    }
  } else if (i.openPools === 0) {
    page("standing", "No pool is open.");
  }

  if ((i.overdueResolves ?? 0) > 0) page("resolve-overdue", `${i.overdueResolves} pool(s) ended over ${OVERDUE_SECS / 60} min ago and are not resolved.`);
  if ((i.unpulledTouchedPools ?? 0) > 0) {
    page("touch-pull", `${i.unpulledTouchedPools} touched pool(s) still hold keeper liquidity ${PULL_DEADLINE_SECS} s after the touch.`);
  }
  const lateLive = i.swapsAfterTouch ?? 0;
  if (lateLive > 0) page("swap-after-touch", `${lateLive} buy(s) by an outside wallet landed on a live pool after its touch.`);
  if (i.verifier && i.verifier.mismatches > 0) page("verifier", `${i.verifier.mismatches} resolution(s) disagree with the candles and receipts.`);
  if (i.program?.ok === false) page("program-upgrade", i.program.detail ?? "pm-AMM differs from the pinned build.");
  else if (i.program?.ok == null && i.program?.checkedAt) warn("program-upgrade", i.program.detail ?? "pm-AMM could not be checked.");
  if (i.killSwitch) page("kill-switch", "The kill switch is on: no new pools and no sales. Resolution and claims still run.");

  const global = i.deployed ? pct(i.deployed.seededOpenUsdc, i.deployed.capUsdc) : null;
  if (global != null && global > CAP_WARN_FRAC * 100) warn("caps", `Seed deployed is ${global}% of the global cap.`);
  for (const [sym, d] of Object.entries(i.feedDivergence ?? {})) {
    if (d != null && d > FEED_DIVERGENCE_WARN) warn("feeds", `${sym} mark and oracle are ${(d * 100).toFixed(2)}% apart.`);
  }
  const crisisAssets: string[] = [];
  const measuring: { symbol: string; until: number | null }[] = [];
  for (const [sym, v] of Object.entries(i.regimes ?? {})) {
    if (v?.regime == null && v?.measuringUntil != null) {
      // After a restart: not measured yet, so no live cover (by design). Never "NORMAL", never a crisis.
      measuring.push({ symbol: sym, until: v.measuringUntil });
      byDesign("regime", unmeasuredRefusal(sym, v, i.now) ?? measuringWords(sym));
      continue;
    }
    if (v?.regime !== "CRISIS") continue;
    // A stuck Phoenix mark is Phoenix's fault, not the market's: its own alert, which an operator should see.
    if (v.markStuck) warn("mark-stuck", markStuckWords(sym, v.markStuck));
    crisisAssets.push(sym);
    byDesign("regime", `${sym} is in the CRISIS regime: ${v.reason ?? "market volatility"} New ${sym} cover is paused.`);
  }

  // The test-funds wallet: amber when it can serve fewer than TEST_FUNDS_WARN_CLAIMS more claims. An unread
  // balance is "unavailable", never 0 claims, and raises nothing.
  const tf = i.testFunds ?? null;
  const tfLeft = tf ? claimsLeft(tf.usdc, tf.sol) : null;
  if (tfLeft != null && tfLeft < TEST_FUNDS_WARN_CLAIMS) {
    warn("test-funds", `Airbag's test-funds wallet can serve ${tfLeft} more claim${tfLeft === 1 ? "" : "s"} (under ${TEST_FUNDS_WARN_CLAIMS}): refill it.`);
  }

  const pages = alerts.filter((a) => a.level === "page");
  const status: HealthColor = pages.length > 0 || redTick ? "red" : alerts.length > 0 ? "amber" : "green";
  // A low test-funds wallet is upkeep, not a cover fault: it neither makes nor unmakes a safety pause.
  const coverAlerts = alerts.filter((a) => a.signal !== "test-funds");
  const mode: HealthMode = status === "amber" && coverAlerts.length > 0 && coverAlerts.every((a) => a.byDesign) ? "safety-pause" : "normal";
  const red = redTick ? [...pages, ...alerts.filter((a) => a.signal === "heartbeat")] : pages;
  const paused = mode === "safety-pause" ? safetyPauseWords({ crisisAssets, measuring, standing: s }) : pauseReason({ regimes: i.regimes, now: i.now });
  const regimeByAsset = i.regimes ? Object.fromEntries(Object.entries(i.regimes).map(([s, v]) => [s, v?.regime ?? null])) : null;
  const markStuckByAsset = i.regimes ? Object.fromEntries(Object.entries(i.regimes).map(([s, v]) => [s, v?.markStuck ?? null])) : null;
  return {
    status,
    mode,
    keeperPubkey: i.keeperPubkey,
    chainProvider: i.chainProvider ?? null,
    forwardedIpTrusted: i.forwardedIpTrusted === true,
    lastTickAgeSecs: age,
    lastTickAgeMs: ageMs,
    leaseHolder: i.leaseHolder ?? null,
    keeperSol: i.sol,
    keeperUsdc: i.usdc,
    runway,
    openPools: i.openPools,
    standingPoolsOk,
    standing: {
      enabled: i.standingEnabled,
      wanted: s?.wanted ?? 0,
      filled: s?.filled ?? 0,
      dropped: s?.dropped ?? 0,
      slots: STANDING_SLOTS.length,
      held: s?.heldEmpty ?? 0,
      heldUntil: (s?.heldEmpty ?? 0) > 0 ? (s?.heldUntil ?? null) : null,
    },
    deployedPctByCap: { global, perAsset: null, perSide: null },
    overdueResolves: i.overdueResolves ?? 0,
    unpulledTouchedPools: i.unpulledTouchedPools ?? 0,
    swapsAfterTouch: lateLive,
    swapsAfterTouchDemoOrTest: i.swapsAfterTouchDemoOrTest ?? 0,
    programHashOk: i.program?.ok ?? null,
    killSwitch: Boolean(i.killSwitch),
    verifier: i.verifier ?? null,
    regime: regimeByAsset ? worstRegime(Object.values(regimeByAsset)) : null,
    regimeByAsset,
    markStuckByAsset,
    ...(i.modes
      ? { modeByAsset: Object.fromEntries(Object.entries(i.modes).map(([s, m]) => [s, m ? { mode: m.mode, trigger: m.trigger, calmAt: m.calmAt } : null])) }
      : {}),
    utilization: utilizationOf(i.deployed),
    ...(status === "red" ? { haltReason: red.map((a) => a.detail).join(" ") } : paused ? { haltReason: paused } : {}),
    ...(tf
      ? {
          testFunds: {
            address: tf.address,
            usdc: tf.usdc,
            sol: tf.sol,
            claimsLeft: tfLeft,
            claimsToday: tf.claimsToday,
            perClaim: { usdc: TEST_FUNDS_USDC, sol: TEST_FUNDS_SOL },
          },
        }
      : {}),
    alerts,
    version,
    now: i.now,
  };
}

// ---- signals read from the store (pure, so they are unit-tested) -----------

type Pool = Pick<KeeperMarket, "pda" | "endTs" | "resolved" | "touch" | "pull">;

/** Pools that ended more than OVERDUE_SECS ago and are still not resolved. */
export const overdueResolves = (markets: Pool[], now: number): number =>
  markets.filter((m) => !m.resolved && now > m.endTs + OVERDUE_SECS).length;

/**
 * Touched, unresolved pools that still hold keeper liquidity PULL_DEADLINE_SECS after the touch
 * (invariant I4): no pull recorded, or one still pending or never landed (keeper/pull.ts). A pull
 * that landed, or found no keeper shares to take, clears the pool.
 */
export const unpulledTouchedPools = (markets: Pool[], now: number): number =>
  markets.filter(
    (m) => m.touch && !m.resolved && !(m.pull && (m.pull.state === "landed" || m.pull.state === "none")) && now - m.touch.ts > PULL_DEADLINE_SECS,
  ).length;

type LateBuy = Pick<PolicyEvent, "market" | "kind" | "ts" | "wallet">;

/** Buys by anyone but the keeper that landed on a pool after its touch, over the last day of touches. */
function buysAfterTouch<M extends Pool>(markets: M[], events: LateBuy[], keeper: string | null, now: number): { e: LateBuy; m: M }[] {
  const touched = new Map<string, M>();
  for (const m of markets) if (m.touch && now - m.touch.ts < 86_400) touched.set(m.pda, m);
  const out: { e: LateBuy; m: M }[] = [];
  for (const e of events) {
    const m = touched.get(e.market);
    if (e.kind === "buy" && m?.touch && e.ts > m.touch.ts && e.wallet !== keeper) out.push({ e, m });
  }
  return out;
}

/** Every buy by anyone but the keeper that landed on a pool after its touch, over the last day of touches. */
export function swapsAfterTouch(markets: Pool[], events: LateBuy[], keeper: string | null, now: number): number {
  return buysAfterTouch(markets, events, keeper, now).length;
}

/** Buys after a touch, split by who made them and on what (see classifySwapsAfterTouch). */
export interface SwapsAfterTouch {
  /** On a live pool by an outside wallet: the failure invariant I4 is about. Pages. */
  live: number;
  /** On a sandbox (`:D`) pool, or by one of our own test wallets on any pool. Information only. */
  demoOrTest: number;
}

/**
 * `swapsAfterTouch`, split in two. A buy on a sandbox pool after its simulated wick, or a buy by our
 * own test wallets (the sniper drill fires one at a pool on purpose), is not an outside trader taking
 * a stale price from a live pool, so it must not page; it stays counted and shown. `ours` is every
 * wallet that is not a user (./indexer `notUsers`: the keeper, its derived test family and
 * TRACTION_EXCLUDE_WALLETS); the keeper's own buys are left out of both counts, as before.
 */
export function classifySwapsAfterTouch(
  markets: (Pool & Pick<KeeperMarket, "demo">)[],
  events: LateBuy[],
  keeper: string | null,
  ours: ReadonlySet<string>,
  now: number,
): SwapsAfterTouch {
  let live = 0;
  let demoOrTest = 0;
  for (const { e, m } of buysAfterTouch(markets, events, keeper, now)) {
    if (m.demo || ours.has(e.wallet)) demoOrTest++;
    else live++;
  }
  return { live, demoOrTest };
}

/** HTTP status for a health answer: uptime monitors key on it. */
export const healthHttpStatus = (h: KeeperHealth): number => (h.status === "red" ? 503 : 200);

/** A pass older than this means the loop has stopped (the site's GET /api/keeper/tick says the same). */
export const LIVE_TICK_SECS = 60;

/**
 * Liveness only, for Fly's machine check and GET /api/keeper/tick: is the loop running? Red health
 * (a buy after a touch, low SOL…) is for people to look at; it must not make Fly call the machine
 * unhealthy, or every deploy waits on an alert that a restart cannot fix.
 */
export function liveness(lastTickTs: number | null | undefined, now: number): { status: number; body: { ok: boolean; lastTickAgeSecs: number | null } } {
  const age = lastTickTs != null && Number.isFinite(lastTickTs) ? Math.max(0, now - lastTickTs) : null;
  const ok = age != null && age < LIVE_TICK_SECS;
  return { status: ok ? 200 : 503, body: { ok, lastTickAgeSecs: age } };
}
