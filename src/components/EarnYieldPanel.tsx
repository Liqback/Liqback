"use client";

import { useMemo, useState, type ReactNode } from "react";
import useSWR from "swr";
import Link from "next/link";
import { ArrowDown, Lock } from "lucide-react";
import raw from "../../public/yield/backtest.json";
import { RELEASE_LABEL, RELEASE_NOTE, solscanTx } from "@/lib/config";
import { fmtPct, fmtUsd } from "@/lib/format";
import { RISK } from "@/lib/risk/config";
import {
  AMOUNT_MAX,
  AMOUNT_MIN,
  DEVNET_VIEW,
  clampAmount,
  estimateYear,
  fmtApproxYearly,
  fmtEstimateRange,
  fmtSignedPct,
  fmtYearlyRange,
  parseBacktest,
  regimeChips,
  trancheFigures,
  type Backtest,
  type Scenario,
  type Tranche,
} from "@/lib/yield/backtest";
import { YIELD_STATE_PATH, fetchYieldState, fmtEpochClose } from "@/lib/yield/house-book";
import { KAPPA } from "@/lib/yield/params";
import type { YieldState } from "@/lib/yield/state-types";
import { Card, Pills, TxLink } from "./ui";

/**
 * YIELD_SPEC §4.3 and §2.3, word for word. The 40% is KAPPA (tests hold the two together). The token row is
 * MASTER_DEV_HANDOFF §0: no token until after the hackathon results, and "Token boost: not live" is the
 * only token copy allowed anywhere (no ticker, nothing promised). The disclaimer's range starts at FTX
 * (Nov 2022), which the chips and the worst case cite (FINAL_SWEEP B10).
 */
export const EARN_COPY = {
  heading: "Earn Yield",
  devnet: `${RELEASE_LABEL}: test mUSDC only. ${RELEASE_NOTE}.`,
  safe: "Paid first, loses last. Safe gets 40% of its share of income before anyone else, and only loses money if Boost is wiped out.",
  boost: "Paid more, loses first. Boost earns the rest of the income and pays every claim first. It can lose everything.",
  disclaimer:
    "Backtest estimate on real SOL prices (Nov 2022 – Dec 2026) and assumed demand, after our risk fixes. Not a promise. Past backtests don't predict future returns. You can lose your deposit.",
  /**
   * What the backtest figures assume, said once beside the disclaimer. The engine (docs/yield/tranche_waterfall.cjs)
   * runs a closed book: capital fixed at the start, no deposits and no withdrawals. 582 = 3 book views × (162 window
   * runs + 32 long runs), docs/yield/tranche.md. Its rule set (FIX_ALL, YIELD_SPEC §1.1) pulls on a 2.5% move in
   * 5 minutes; the live keeper's figure is RISK.CRISIS_MOVE_5M_PCT.
   */
  backtestBasis: `The yield backtest is 582 simulated runs of a fixed book: no deposits or withdrawals during a run. It used an older crisis rule (cover pulled on a 2.5% move in 5 minutes). The live rule is stricter (${RISK.CRISIS_MOVE_5M_PCT}% in 5 minutes), and the figures have not been re-run on it.`,
  withdrawals:
    "Withdrawals pay at the next 6 PM CST close after the pools you're backing expire, usually within 1–2 days. You can't step out of pools that are already open.",
  token: "Token boost: not live.",
  split:
    "Safe is paid first: 40% of what its share of the book would earn. Boost gets everything else and pays every claim. If Boost runs out, Safe pays, and Boost's future income repays Safe before Boost earns again.",
  // The 3.1% is the file's largest Safe drawdown (Oct 2023, bots with a 2-minute oracle lag); tests hold the two together.
  maxLossSafe: "Up to your whole deposit, but only after Boost is wiped. Safe ended every simulated run above principal; it dipped up to 3.1% within a run.",
  maxLossBoost: "Up to your whole deposit. Boost was wiped in 15 of 16 year-long fast-bot tests.",
  /** The calculator's Lock and Token boost rows: short on the page; the token row above is their tooltip. */
  tokenNotLive: "Not live",
} as const;

