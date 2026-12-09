/**
 * `/safety` (F4): the solvency ledger of every open pool, a crash test on the
 * live pool state, and the backtest numbers. Takes the `/api/safety` report as a
 * prop and holds no state of its own (./SafetyLive feeds it), so the tests can
 * render every state.
 */
import { Card } from "@/components/ui";
import { fmtCst } from "@/components/WickTapeView";
import { solscanAccount, solscanTx } from "@/lib/config";
import { fmtCountdown, fmtCstClock, fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import { decodeMarketName } from "@/lib/market-name";
import { buysWords, entryTrigger, latencyWords, pausedWords, poolsWords, withdrawnWords } from "@/lib/safety/crisis-log";
import type { CrisisLogEntry } from "@/lib/types";
import { BACKTEST, CRASH_LABEL, DUST_CAUSE, REGIME_RULES_SHIPPED, SHOCK_SECS, SHOCKS, type Shock } from "@/config/safety";
import { KEEPER_FLOOR_SOL } from "@/lib/engine/keeper-status";
import { crashPools, crashTest, type CrashResult } from "@/lib/safety/crash";
import { fmtGap, type Badge, type LedgerPool } from "@/lib/safety/ledger";
import { bringIntoView } from "@/lib/viewport";

export { crashPools } from "@/lib/safety/crash";
import { useEffect } from "react";
import type { SafetyReport } from "@/lib/safety/report";
import type { AssetMode, ModeShare, RiskMode, Sym } from "@/lib/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-05" → "Dec 5 2026"; anything else is shown as it is. */
const fmtIsoDay = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])} ${m[1]}` : iso;
};

const BADGE_CLASS: Record<Badge, string> = {
  "FULLY BACKED": "badge badge-green",
  "FULLY BACKED · SAFETY PAUSE": "badge badge-green",
  "BACKED · ROUNDING DUST": "badge badge-green",
  UNDERFUNDED: "badge badge-red",
  UNKNOWN: "badge badge-muted",
  "NO OPEN POOLS": "badge badge-muted",
};

const pct = (x: number | null | undefined, d = 1) => (x == null || !Number.isFinite(x) ? "unavailable" : `${(x * 100).toFixed(d)}%`);
const money = (x: number | null | undefined) => (x == null ? "unavailable" : fmtUsd(x));
const signed = (x: number | null | undefined) => (x == null ? "unavailable" : `${x > 0 ? "+" : ""}${fmtUsd(x)}`);

const cstDay = (tsSecs: number) => new Date(tsSecs * 1000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
/** A pool's end time in CST, with its weekday when that is not today (a 24 h pool ends tomorrow). */
export function fmtEnds(endTs: number, now: number): string {
  if (cstDay(endTs) === cstDay(now)) return fmtCst(endTs);
  const weekday = new Date(endTs * 1000).toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "short" });
  return `${weekday} ${fmtCst(endTs)}`;
}

/**
 * Which seed caps the keeper enforces besides the global one, from the report: the per-asset cap
 * (Block C) and the per-side cap on live pools (REGIME_BACKTEST §5 item 6, 40%). One the report does
 * not pass in is named at the real-money plan's figure (40% per asset, 50% per side) as not enforced.
 */
export function capsNote(assetCapFrac: number | null | undefined, sideCapFrac: number | null | undefined): string {
  const on: string[] = [];
  const off: string[] = [];
  const set = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);
  if (set(assetCapFrac)) on.push(`the ${pct(assetCapFrac, 0)} per-asset cap`);
  else off.push("the 40% per-asset cap");
  if (set(sideCapFrac)) on.push(`the ${pct(sideCapFrac, 0)} per-side cap on live pools`);
  else off.push("the 50% per-side cap");
  const enforced = ["the global seed cap above", ...on].join(on.length > 1 ? ", " : " and ").replace(/, (?=[^,]*$)/, " and ");
  const rest = off.length ? ` The real-money plan's ${off.map((s) => s.replace(/^the /, "")).join(" and ")} ${off.length > 1 ? "are" : "is"} not enforced yet.` : "";
  return `The keeper enforces ${enforced}.${rest}`;
}

function Acct({ addr, label }: { addr: string | null; label?: string }) {
  if (!addr) return <span className="text-ink-3">unavailable</span>;
  return (
    <a
      href={solscanAccount(addr)}
      target="_blank"
      rel="noreferrer"
      data-part="safety-solscan"
      className="mono text-[11.5px] text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange"
    >
      {label ?? shortAddr(addr)} ↗
    </a>
  );
}

function StatusTag({ p }: { p: LedgerPool }) {
  if (p.status === "backed") return <span className="badge badge-green">BACKED</span>;
  if (p.status === "dust")
    return (
      <span className="badge badge-green" title={DUST_CAUSE}>
        BACKED · DUST
      </span>
    );
  if (p.status === "underfunded") return <span className="badge badge-red">SHORT</span>;
  return (
    <span className="badge badge-muted" title={p.error}>
      UNKNOWN
    </span>
  );
}

/** Why a pulled pool has no "Premiums in" figure: the pull took them out of the vault, the read did not fail. */
export const PULLED_PREMIUMS_NOTE = "The keeper withdrew this pool's liquidity; the premiums left the vault with it.";