const BACKTEST = parseBacktest(raw);
const KAPPA_PCT = `${Math.round(KAPPA * 100)}%`;
/** The calculator's opening amount, which the cards' Stress line is also worked on. */
const STRESS_EXAMPLE_USD = 1000;

const TRANCHES: { value: Tranche; label: string }[] = [
  { value: "safe", label: "Safe" },
  { value: "boost", label: "Boost" },
];
const SCENARIOS: { value: Scenario; label: string }[] = [
  { value: "typical", label: "Typical" },
  { value: "stress", label: "Stress" },
];
const LOCKS = [
  { value: "none", label: "No lock" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "180", label: "180 days" },
].map((o) => ({ ...o, title: EARN_COPY.token }));

/**
 * The Earn Yield panel (YIELD_SPEC §4): Safe and Boost, a calculator over the backtest file, how the
 * split works, window returns for nine markets, and the live devnet house book. Every figure comes
 * from `public/yield/backtest.json` or from GET /api/yield/state; nothing here is typed in.
 */
export function EarnYieldPanel() {
  return (
    <section aria-labelledby="earn-yield-panel" data-part="yield-panel" className="mt-10">
      <p
        className="mono inline-block max-w-full border-l-4 border-orange bg-card px-3 py-2 text-[12px] leading-snug text-ink"
        data-part="devnet-banner"
      >
        {EARN_COPY.devnet}
      </p>
      {/* GUIDE_AND_TOUR_SPEC §3.7. */}
      <p className="mt-2 text-[13px] text-ink-2">
        <Link href="/guide#earn" className="underline decoration-orange underline-offset-2 hover:text-orange" data-part="guide-earn-link">
          New to yield? How the tranches work →
        </Link>
      </p>
      {/* The page's own h1 and subtitle say what the spec's heading and subtitle say, right above: the panel
          keeps its heading for screen readers and the outline, and the page says its promise once. */}
      <h2 id="earn-yield-panel" className="sr-only">
        {EARN_COPY.heading}
      </h2>
      {BACKTEST ? <PanelBody bt={BACKTEST} /> : <BacktestUnavailable />}
    </section>
  );
}

function BacktestUnavailable() {
  return (
    <Card className="mt-6 p-6" part="backtest-unavailable">
      <p className="px-3 text-[15px] text-ink">
        Backtest figures unavailable: the data file could not be read, so no estimate is shown.
      </p>
    </Card>
  );
}

function PanelBody({ bt }: { bt: Backtest }) {
  const days = bt.regimes.map((r) => r.days);
  return (
    <>
      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        <TrancheCard bt={bt} tranche="safe" />
        <TrancheCard bt={bt} tranche="boost" />
      </div>

      <p
        className="mt-4 flex items-start gap-2.5 rounded-[12px] border-[1.5px] border-dashed border-ink-3 px-4 py-3 text-[13.5px] leading-snug text-ink-3"
        data-part="token-boost"
        aria-disabled="true"
      >
        <Lock size={15} className="mt-0.5 shrink-0" aria-hidden />
        <span>{EARN_COPY.token}</span>
      </p>

      <div className="mt-4 max-w-[92ch] space-y-2 text-[13.5px] leading-relaxed text-ink-2">
        <p data-part="backtest-disclaimer" className="font-medium text-ink">
          {EARN_COPY.disclaimer}
        </p>
        <p data-part="backtest-basis">{EARN_COPY.backtestBasis}</p>
        <p data-part="withdrawals">{EARN_COPY.withdrawals}</p>
        <p className="text-[12.5px] text-ink-3">
          Backtest est.: full 2025 at launch pace (about 5 covers a day), honest buyers, from pool rent charged to a $20k book
          to before pool rent. Range: the launch-pace runs (full 2025 and Jan 2023 – Oct 2026) before pool rent, honest buyers
          to fast bots.{" "}
          <a href="/yield/backtest.json" className="mono underline decoration-ink/30 underline-offset-2 hover:decoration-orange">
            backtest data
          </a>
        </p>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <Calculator bt={bt} />
        </div>
        <div className="lg:col-span-5">
          <HowTheSplitWorks />
        </div>
      </div>

      <RegimeChips bt={bt} minDays={Math.min(...days)} maxDays={Math.max(...days)} />
      <HouseBook />
      <Caveats />
    </>
  );
}