/**
 * A pool's premiums in its vault. A pulled pool's left with the pull, so it reads "pulled" (the chain no
 * longer holds a figure to show); "unavailable" stays for a read that failed or an LP deposit not read.
 */
function PremiumsIn({ p }: { p: LedgerPool }) {
  if (p.pulled) {
    return (
      <span className="text-ink-3" title={PULLED_PREMIUMS_NOTE}>
        pulled
      </span>
    );
  }
  return <>{money(p.premiumsUsd)}</>;
}

/** A dust pool's exact gap and its cause (a pool 0.01 mUSDC or more short reads SHORT instead). */
function DustNote({ p, className = "" }: { p: LedgerPool; className?: string }) {
  if (p.status !== "dust" || p.gapUsd == null) return null;
  return (
    <p className={`mono text-[11px] leading-snug text-ink-3 ${className}`} data-part="safety-dust">
      Rounding dust: vault {fmtGap(p.gapUsd)} mUSDC short. {DUST_CAUSE}
    </p>
  );
}

function PoolTitle({ p, now }: { p: LedgerPool; now: number }) {
  return (
    <div className="min-w-0">
      <div className="mono text-[12px] font-medium text-ink">
        {p.symbol} {p.dir === "DN" ? "↓" : "↑"} {fmtPrice(p.symbol, p.strike)}
        <span className="ml-1.5 text-ink-3">{p.dir === "DN" ? "long cover" : "short cover"}</span>
      </div>
      <div className="mono mt-0.5 flex flex-wrap gap-x-2 text-[10.5px] text-ink-3">
        <span>{p.ended ? "ended · resolving" : `ends ${fmtEnds(p.endTs, now)} (${fmtCountdown(p.endTs - now)})`}</span>
        {/* A touched pool nobody holds cover in owes nothing: the safety system at work, not an alarm (J5). */}
        {p.touched &&
          (p.owedUsd === 0 ? <span className="text-ink">touched · settles YES (no cover held)</span> : <span className="text-red">touched · settles YES</span>)}
        {p.pulled && <span>LP liquidity pulled</span>}
        {p.demo && <span>sandbox pool</span>}
      </div>
    </div>
  );
}