function SheetRow({ label, sub, value, tone }: { label: string; sub?: string; value: ReactNode; tone?: "red" }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-ink/15 py-2.5">
      <dt className="min-w-0">
        <span className="label">{label}</span>
        {sub && <span className="mt-0.5 block text-[12px] leading-snug text-ink-3">{sub}</span>}
      </dt>
      <dd className={`mono shrink-0 text-right text-[15px] font-bold ${tone === "red" ? "text-red" : "text-ink"}`}>{value}</dd>
    </div>
  );
}

function TrancheCard({ bt, tranche }: { bt: Backtest; tranche: Tranche }) {
  const f = trancheFigures(bt, tranche);
  const stress = estimateYear(bt, { amount: STRESS_EXAMPLE_USD, tranche, scenario: "stress" });
  const safe = tranche === "safe";
  const worst = f.worstWindow;
  return (
    <Card className="flex flex-col p-5 sm:p-6" part={`tranche-${tranche}`} labelledBy={`tranche-${tranche}-name`}>
      <div className="px-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`tranche-${tranche}-name`} className="font-display text-[30px] font-bold leading-none">
            {safe ? "Safe" : "Boost"}
          </h3>
          {safe ? <span className="badge">Senior · paid first</span> : <span className="badge badge-orange">Junior · first loss</span>}
        </div>
        <p className="mt-3 text-[15px] leading-snug text-ink" data-part="tranche-copy">
          {safe ? EARN_COPY.safe : EARN_COPY.boost}
        </p>

        <div
          className="mt-5 flex items-end justify-between gap-3 rounded-[10px] border-[1.5px] border-ink px-3 py-3"
          style={safe ? undefined : { background: "repeating-linear-gradient(-45deg, var(--hatch) 0 6px, transparent 6px 12px)" }}
        >
          <span className="label">Backtest est.</span>
          <span className="mono text-[24px] font-bold leading-none sm:text-[28px]" data-part="tranche-headline">
            {fmtApproxYearly(f.headline)}
          </span>
        </div>
        {/* The calculator's Stress answer for the worked example, beside the headline rather than a click away. */}
        <p className="mono mt-2 text-[12px] leading-snug text-ink-2" data-part="tranche-stress">
          Stress (fast bots): <b className={stress.lowUsd < 0 ? "text-red" : "text-ink"}>{fmtEstimateRange(stress)}</b> in a year on{" "}
          {fmtUsd(stress.amount, 0)}
        </p>

        <dl className="mt-3">
          <SheetRow label="Range" sub="honest buyers to fast bots" value={fmtYearlyRange(f.range)} />
          <SheetRow
            label={safe ? "Worst test window" : "Worst honest window"}
            sub={worst.regime}
            value={fmtSignedPct(worst.pct)}
            tone={worst.pct < 0 ? "red" : undefined}
          />
          <SheetRow label="Max loss" sub={safe ? "only after Boost is at zero" : "first to lose"} value="Your deposit" />
        </dl>
      </div>

      <div className="mt-auto px-3 pt-4">
        <button type="button" className="key key-outline w-full py-3 text-[14px]" disabled title="Tranche deposits are not open yet">
          Deposit (devnet)
        </button>
        <p className="mono mt-2 text-[11px] leading-snug text-ink-3">Not open yet: tranche deposits are switched off in this beta.</p>
      </div>
    </Card>
  );
}