function Ledger({ pools, now }: { pools: LedgerPool[]; now: number }) {
  if (pools.length === 0) {
    return <p className="mt-4 text-[13px] text-ink-2">No cover pool is open right now.</p>;
  }
  return (
    <>
      {/* Phones: one card per pool. */}
      <ul className="mt-4 md:hidden" data-part="safety-cards">
        {pools.map((p) => (
          <li key={p.pda} className="border-t border-ink/15 py-3" data-part="safety-card">
            <div className="flex items-start justify-between gap-3">
              <PoolTitle p={p} now={now} />
              <StatusTag p={p} />
            </div>
            <dl className="mono mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]">
              <dt className="text-ink-3">Backing</dt>
              <dd className="text-right">{money(p.backingUsd)}</dd>
              <dt className="text-ink-3">Owed if touched</dt>
              <dd className="text-right">{money(p.owedUsd)}</dd>
              <dt className="text-ink-3">LP seed</dt>
              <dd className="text-right">{money(p.seedUsd)}</dd>
              <dt className="text-ink-3">LP if touched</dt>
              <dd className="text-right">{signed(p.lpIfTouchedUsd)}</dd>
            </dl>
            <DustNote p={p} className="mt-2" />
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              <Acct addr={p.pda} label="pool" />
              <Acct addr={p.vault} label="vault" />
              <Acct addr={p.yesMint} label="YES mint" />
            </div>
          </li>
        ))}
      </ul>
      {/* Wider screens: the table. */}
      <table className="mt-4 hidden w-full border-collapse text-left md:table" data-part="safety-table">
        <thead>
          <tr className="label border-b-[1.5px] border-ink text-[10.5px]">
            <th className="py-2 pr-3 font-semibold">Pool</th>
            <th className="py-2 pr-3 text-right font-semibold">Backing (vault)</th>
            <th className="py-2 pr-3 text-right font-semibold">Owed if touched (YES)</th>
            <th className="py-2 pr-3 text-right font-semibold">LP seed</th>
            <th className="py-2 pr-3 text-right font-semibold">Premiums in</th>
            <th className="py-2 pr-3 text-right font-semibold">LP if touched</th>
            <th className="py-2 font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {pools.map((p) => (
            <tr key={p.pda} className="border-b border-ink/12 align-top" data-part="safety-row">
              <td className="py-2.5 pr-3">
                <PoolTitle p={p} now={now} />
                <div className="mt-1">
                  <Acct addr={p.pda} label={`pool ${shortAddr(p.pda)}`} />
                </div>
                <DustNote p={p} className="mt-1 max-w-[46ch]" />
              </td>
              <td className="mono py-2.5 pr-3 text-right text-[12px]">
                <div>{money(p.backingUsd)}</div>
                <Acct addr={p.vault} label="vault" />
              </td>
              <td className="mono py-2.5 pr-3 text-right text-[12px]">
                <div>{money(p.owedUsd)}</div>
                <Acct addr={p.yesMint} label="YES mint" />
              </td>
              <td className="mono py-2.5 pr-3 text-right text-[12px]">{money(p.seedUsd)}</td>
              <td className="mono py-2.5 pr-3 text-right text-[12px]" data-part="safety-premiums">
                <PremiumsIn p={p} />
              </td>
              <td className={`mono py-2.5 pr-3 text-right text-[12px] ${p.lpIfTouchedUsd != null && p.lpIfTouchedUsd < 0 ? "text-red" : ""}`}>
                {signed(p.lpIfTouchedUsd)}
              </td>
              <td className="py-2.5">
                <StatusTag p={p} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * Buys that landed on a pool after its touch: an outside wallet's on a live pool turns health red; a
 * sandbox pool's (after its simulated wick) or our own test wallets' (the sniper drill) are shown as
 * information. Null is "unavailable", never a zero.
 */
export function lateBuys(b: SafetyReport["keeper"]["buysAfterTouch"]): string {
  if (b.live == null || b.demoOrTest == null) return "unavailable";
  return `${b.live} by outside wallets on live pools · ${b.demoOrTest} on sandbox pools or by our test wallets (information)`;
}

const days = (d: number) => `${d.toLocaleString("en-US", { maximumFractionDigits: 1 })} days`;

/**
 * The keeper's SOL runway, always with the span it is measured over: the rate over 6 h of samples or
 * more, an early estimate (so labelled) from 1 h, else "measuring". Never a number it has not measured.
 * The days count down to the keeper's 1 SOL reserve (under it no pool opens), and the line says so.
 */
export function runwayLine(k: Pick<SafetyReport["keeper"], "runwayDays" | "burnPerDay" | "burnHours" | "burnEarlyPerDay" | "runwayEarlyDays">): string {
  if (k.burnPerDay != null) {
    if (k.burnPerDay === 0) return "no SOL spent in the window";
    const rate = `${k.burnPerDay.toFixed(3)} SOL/day over ${k.burnHours} h`;
    return k.runwayDays != null ? `${days(k.runwayDays)} to the ${KEEPER_FLOOR_SOL} SOL reserve · ${rate}` : `unavailable (keeper SOL not read) · ${rate}`;
  }
  if (k.burnEarlyPerDay != null) {
    if (k.burnEarlyPerDay === 0) return `no SOL spent yet (early: ${k.burnHours} h of samples)`;
    const rate = `early estimate, ${k.burnEarlyPerDay.toFixed(3)} SOL/day over ${k.burnHours} h`;
    return k.runwayEarlyDays != null ? `about ${days(k.runwayEarlyDays)} to the ${KEEPER_FLOOR_SOL} SOL reserve · ${rate}` : `unavailable (keeper SOL not read) · ${rate}`;
  }
  return k.burnHours != null && k.burnHours > 0 ? `measuring (${k.burnHours} h of samples)` : "unavailable";
}

const SOL_KIND: Record<string, string> = {
  "pool-open": "pools opened",
  "fee-grant": "fee grants",
  transfer: "transfers",
  "token-account": "token accounts",
  "touch-receipt": "touch receipts",
  resolve: "resolutions",
  liquidity: "liquidity",
  trade: "trades",
  claim: "claims",
  memo: "memos",
  other: "other",
};

/**
 * Where the keeper's SOL went over the last day, from its own transactions: the total, then the
 * largest kinds with how many transactions. "not read yet" before the keeper's ledger has read any;
 * a zero day shows as 0.000. While transactions are still waiting to be read, the total is "so far"
 * and the line says how far the ledger has read, never a day it has not.
 */
export function solOutLine(o: SafetyReport["keeper"]["solOut"]): string {
  if (!o) return "not read yet";
  const parts = [o.behind ? `${o.sol.toFixed(3)} SOL so far` : `${o.sol.toFixed(3)} SOL over ${o.hours} h`];
  for (const k of o.kinds.slice(0, 4)) parts.push(`${SOL_KIND[k.kind] ?? k.kind} ${k.sol.toFixed(3)} (${k.count})`);
  if (o.kinds.length > 4) parts.push(`${o.kinds.length - 4} more kinds ${o.kinds.slice(4).reduce((s, k) => s + k.sol, 0).toFixed(3)}`);
  if (o.gapAt != null) parts.push("some transactions not read");
  if (o.behind) {
    const to = o.behind.readTo == null ? "" : `read to ${fmtCstDayClock(o.behind.readTo)}, `;
    parts.push(`catching up: ${to}${o.behind.waiting} more to read`);
  }
  return parts.join(" · ");
}

/**
 * The "Halt reason" row answers one question: is new cover halted, and why. The keeper's `haltReason` is
 * either a pause (amber or green: its words are the answer) or, on red health, the keeper's alerts, which
 * are not a halt unless the kill switch is on. So: a pause says why; the kill switch says so; otherwise
 * "None", with any red alert after it in brackets so it is not hidden. "unavailable" when health was not read.
 */
export function haltLine(k: Pick<SafetyReport["keeper"], "haltReason" | "health" | "killSwitch">, mode: SafetyReport["mode"] = null): string {
  if (!k.health) return k.haltReason ?? "unavailable";
  if (k.health !== "red") return k.haltReason ?? "None";
  // An older keeper does not send killSwitch: its alert's own words say it.
  const kill = k.killSwitch ?? /kill switch is on/i.test(k.haltReason ?? "");
  if (kill) return k.haltReason ?? "The kill switch is on: no new pools and no sales.";
  const halt = mode === "safety-pause" ? "Safety pause" : "None";
  return k.haltReason ? `${halt} (keeper alert: ${k.haltReason})` : halt;
}

/** "Dec 5, 6:20 PM CST": the ledger may be a day behind, so the day is said too. */
function fmtCstDayClock(tsSecs: number): string {
  return new Date(tsSecs * 1000).toLocaleString("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/**
 * The "Phoenix price" row: whether each asset's mark is updating, and while one is stuck
 * (src/lib/risk/stuck-mark.ts) since when and how far it sits from the price it is judged against.
 */
export function phoenixPriceLine(by: SafetyReport["keeper"]["markStuck"]): string {
  if (!by) return "unavailable";
  const syms = (Object.keys(by) as Sym[]).filter((s) => s in by);
  if (syms.length === 0) return "unavailable";
  const stuck = syms.filter((s) => by[s] != null);
  const ok = syms.filter((s) => by[s] == null);
  const parts = stuck.map((s) => {
    const m = by[s]!;
    const ref = m.ref === "pyth" ? "Pyth" : "oracle";
    return `${s} not updating since ${fmtCstClock(m.since)} (mark ${m.mark || "?"}, ${ref} ${m.refPrice || "?"}, ${m.gapPct.toFixed(2)}% apart)`;
  });
  if (ok.length > 0) parts.push(`${ok.join(", ")} updating`);
  return parts.join(" · ");
}

function KeeperPanel({ r }: { r: SafetyReport }) {
  const k = r.keeper;
  return (
    <Card className="mt-5 p-5" crosshairs={false}>
      <div className="label">Keeper capital</div>
      <dl className="mono mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 text-[12px] sm:grid-cols-2" data-part="safety-keeper">
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Keeper SOL</dt>
          <dd>{k.sol == null ? "unavailable" : `${k.sol.toFixed(3)} SOL`}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3" title="How long the keeper's SOL lasts, at its recent spend, before it falls to its reserve">Runway</dt>
          <dd data-part="safety-runway">{runwayLine(k)}</dd>
        </div>
        <div className="flex justify-between gap-3 sm:col-span-2">
          <dt className="text-ink-3" title="The keeper's own SOL fees and rent over the last day, read from its transactions">SOL spent (last day)</dt>
          <dd className="text-right" data-part="safety-sol-out">
            {solOutLine(k.solOut)}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Free mUSDC</dt>
          <dd>{money(k.usdc)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Capital (free + seeded)</dt>
          <dd>{money(k.capitalUsd)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Seeded in open pools</dt>
          <dd>
            {money(k.deployedUsd)} · {pct(k.deployedShare)} of capital (cap {pct(k.globalCapFrac, 0)} for a new live pool)
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Regime</dt>
          <dd>{k.regime ?? "not measured yet"}</dd>
        </div>
        <div className="flex justify-between gap-3 sm:col-span-2">
          <dt className="text-ink-3">Phoenix price</dt>
          <dd className="text-right" data-part="safety-phoenix-price" data-state={!k.markStuck ? "unavailable" : Object.values(k.markStuck).some((m) => m != null) ? "mark-stuck" : "updating"}>
            {phoenixPriceLine(k.markStuck)}
          </dd>
        </div>
        <div className="flex justify-between gap-3 sm:col-span-2">
          <dt className="text-ink-3">Halt reason</dt>
          <dd className="text-right" data-part="safety-halt">
            {haltLine(k, r.mode)}
          </dd>
        </div>
        <div className="flex justify-between gap-3 sm:col-span-2">
          <dt className="text-ink-3">Buys after a touch (24 h)</dt>
          <dd className="text-right" data-part="safety-late-buys">
            {lateBuys(k.buysAfterTouch)}
          </dd>
        </div>
      </dl>
      {k.sides.length > 0 && (
        <div className="mt-3">
          <div className="label text-[10.5px]">Correlated sides (pools of one asset and direction touch together)</div>
          <ul className="mono mt-1.5 grid gap-y-1 text-[12px]" data-part="safety-sides">
            {k.sides.map((s) => (
              <li key={s.side} className="flex justify-between gap-3">
                <span>
                  {s.side} · {s.pools} pool{s.pools === 1 ? "" : "s"}
                </span>
                <span>
                  {money(s.seedUsd)} · {pct(s.share)} of capital
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-ink-3" data-part="safety-caps">
            {capsNote(k.assetCapFrac, k.sideCapFrac)}
          </p>
        </div>
      )}
    </Card>
  );
}

const MODE_WORD: Record<RiskMode, string> = { NORMAL: "normal", ELEVATED: "elevated", SURGE: "surge pricing", HARD: "paused" };
const MODE_BAR: Record<RiskMode, string> = { NORMAL: "bg-green", ELEVATED: "bg-ink-3/50", SURGE: "bg-orange/50", HARD: "bg-orange" };
const share = (x: number) => `${x.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`;

/** One asset's mode now, in words: what is on and, for a pause or surge, when it ends if calm. */
export function modeNowLine(m: AssetMode | undefined): string {
  if (!m) return "not measured yet";
  if (m.mode === "HARD" && m.trigger === "stale") return "paused · price feed stale, resumes when it is fresh";
  const ends = m.calmAt != null ? ` · ends ~${fmtCst(m.calmAt)} if calm` : "";
  return `${MODE_WORD[m.mode]}${m.mode === "HARD" || m.mode === "SURGE" ? ends : ""}${m.crashGuard ? " · crash guard on" : ""}`;
}

/** A share of minutes per mode, in words: "paused 1.2% · surge 0.4% · elevated 3% · normal 95.4% of 612 min". */
export function modeShareLine(s: ModeShare | undefined): string {
  if (!s || s.minutes === 0) return "no minutes counted yet";
  return `paused ${share(s.hardPct)} · surge ${share(s.surgePct)} · elevated ${share(s.elevatedPct)} · normal ${share(s.normalPct)} of ${s.minutes.toLocaleString("en-US")} min`;
}

function ModeBar({ s }: { s: ModeShare }) {
  const parts: [RiskMode, number][] = [
    ["NORMAL", s.normalPct],
    ["ELEVATED", s.elevatedPct],
    ["SURGE", s.surgePct],
    ["HARD", s.hardPct],
  ];
  return (
    <div className="mt-1 flex h-1.5 w-full overflow-hidden rounded-sm bg-ink/10" aria-hidden="true">
      {parts.map(([m, p]) => (p > 0 ? <span key={m} className={MODE_BAR[m]} style={{ width: `${p}%` }} /> : null))}
    </div>
  );
}

/** The paused share against its target, on a 0–10% scale with the target marked. */
function TargetMeter({ pct: p, target }: { pct: number; target: number }) {
  const scale = Math.max(10, target * 2);
  return (
    <div className="relative mt-1 h-1.5 w-full rounded-sm bg-ink/10" aria-hidden="true">
      <span className={`absolute inset-y-0 left-0 rounded-sm ${p > target ? "bg-orange" : "bg-green"}`} style={{ width: `${Math.min(100, (100 * p) / scale)}%` }} />
      <span className="absolute -inset-y-0.5 w-px bg-ink" style={{ left: `${(100 * target) / scale}%` }} />
    </div>
  );
}

const SYMS_SHOWN: Sym[] = ["SOL", "BTC", "ETH"];

/**
 * PAUSE_REDUCTION_SPEC §4.5 item 5: today's share of minutes per mode per asset, and the paused share
 * over the days the keeper has counted (up to 30) against the 3% target. Only minutes the keeper
 * measured count; days before risk modes ran are not filled in.
 */
function RiskModesPanel({ r }: { r: SafetyReport }) {
  const rm = r.riskModes;
  return (
    <Card className="mt-5 p-5" crosshairs={false}>
      <div className="label">Risk modes</div>
      <div data-part="safety-risk-modes" data-state={rm.state}>
        {rm.state === "unavailable" && <p className="mono mt-2 text-[12px] text-ink-3">unavailable (the keeper&apos;s state could not be read)</p>}
        {rm.state === "off" && (
          <p className="mt-2 text-[12.5px] text-ink-2">
            Off on this keeper: one strict rule set, so a fast move pauses new cover on that asset until it is calm again.
          </p>
        )}
        {rm.state === "on" && (
          <>
            <p className="mt-2 max-w-[92ch] text-[12.5px] text-ink-2">
              Each asset is normal, elevated (a wider safety zone), on surge pricing (1-hour cover only, strikes at least 4% away,
              smaller size) or paused. Shares are of the minutes the keeper measured, by CST day.
            </p>
            <ul className="mt-3 grid gap-4 sm:grid-cols-3">
              {SYMS_SHOWN.map((s) => {
                const today = rm.summary.today[s];
                const last = rm.summary.last30[s];
                return (
                  <li key={s} className="mono text-[12px]" data-part="safety-risk-mode" data-asset={s} data-mode={rm.now[s]?.mode ?? "unmeasured"}>
                    <div className="flex justify-between gap-3">
                      <span className="font-semibold text-ink">{s}</span>
                      <span className="text-right text-ink-2">now {modeNowLine(rm.now[s])}</span>
                    </div>
                    <div className="mt-2 text-ink-3">Today</div>
                    <div className="text-ink-2" data-part="safety-risk-today">
                      {modeShareLine(today)}
                    </div>
                    {today && today.minutes > 0 && <ModeBar s={today} />}
                    <div className="mt-2 text-ink-3">
                      {last ? `Last ${last.days} day${last.days === 1 ? "" : "s"} (since ${last.since})` : "Last 30 days"}
                    </div>
                    <div className="text-ink-2" data-part="safety-risk-last30">
                      {last && last.minutes > 0
                        ? `paused ${share(last.hardPct)} · target ≤ ${rm.summary.targetHardPct}% · surge ${share(last.surgePct)}`
                        : "no minutes counted yet"}
                    </div>
                    {last && last.minutes > 0 && <TargetMeter pct={last.hardPct} target={rm.summary.targetHardPct} />}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Card>
  );
}

const shockLabel = (s: number) => `${s > 0 ? "+" : "−"}${Math.abs(s)}%`;

function CrashResultView({ c, pools }: { c: CrashResult; pools: LedgerPool[] }) {
  const byPda = new Map(pools.map((p) => [p.pda, p]));
  const hit = c.pools.filter((p) => p.touches);
  const covered =
    hit.length === 0 ? "nothing to pay" : c.allCovered == null ? "UNKNOWN" : c.allCovered ? (c.dustUsd > 0 ? "YES · rounding dust" : "YES") : "NO";
  return (
    <div className="mt-4" data-part="safety-crash-result" data-shock={c.shockPct}>
      <dl className="mono grid grid-cols-1 gap-x-6 gap-y-1.5 text-[12px] sm:grid-cols-2">
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Pools touched</dt>
          <dd data-part="safety-crash-touched">
            {hit.length} of {c.pools.length}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Payouts</dt>
          <dd>{money(c.payoutsUsd)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Every payout covered by its own vault</dt>
          <dd data-part="safety-crash-covered" className={hit.length > 0 && c.allCovered ? "text-green" : c.allCovered === false ? "text-red" : ""}>
            {covered}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-3">Underwriters lose</dt>
          <dd>{money(c.lpLossUsd)}</dd>
        </div>
        <div className="flex justify-between gap-3 sm:col-span-2">
          <dt className="text-ink-3">Keeper capital left</dt>
          <dd>{money(c.keeperCapitalLeftUsd)}</dd>
        </div>
      </dl>
      {c.dustUsd > 0 && (
        <p className="mono mt-2 text-[11px] leading-snug text-ink-3" data-part="safety-crash-dust">
          Rounding dust: these vaults are {fmtGap(c.dustUsd)} mUSDC short of their payouts in all, under 0.01 per pool. {DUST_CAUSE}
        </p>
      )}
      {c.missingSpot.length > 0 && (
        <p className="mt-2 text-[11.5px] text-ink-3">No live price for {c.missingSpot.join(", ")}: those pools are left out.</p>
      )}
      {hit.length > 0 && (
        <ul className="mt-3 border-t border-ink/15" data-part="safety-crash-pools">
          {hit.map((r) => {
            const p = byPda.get(r.pda);
            return (
              <li key={r.pda} className="mono flex flex-wrap justify-between gap-x-3 gap-y-0.5 border-b border-ink/12 py-1.5 text-[11.5px]">
                <span>
                  {r.symbol} {r.dir === "DN" ? "↓" : "↑"} {fmtPrice(r.symbol, r.strike)}
                  <span className="ml-1.5 text-ink-3">
                    {p?.touched ? "already touched" : r.touchAtSecs != null ? `touches at +${fmtCountdown(r.touchAtSecs)}` : ""}
                  </span>
                </span>
                <span>
                  pays {money(r.payoutUsd)} · LP {signed(r.lpResultUsd)}
                  {r.dust && r.shortUsd != null && ` · vault ${fmtGap(r.shortUsd)} short (rounding dust)`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {hit.length === 0 && <p className="mt-2 text-[12px] text-ink-2">No open pool&apos;s strike is inside this move before its end.</p>}
    </div>
  );
}

function CrashPanel({ r, shock, onShock, now }: { r: SafetyReport; shock: Shock | null; onShock?: (s: Shock) => void; now: number }) {
  const result =
    shock == null
      ? null
      : crashTest({ pools: crashPools(r.pools), spot: r.spot, shockPct: shock, durationSecs: SHOCK_SECS, now, keeperCapitalUsd: r.keeper.capitalUsd });
  return (
    <Card className="mt-5 p-5" crosshairs={false}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="label">Crash test</div>
        <span className="badge badge-strong" data-part="safety-crash-label">
          {CRASH_LABEL}
        </span>
      </div>
      <p className="mt-2 text-[13px] text-ink-2">
        SOL, BTC and ETH all move together in a straight line over one hour, from the live price. A pool touches if its strike is
        inside the move before the pool ends; then every YES held outside it is paid 1 mUSDC from its own vault.
      </p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Crash test shock">
        {SHOCKS.map((s) => (
          <button
            key={s}
            type="button"
            className={`key ${shock === s ? "key-ink" : "key-outline"} px-3 py-1.5 text-[12px]`}
            aria-pressed={shock === s}
            data-part="safety-shock"
            data-shock={s}
            onClick={() => onShock?.(s)}
          >
            {shockLabel(s)} {s < 0 ? "long cover" : "short cover"}
          </button>
        ))}
      </div>
      {result ? (
        <CrashResultView c={result} pools={r.pools} />
      ) : (
        <p className="mt-3 text-[12px] text-ink-3">Pick a move to run it on the pools above.</p>
      )}
    </Card>
  );
}

/** /earn's Safe and Boost window returns per market (EarnYieldPanel `RegimeChips`). */
export const EARN_WINDOW_RETURNS = "/earn#window-returns";

/** REGIME_BACKTEST §6. The pool-result, drawdown and FTX-pause lines were measured with §5's rules, so they show only once those ship. */
function BacktestBox({ rulesShipped }: { rulesShipped: boolean }) {
  return (
    <Card className="mt-5 p-5" crosshairs={false}>
      <div className="label">Backtested on real SOL data</div>
      <ul className="mt-2 grid gap-1 text-[13px] text-ink-2" data-part="safety-backtest">
        <li>
          {BACKTEST.regimes} market regimes from real Binance SOL 1-minute prices, {BACKTEST.runs.toLocaleString("en-US")} simulated runs: no
          pool ever owed more than the collateral in its own vault.
        </li>
        {rulesShipped && (
          <>
            {/* The whole book under honest buyers (REGIME_BACKTEST §1.2): not a tranche. Boost takes losses
                first and its windows go far lower, so the line says which figure it is and links to them. */}
            <li>
              With the hardened risk rules, the underwriting pool&apos;s worst result in any regime was {BACKTEST.worstPoolResultPct}% (whole
              book, honest buyers), with a worst drawdown of {BACKTEST.worstDrawdownPct}%. Boost, which loses first, can lose far more:{" "}
              <a href={EARN_WINDOW_RETURNS} className="underline decoration-orange underline-offset-2" data-part="safety-tranche-link">
                window returns by tranche
              </a>
              .
            </li>
            <li>Cover sales paused automatically for {BACKTEST.ftxPausedPct}% of the FTX collapse window.</li>
          </>
        )}
      </ul>
      <p className="mt-2 text-[12px] font-semibold text-ink">{BACKTEST.note}</p>
    </Card>
  );
}

/** One pulled pool in a crisis-log entry: its name and its withdraw on Solscan. */
function PulledPool({ p }: { p: CrisisLogEntry["pools"][number] }) {
  const n = decodeMarketName(p.name);
  const title = n ? `${n.symbol} ${n.dir === "DN" ? "↓" : "↑"} ${fmtPrice(n.symbol, n.strike)}` : shortAddr(p.pda);
  const tags = [p.reason === "halt-zone" ? "halt zone" : null, p.standing ? "standing" : null, p.demo ? "sandbox" : null].filter(Boolean);
  return (
    <li className="mono flex flex-wrap justify-between gap-x-3 gap-y-0.5 border-b border-ink/12 py-1.5 text-[11.5px]">
      <span>
        {title}
        {tags.length > 0 && <span className="ml-1.5 text-ink-3">{tags.join(" · ")}</span>}
      </span>
      <span>
        {p.withdrawSig ? (
          <a href={solscanTx(p.withdrawSig)} target="_blank" rel="noreferrer" className="underline decoration-ink/30 underline-offset-2 hover:decoration-orange" data-part="crisis-withdraw-tx">
            withdraw tx {shortAddr(p.withdrawSig, 6)} ↗
          </a>
        ) : p.state === "pending" ? (
          <span className="text-ink-3">withdraw pending</span>
        ) : p.state === "none" ? (
          <span className="text-ink-3">no keeper liquidity to withdraw</span>
        ) : (
          <span className="text-ink-3">withdraw tx not on record</span>
        )}
      </span>
    </li>
  );
}

function CrisisLogPanel({ log, now }: { log: CrisisLogEntry[] | null; now: number }) {
  // The banner's "See what happened" opens /safety#crisis-log. This card renders only once the report has
  // loaded, after the browser has already looked for the anchor and found nothing, so it goes there itself.
  useEffect(() => {
    if (window.location.hash === "#crisis-log") bringIntoView(document.getElementById("crisis-log"), { jump: true });
  }, []);
  return (
    <Card className="mt-5 scroll-mt-28 p-5" crosshairs={false} id="crisis-log" part="crisis-log">
      <div className="label">Crisis log</div>
      <p className="mt-2 max-w-[92ch] text-[13px] text-ink-2">
        When an asset moves too fast, the keeper withdraws its liquidity from that asset&apos;s pools and pauses new cover until the market calms.
        Each event below is from the keeper&apos;s own records, with every withdraw on Solscan.
      </p>
      {log == null ? (
        <p className="mt-3 text-[12.5px] text-ink-3">unavailable: the keeper did not report its crisis log.</p>
      ) : log.length === 0 ? (
        <p className="mt-3 text-[12.5px] text-ink-2">No crisis pause on record.</p>
      ) : (
        <ol className="mt-3 grid gap-4">
          {log.map((e) => (
            <li key={`${e.at}`} className="border-t border-ink/15 pt-3" data-part="crisis-entry">
              <p className="text-[13.5px] font-semibold text-ink">
                <span className="mono">{fmtCstClock(e.at)}</span> · {entryTrigger(e)}
              </p>
              <dl className="mono mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-[12px] sm:grid-cols-2">
                <div className="flex justify-between gap-3"><dt className="text-ink-3">Pools pulled</dt><dd data-part="crisis-pools">{poolsWords(e)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-ink-3">Pull latency</dt><dd data-part="crisis-latency">{latencyWords(e)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-ink-3">Seed withdrawn</dt><dd>{withdrawnWords(e)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-ink-3">New cover</dt><dd>{pausedWords(e, now)}</dd></div>
                <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-ink-3">Buys after the pull</dt><dd>{buysWords(e.buysAfterPull)}</dd></div>
              </dl>
              <ul className="mt-2 border-t border-ink/12">{e.pools.map((p) => <PulledPool key={p.pda} p={p} />)}</ul>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export interface SafetyViewProps {
  report: SafetyReport | null;
  /** True while the first answer is on its way. */
  loading?: boolean;
  /** The report could not be fetched at all. */
  failed?: boolean;
  shock?: Shock | null;
  onShock?: (s: Shock) => void;
  now: number;
  /** REGIME_BACKTEST §5's rules are live (default: REGIME_RULES_SHIPPED); the tests render both states. */
  regimeRulesShipped?: boolean;
}

export function SafetyView({ report, loading, failed, shock = null, onShock, now, regimeRulesShipped = REGIME_RULES_SHIPPED }: SafetyViewProps) {
  const badge: Badge = report?.badge ?? "UNKNOWN";
  const state = report ? "ready" : loading && !failed ? "loading" : "unavailable";
  return (
    <div data-part="safety" data-state={state} data-badge={report ? badge : undefined}>
      <Card className="mt-6 p-5 sm:p-6">
        <div className="label">Proof of solvency · devnet</div>
        <h1 className="mt-2 font-display text-[26px] font-semibold leading-tight text-ink sm:text-[32px]">
          Every cover is its own funded pool. Check each one on chain.
        </h1>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {report ? (
            <span className={`${BADGE_CLASS[badge]} px-3 py-1.5 text-[13px]`} data-part="safety-badge">
              {badge}
            </span>
          ) : (
            <span className="badge badge-muted px-3 py-1.5 text-[13px]" data-part="safety-badge">
              {state === "loading" ? "READING…" : "UNKNOWN"}
            </span>
          )}
          <span className="text-[13px] text-ink-2" data-part="safety-reason">
            {report ? report.reason : state === "loading" ? "Reading the open pools from devnet…" : "The ledger could not be read right now."}
          </span>
        </div>
        {report?.pulledSummary && (
          <p className="mt-2 max-w-[92ch] text-[13px] leading-snug text-ink" data-part="safety-pulled-summary">
            {report.pulledSummary}
          </p>
        )}
        {report && (
          <p className="mono mt-2 text-[11px] text-ink-3" data-part="safety-asof">
            as of {fmtCst(report.asOf)} · refreshes every 15 s · devnet accounts, Solscan links on every number
          </p>
        )}
        <p className="mt-3 max-w-[92ch] text-[12.5px] leading-relaxed text-ink-2">
          {report?.rule.text ?? "A pool is backed when the mUSDC in its own vault is at least the YES tokens held outside it."}{" "}
          <span className="text-ink-3">
            Rule {report?.rule.confirmed === false ? "not yet confirmed" : `checked on chain on ${fmtIsoDay(report?.rule.checkedOn ?? "2026-12-05")}`}. Owed
            counts every token outside the pool, including any the keeper holds itself.
          </span>
        </p>
        {report && (
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-ink/15 pt-4 sm:grid-cols-5" data-part="safety-totals">
            <div>
              <dt className="label text-[10.5px]">Open pools</dt>
              <dd className="mono mt-1 text-[15px]">{report.totals.pools}</dd>
            </div>
            <div>
              <dt className="label text-[10.5px]">Backing</dt>
              <dd className="mono mt-1 text-[15px]">{money(report.totals.backingUsd)}</dd>
            </div>
            <div>
              <dt className="label text-[10.5px]">Owed if all touch</dt>
              <dd className="mono mt-1 text-[15px]">{money(report.totals.owedUsd)}</dd>
            </div>
            <div>
              <dt className="label text-[10.5px]">LP seed</dt>
              <dd className="mono mt-1 text-[15px]">{money(report.totals.seedUsd)}</dd>
            </div>
            <div>
              <dt className="label text-[10.5px]">Max LP loss</dt>
              <dd className="mono mt-1 text-[15px]">{money(report.totals.maxLpLossUsd)}</dd>
            </div>
          </dl>
        )}
        {report && <Ledger pools={report.pools} now={now} />}
        {report && report.errors.length > 0 && (
          <ul className="mt-3 text-[11.5px] text-ink-3" data-part="safety-errors">
            {report.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
      </Card>
      {/* While the first read is out, the ledger, the keeper and the crash test are not drawn yet: keep a screen's height
          for them, so what is below (the backtest box, the footer) does not jump down by a whole page when they arrive. */}
      {state === "loading" && <div aria-hidden className="min-h-[100svh]" data-part="safety-loading-space" />}
      {report && <KeeperPanel r={report} />}
      {report && <CrisisLogPanel log={report.crisisLog ?? null} now={now} />}
      {report && <RiskModesPanel r={report} />}
      {report && <CrashPanel r={report} shock={shock} onShock={onShock} now={now} />}
      <BacktestBox rulesShipped={regimeRulesShipped} />
      <p className="mt-5 max-w-[92ch] text-[12px] leading-relaxed text-ink-3">
        Devnet test funds only. The keeper is the market authority and still resolves each pool from recorded prices (see the trust
        note below); this page shows that every payout is already in its pool&apos;s vault, not who decides the outcome.
      </p>
    </div>
  );
}