function Calculator({ bt }: { bt: Backtest }) {
  const [amount, setAmount] = useState(STRESS_EXAMPLE_USD);
  const [tranche, setTranche] = useState<Tranche>("safe");
  const [scenario, setScenario] = useState<Scenario>("typical");
  const est = useMemo(() => estimateYear(bt, { amount, tranche, scenario, view: DEVNET_VIEW }), [bt, amount, tranche, scenario]);
  const f = useMemo(() => trancheFigures(bt, tranche), [bt, tranche]);
  const safe = tranche === "safe";
  const shown = clampAmount(amount);

  return (
    <Card className="h-full p-5 sm:p-6" part="calculator" labelledBy="calc-title">
      <div className="px-3">
        <span className="label">Calculator</span>
        <h3 id="calc-title" className="font-display mt-1 text-[22px] font-bold leading-tight">
          A year in the backtest
        </h3>

        <div className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label htmlFor="calc-amount" className="label">
              Amount
            </label>
            <div className="flex items-center gap-2">
              <span className="mono text-[13px] text-ink-2">$</span>
              <input
                id="calc-amount"
                type="number"
                inputMode="numeric"
                min={AMOUNT_MIN}
                max={AMOUNT_MAX}
                step={10}
                value={Number.isFinite(amount) ? amount : ""}
                onChange={(e) => setAmount(e.target.value === "" ? Number.NaN : Number(e.target.value))}
                onBlur={() => setAmount(clampAmount(amount))}
                className="mono w-[7.5rem] rounded-[10px] border-[1.5px] border-ink bg-bone px-3 py-2 text-right text-[15px] font-bold text-ink"
              />
              <span className="mono text-[13px] text-ink-2">USDC</span>
            </div>
          </div>
          <input
            type="range"
            aria-label="Amount in USDC"
            min={AMOUNT_MIN}
            max={AMOUNT_MAX}
            step={10}
            value={shown}
            onChange={(e) => setAmount(Number(e.target.value))}
            className="mt-3 w-full accent-orange"
          />
          <div className="mono flex justify-between text-[11px] text-ink-3">
            <span>{fmtUsd(AMOUNT_MIN, 0)}</span>
            <span>{fmtUsd(AMOUNT_MAX, 0)}</span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <span className="label block">Tranche</span>
            <Pills label="Tranche" options={TRANCHES} value={tranche} onChange={setTranche} className="mt-2" />
          </div>
          <div>
            <span className="label block">Scenario</span>
            <Pills label="Scenario" options={SCENARIOS} value={scenario} onChange={setScenario} className="mt-2" />
          </div>
        </div>
        <div className="mt-4" title={EARN_COPY.token}>
          <span className="label">Lock</span>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Pills label="Lock" options={LOCKS} value="none" onChange={() => undefined} disabled />
            <span className="mono text-[11.5px] text-ink-3">{EARN_COPY.tokenNotLive}</span>
          </div>
        </div>
        <p className="mt-3 text-[12.5px] leading-snug text-ink-3">
          {scenario === "typical"
            ? "Typical: honest buyers at launch pace, about 5 covers a day."
            : "Stress: fast bots with 1-minute perfect foresight on every pool, an upper bound."}
        </p>

        <dl className="mt-4" data-part="calc-out">
          <div className="border-t border-ink/15 py-3">
            <dt className="label">Estimated USDC in 12 months</dt>
            <dd className={`mono mt-1.5 text-[26px] font-bold leading-none ${est.lowUsd < 0 ? "text-red" : "text-ink"}`} data-part="calc-estimate">
              {fmtEstimateRange(est)}
            </dd>
            <dd className="mt-1.5 text-[12.5px] leading-snug text-ink-2" data-part="calc-basis">
              in a year (backtest estimate), before pool rent · {fmtSignedPct(est.lowPct)} to {fmtSignedPct(est.highPct)} on{" "}
              {fmtUsd(est.amount, 0)}
            </dd>
          </div>
          <div className="border-t border-ink/15 py-3">
            <dt className="label">Max loss</dt>
            <dd className="mt-1 text-[14px] leading-snug text-ink" data-part="calc-max-loss">
              {safe ? EARN_COPY.maxLossSafe : EARN_COPY.maxLossBoost}
            </dd>
          </div>
          <div className="border-t border-ink/15 py-3">
            <dt className="label">Backtest worst case</dt>
            <dd className="mt-1 text-[14px] leading-snug text-ink" data-part="calc-worst">
              {safe ? (
                <>
                  <span className="mono font-bold">{fmtSignedPct(f.worstWindow.pct)}</span> in its worst test window ({f.worstWindow.regime})
                </>
              ) : (
                <>
                  <span className="mono font-bold text-red">{fmtSignedPct(f.worstWindow.pct)}</span> ({f.worstWindow.regime}, honest buyers) or{" "}
                  <span className="mono font-bold text-red">{fmtSignedPct(f.worstBotWindow.pct, 0)}</span> under bots
                </>
              )}
            </dd>
          </div>
          <div className="border-t border-ink/15 pt-3">
            <dt className="label">Token boost</dt>
            <dd className="mt-1 text-[14px] text-ink-3" title={EARN_COPY.token}>
              {EARN_COPY.tokenNotLive}
            </dd>
          </div>
        </dl>
      </div>
    </Card>
  );
}

function HowTheSplitWorks() {
  const steps = [
    { title: "Premiums come in", body: `Safe is paid its coupon first: ${KAPPA_PCT} of its share of the income.` },
    { title: "Boost takes the rest", body: "Boost earns everything left and pays every claim on a touched pool." },
    { title: "Boost at zero? Safe pays", body: "Boost's later income repays Safe before Boost earns again." },
  ];
  return (
    <Card className="h-full p-5 sm:p-6" part="split" labelledBy="split-title">
      <div className="px-3">
        <span className="label">How the split works</span>
        <h3 id="split-title" className="font-display mt-1 text-[22px] font-bold leading-tight">
          Paid in order, lost in reverse
        </h3>
        <blockquote className="mt-4 border-l-4 border-orange pl-4 text-[15px] leading-snug text-ink" data-part="split-rule">
          {EARN_COPY.split}
        </blockquote>
        <ol className="mt-5 flex flex-col" aria-label="The split, step by step">
          {steps.map((s, i) => (
            <li key={s.title} className="flex flex-col items-stretch">
              {i > 0 && <ArrowDown size={18} className="mx-auto my-1.5 text-ink-3" aria-hidden />}
              <div className="flex items-start gap-3 rounded-[10px] border-[1.5px] border-ink bg-bone px-3 py-3">
                <span
                  className="mono flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-ink bg-orange text-[13px] font-bold text-ink"
                  aria-hidden
                >
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <div className="font-display text-[15px] font-bold leading-tight">{s.title}</div>
                  <div className="mt-0.5 text-[13px] leading-snug text-ink-2">{s.body}</div>
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}

const FLOWS: { value: Scenario; label: string }[] = [
  { value: "typical", label: "Honest buyers" },
  { value: "stress", label: "With bots" },
];

function RegimeChips({ bt, minDays, maxDays }: { bt: Backtest; minDays: number; maxDays: number }) {
  const [flow, setFlow] = useState<Scenario>("typical");
  const chips = regimeChips(bt, flow);
  const tone = (v: number) => (v < 0 ? "text-red" : "text-ink");
  return (
    // `window-returns`: /safety links here from its whole-book backtest line.
    <section id="window-returns" className="mt-10" aria-labelledby="regimes-title" data-part="regimes">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <span className="label">Backtest by market</span>
          <h3 id="regimes-title" className="font-display mt-1 text-[22px] font-bold leading-tight">
            {chips.length} markets, window returns
          </h3>
        </div>
        <Pills label="Buyer flow" options={FLOWS} value={flow} onChange={setFlow} />
      </div>
      <p className="mt-2 max-w-[80ch] text-[13px] leading-snug text-ink-2">
        Each test ran only as long as its market ({minDays}–{maxDays} days). These are returns over that window, not yearly
        rates. Medium demand (6 buyers an hour), $1k book, before pool rent.{" "}
        {flow === "stress" ? "With bots: a pre-touch bot with 1-minute perfect foresight plus a post-touch sniper." : ""}
      </p>
      <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {chips.map((c) => (
          <li key={c.key}>
            <div className="card h-full px-4 py-3" data-part="regime-chip">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-display text-[15px] font-bold leading-tight">{c.name}</span>
                <span className="mono shrink-0 text-[11px] text-ink-3">{c.days} days</span>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-3">
                {(["safe", "boost"] as const).map((t) => (
                  <div key={t}>
                    <dt className="label">{t === "safe" ? "Safe" : "Boost"}</dt>
                    <dd className={`mono mt-0.5 text-[17px] font-bold leading-none ${tone(c[t].meanPct)}`}>{fmtSignedPct(c[t].meanPct)}</dd>
                    <dd className="mono mt-1 text-[11px] text-ink-3">worst seed {fmtSignedPct(c[t].worstSeedPct)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The live house book: what the endpoint says, or "unavailable". Never a zero standing in for a failed read. */
function HouseBook() {
  const { data, error } = useSWR<YieldState>(YIELD_STATE_PATH, fetchYieldState, {
    refreshInterval: 60_000,
    revalidateOnFocus: false,
    errorRetryInterval: 30_000,
  });
  const state: HouseBookStatus = error ? "unavailable" : data ?? "loading";
  return <HouseBookView state={state} />;
}

export type HouseBookStatus = YieldState | "loading" | "unavailable";

export function HouseBookView({ state }: { state: HouseBookStatus }) {
  return (
    <Card className="mt-10 p-5 sm:p-6" part="house-book" labelledBy="house-book-title">
      <div className="px-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="label">Live house book</span>
          <span className="badge">Devnet</span>
        </div>
        <h3 id="house-book-title" className="font-display mt-1 text-[22px] font-bold leading-tight">
          The keeper&apos;s own capital, split Safe and Boost
        </h3>
        <p className="mt-2 max-w-[80ch] text-[13.5px] leading-snug text-ink-2">
          The keeper&apos;s devnet mUSDC is labelled ⅔ Safe and ⅓ Boost, and the real waterfall runs on every pool that settles.
          Read-only: no user money is in it. Epochs close at 6 PM CST.
        </p>
        {state === "loading" ? (
          <p className="mono mt-4 text-[13px] text-ink-2" data-part="house-book-loading">
            Reading the house book…
          </p>
        ) : state === "unavailable" ? (
          <div className="mt-4 rounded-[10px] border-[1.5px] border-dashed border-ink-3 px-4 py-3" data-part="house-book-unavailable">
            <div className="mono text-[20px] font-bold text-ink">unavailable</div>
            <p className="mt-1 text-[13px] leading-snug text-ink-2">
              The house book could not be read just now, so no figures are shown in its place.
            </p>
          </div>
        ) : (
          <HouseBookFigures s={state} />
        )}
      </div>
    </Card>
  );
}

const sharePrice = (v: number) => v.toFixed(4);

function HouseBookFigures({ s }: { s: YieldState }) {
  const figs: { label: string; value: string; sub?: string; part: string }[] = [
    { label: "Safe NAV", value: fmtUsd(s.safe.nav), sub: `share price ${sharePrice(s.safe.sharePrice)}`, part: "hb-safe" },
    { label: "Boost NAV", value: fmtUsd(s.boost.nav), sub: `share price ${sharePrice(s.boost.sharePrice)}`, part: "hb-boost" },
    { label: "Reserve", value: fmtUsd(s.reserve), sub: "first-loss reserve", part: "hb-reserve" },
    {
      label: "Capacity used",
      value: fmtPct(s.capacity.usedFrac * 100, 1),
      // Which seed figure it is: the open seed (/safety's figure), or a keeper's older at-cost one.
      sub: `${fmtUsd(s.capacity.deployedUsdc, 0)} ${s.capacity.basis === "open-seed" ? "seed in open pools" : "at cost until settled"}, of ${fmtUsd(s.capacity.capacityUsdc, 0)}`,
      part: "hb-capacity",
    },
  ];
  return (
    <div data-part="house-book-figures">
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 md:grid-cols-4">
        {figs.map((f) => (
          <div key={f.label} className="min-w-0" data-part={f.part}>
            <dt className="label">{f.label}</dt>
            <dd className="mono mt-1 text-[18px] font-bold leading-none text-ink">{f.value}</dd>
            {f.sub && <dd className="mono mt-1 text-[11px] text-ink-3">{f.sub}</dd>}
          </div>
        ))}
      </dl>
      {s.safeDebt > 0 && (
        <p className="mono mt-3 text-[12px] text-ink-2">Boost owes Safe {fmtUsd(s.safeDebt)} before it earns again.</p>
      )}

      <div className="mt-6">
        <span className="label">{s.epochs.length > 0 ? `Last ${s.epochs.length} epochs` : "Epochs"}</span>
        {s.epochs.length === 0 ? (
          <p className="mt-2 text-[13px] text-ink-2" data-part="house-book-no-epochs">
            No epoch has closed yet. The first closes {fmtEpochClose(s.nextCloseTs)}.
          </p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="mono w-full min-w-[30rem] text-left text-[12px]">
              <thead>
                <tr className="text-ink-3">
                  <th className="py-1.5 pr-3 font-medium">Close</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Income</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Claims</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Safe coupon</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Boost net</th>
                  <th className="py-1.5 font-medium">Memo</th>
                </tr>
              </thead>
              <tbody>
                {s.epochs.map((e) => (
                  <tr key={e.closeTs} className="border-t border-ink/15" data-part="hb-epoch">
                    <td className="py-1.5 pr-3 text-ink">{fmtEpochClose(e.closeTs)}</td>
                    <td className="py-1.5 pr-3 text-right text-ink">{fmtUsd(e.inc)}</td>
                    <td className="py-1.5 pr-3 text-right text-ink">{fmtUsd(e.owe)}</td>
                    <td className="py-1.5 pr-3 text-right text-ink">{fmtUsd(e.coupon)}</td>
                    <td className={`py-1.5 pr-3 text-right ${e.boostNet < 0 ? "text-red" : "text-ink"}`}>{fmtUsd(e.boostNet)}</td>
                    <td className="py-1.5">
                      {e.memoSig ? <TxLink href={solscanTx(e.memoSig)}>memo ↗</TxLink> : <span className="text-ink-3">pending</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Caveats() {
  return (
    <Card className="mt-4 p-5" crosshairs={false} part="yield-caveats">
      <span className="label">Read before you back a tranche</span>
      <ul className="mt-3 flex flex-col gap-2 text-[13px] leading-relaxed text-ink-2">
        <li>· Demand is assumed. Every figure scales with how many covers sell per dollar of book; launch pace is the default here.</li>
        <li>· Quotes today sit well above real touch rates, so margins will shrink once others sell the NO side.</li>
        <li>· The bot tests are perfect-foresight upper bounds on 1-minute bars, and Binance prices are not the Phoenix mark.</li>
        <li>· Pool rent is the largest single cost at small book sizes.</li>
        <li>· Not modelled: smart-contract risk (pm-AMM is unaudited and upgradeable), keeper key compromise, legal risk.</li>
      </ul>
    </Card>
  );
}
