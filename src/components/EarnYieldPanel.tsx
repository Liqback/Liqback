"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import useSWR from "swr";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import raw from "../../public/yield/backtest.json";
import { useAppMaybe } from "@/lib/app-context";
import { EARN_TRANCHE_DEPOSITS, solscanTx } from "@/lib/config";
import { fmtNum, fmtPct, fmtUsd } from "@/lib/format";
import { RISK } from "@/lib/risk/config";
import { TEST_FUNDS_LABEL } from "@/lib/test-funds";
import {
  AMOUNT_MIN,
  DEVNET_VIEW,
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
import {
  AMOUNT_CHIPS,
  EXAMPLE_AMOUNT,
  MAX_CHIP_TITLE,
  SAFE_FULL_FACE,
  SAFE_FULL_PICK,
  SOL_FEE_RESERVE,
  amountText,
  checkTrancheAmount,
  dropExtraDecimals,
  floorCents,
  fmtAmountUsd,
  fmtCents,
  fmtSharePct,
  parseAmount,
  safeIsFull,
  safeRoomFromState,
  shownMessage,
  trancheKeyLabel,
  trancheMax,
  trancheSharePct,
  type AmountMessage,
  type ParsedAmount,
} from "@/lib/yield/deposit-amount";
import { YIELD_STATE_PATH, fetchYieldState, fmtEpochClose } from "@/lib/yield/house-book";
import type { YieldState } from "@/lib/yield/state-types";
import { InfoTip } from "./InfoTip";
import { Card, Pills, TxLink } from "./ui";

/**
 * YIELD_SPEC §4.3 and §2.3, word for word. The 40% is KAPPA (tests hold the two together). The token row is
 * MASTER_DEV_HANDOFF §0: no token until after the hackathon results, and "Token boost: not live" is the
 * only token copy allowed anywhere (no ticker, nothing promised). The disclaimer's range starts at FTX
 * (Nov 2022), which the chips and the worst case cite (FINAL_SWEEP B10).
 */
export const EARN_COPY = {
  heading: "Earn Yield",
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
  /** DECLUTTER_SPEC §8.4, the Deposit key while EARN_TRANCHE_DEPOSITS is off. */
  depositsClosed: "Deposits are not open in this beta. You can still try an amount to see the estimate.",
  /**
   * DECLUTTER_SPEC §2.4 E6: the one line of the disclaimer left on the face. The full disclaimer, what the backtest
   * assumes and how withdrawals pay sit behind "How these numbers work".
   */
  faceLine: "Estimates from a backtest, not a promise. You can lose your deposit.",
} as const;

/**
 * The Stress scenario said as what it is (Dec 7, the owner: "Yes, add both"): a worst case, not a forecast, where a bot on
 * every pool knows the price a minute ahead (YIELD_SPEC §1.3: 1-minute perfect foresight plus a post-touch sniper). Each
 * tranche's line ends on that tranche's own max-loss sentence, word for word; tests hold the two together. The estimate
 * beside it is unchanged.
 */
export const STRESS_COPY = {
  safe: "Stress: a worst case, not a forecast. A bot on every pool knows the price a minute ahead. Safe ended every simulated run above principal.",
  boost: "Stress: a worst case, not a forecast. A bot on every pool knows the price a minute ahead. Boost was wiped in 15 of 16 year-long fast-bot tests.",
  regimes: "With bots: a worst case, not a forecast. A bot that knows the price a minute ahead buys before a touch, and a sniper buys right after it.",
} as const;

/** The line beside the form's Scenario select. */
export const scenarioLine = (scenario: Scenario, tranche: Tranche): string =>
  scenario === "typical" ? "Typical: honest buyers at launch pace, about 5 covers a day." : STRESS_COPY[tranche];

/**
 * Why the live house book's Boost share price is under $1 (checked Dec 7). The ledger books every pool the keeper settles,
 * with no sandbox filter (keeper/yield/epoch.ts `known`, `settle`), and a simulated wick pays every YES holder of a sandbox
 * pool from the keeper's seed (keeper/wick-guard.ts). At the first close (Dec 6, 116 pools) Boost took the loss first, and
 * of that day's settlements the public stats still list, most of the YES outcomes were sandbox pools.
 */
export const BOOST_PRICE_NOTE =
  "Boost's share price is under $1: this is test capital, and the book counts sandbox pools, where a simulated wick pays out on purpose.";

/** The note goes wherever Boost's share price shows under $1: the form's shares line and the house book. */
export const boostPriceNote = (tranche: Tranche, price: number | null | undefined): string | null =>
  tranche === "boost" && typeof price === "number" && price < 1 ? BOOST_PRICE_NOTE : null;

/** A card's one-line blurb (§2.4 E3): the first sentence of its copy. The whole copy is under Details. */
export const firstSentence = (text: string): string => {
  // No regex lookbehind here: older Safari cannot parse one, and the whole page would fail to load.
  const end = text.indexOf(". ");
  return end < 0 ? text : text.slice(0, end + 1);
};

/** The house book's summary row (§2.4 E10): $43.2k, $21.6k, $0. The opened row shows every figure to the cent. */
export function fmtBookUsd(v: number): string {
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${v < 0 ? "−" : ""}$${(a / 1_000_000).toFixed(1)}M`;
  if (a >= 1_000) return `${v < 0 ? "−" : ""}$${(a / 1_000).toFixed(1)}k`;
  return fmtUsd(v, 0);
}

const BACKTEST = parseBacktest(raw);
/** The amount the cards' Stress line is worked on, and the preview's example before an amount is typed. */
const STRESS_EXAMPLE_USD = EXAMPLE_AMOUNT;
/** The preview follows the field after a short pause, not on every keystroke (§8.3). */
const PREVIEW_DEBOUNCE_MS = 150;
/** How long "Up to 2 decimals." stays after extra digits were dropped. */
const DECIMALS_NOTE_MS = 2500;

const TRANCHES: { value: Tranche; label: string }[] = [
  { value: "safe", label: "Safe" },
  { value: "boost", label: "Boost" },
];
const SCENARIOS: { value: Scenario; label: string }[] = [
  { value: "typical", label: "Typical" },
  { value: "stress", label: "Stress" },
];
const trancheName = (t: Tranche) => (t === "safe" ? "Safe" : "Boost");

/** The live house book, as GET /api/yield/state gives it: one read shared by the form and the book's own card. */
export type HouseBookStatus = YieldState | "loading" | "unavailable";
function useHouseBook(): HouseBookStatus {
  const { data, error } = useSWR<YieldState>(YIELD_STATE_PATH, fetchYieldState, {
    refreshInterval: 60_000,
    revalidateOnFocus: false,
    errorRetryInterval: 30_000,
  });
  return error ? "unavailable" : data ?? "loading";
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * The Earn Yield panel (YIELD_SPEC §4, DECLUTTER_SPEC §2.4 and §8): Safe and Boost, the deposit form with its live
 * estimate, then the risks, the live devnet house book and window returns for nine markets, each one row until
 * opened. Every figure comes from `public/yield/backtest.json` or from GET /api/yield/state; nothing here is typed in.
 */
export function EarnYieldPanel() {
  return (
    <section aria-labelledby="earn-yield-panel" data-part="yield-panel" className="mt-3">
      {/* GUIDE_AND_TOUR_SPEC §3.7. The beta banner that sat above it said what the header's release pill says (E2). */}
      <p className="text-[13px] text-ink-2">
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
    <Card className="mt-6 p-5 sm:p-6" part="backtest-unavailable">
      <p className="text-[15px] text-ink sm:px-3">
        Backtest figures unavailable: the data file could not be read, so no estimate is shown.
      </p>
    </Card>
  );
}

function PanelBody({ bt }: { bt: Backtest }) {
  const days = bt.regimes.map((r) => r.days);
  const book = useHouseBook();
  const [tranche, setTranche] = useState<Tranche>("safe");
  const amountRef = useRef<HTMLInputElement>(null);
  // A card's Deposit key picks its tranche and takes the reader to the one form (§8.2).
  const pick = (t: Tranche) => {
    setTranche(t);
    const el = amountRef.current;
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  };
  // Safe with no room says so on its face, before anyone types an amount; its key then takes the reader to Boost.
  const safeFull = typeof book === "object" && safeIsFull(safeRoomFromState(book));
  return (
    <>
      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        <TrancheCard bt={bt} tranche="safe" onPick={pick} full={safeFull} />
        <TrancheCard bt={bt} tranche="boost" onPick={pick} />
      </div>

      <div className="mt-5">
        <DepositForm bt={bt} tranche={tranche} onTranche={setTranche} book={book} amountRef={amountRef} />
      </div>

      {/* §2.4 E9–E11: one row each until opened. Their words are in the page while closed. */}
      <div className="mt-5 flex flex-col gap-3">
        <Caveats />
        <HouseBookView state={book} />
        <RegimeChips bt={bt} minDays={Math.min(...days)} maxDays={Math.max(...days)} />
      </div>
    </>
  );
}

/**
 * A row that opens (§2.4): a summary line with a chevron, the rest under it. A plain <details>, so what it holds
 * is in the page (and found by search and screen readers) while it is closed.
 */
function Accordion({
  part,
  summary,
  children,
  detailsRef,
}: {
  part: string;
  summary: ReactNode;
  children: ReactNode;
  detailsRef?: RefObject<HTMLDetailsElement | null>;
}) {
  return (
    <details ref={detailsRef} className="group rounded-[12px] border-[1.5px] border-ink bg-card" data-part={part}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-[10px] px-5 py-4 sm:px-6 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">{summary}</span>
        <ChevronDown size={20} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t-[1.5px] border-ink px-5 pb-6 pt-5 sm:px-6">{children}</div>
    </details>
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

function TrancheCard({ bt, tranche, onPick, full = false }: { bt: Backtest; tranche: Tranche; onPick: (t: Tranche) => void; full?: boolean }) {
  const f = trancheFigures(bt, tranche);
  const stress = estimateYear(bt, { amount: STRESS_EXAMPLE_USD, tranche, scenario: "stress" });
  const safe = tranche === "safe";
  const worst = f.worstWindow;
  const copy = safe ? EARN_COPY.safe : EARN_COPY.boost;
  return (
    <Card className="flex flex-col p-5 sm:p-6" part={`tranche-${tranche}`} labelledBy={`tranche-${tranche}-name`}>
      <div className="sm:px-3">
        {/* §2.4 E4: both cards weigh the same. No orange badge and no hatch; each card's one orange thing is its key. */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`tranche-${tranche}-name`} className="font-display text-[30px] font-bold leading-none">
            {trancheName(tranche)}
          </h3>
          <span className="badge">{safe ? "Senior · paid first" : "Junior · first loss"}</span>
        </div>
        <p className="mt-3 text-[15px] leading-snug text-ink" data-part="tranche-line">
          {firstSentence(copy)}
        </p>
        {full && (
          <p className="mono mt-2 text-[13px] font-bold text-ink" data-part="tranche-full">
            {SAFE_FULL_FACE}
          </p>
        )}

        <div className="mt-4 flex items-end justify-between gap-3 rounded-[10px] border-[1.5px] border-ink px-3 py-3" data-part="tranche-estimate">
          <span className="label">Backtest est.</span>
          <span className="mono text-[24px] font-bold leading-none sm:text-[28px]" data-part="tranche-headline">
            {fmtApproxYearly(f.headline)}
          </span>
        </div>
        {/* Max loss sits beside the upside, on the face (GUIDE §4). */}
        <dl className="mt-2">
          <SheetRow label="Max loss" sub={safe ? "only after Boost is at zero" : "first to lose"} value="Your deposit" />
        </dl>

        {/* §2.4 E3: the rest of the card, one tap away. */}
        <details className="group border-t border-ink/15" data-part="tranche-details">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 py-2.5 text-[13px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
            Details
            <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <p className="text-[14px] leading-snug text-ink" data-part="tranche-copy">
            {copy}
          </p>
          <p className="mono mt-3 text-[12px] leading-snug text-ink-2" data-part="tranche-stress">
            Stress (fast bots, worst seed to mean): <b className={stress.lowUsd < 0 ? "text-red" : "text-ink"}>{fmtEstimateRange(stress)}</b> in a year on{" "}
            {fmtUsd(stress.amount, 0)}
          </p>
          <dl className="mt-2">
            <SheetRow label="Range" sub="honest buyers to fast bots" value={fmtYearlyRange(f.range)} />
            <SheetRow
              label={safe ? "Worst test window" : "Worst honest window"}
              sub={worst.regime}
              value={fmtSignedPct(worst.pct)}
              tone={worst.pct < 0 ? "red" : undefined}
            />
          </dl>
        </details>
      </div>

      <div className="mt-auto pt-4 sm:px-3">
        {/* Not a deposit: it picks this tranche in the form below and moves there (§8.2). The orange primary
            key, the same as "Try it now" and "Activate Liqback"; always live, so it has no disabled or busy look.
            A full Safe's key is the outline one and picks Boost instead: a deposit in Safe would go nowhere. */}
        {full ? (
          <button type="button" className="key key-outline w-full py-3 text-[14px]" onClick={() => onPick("boost")} data-part="tranche-pick" data-full="true">
            {SAFE_FULL_PICK}
          </button>
        ) : (
          <button type="button" className="key key-primary w-full py-3 text-[14px]" onClick={() => onPick(tranche)} data-part="tranche-pick">
            Deposit in {trancheName(tranche)}
          </button>
        )}
      </div>
    </Card>
  );
}

/**
 * The one deposit form for Safe and Boost (DECLUTTER_SPEC §8.2–8.4): a text field that keeps what was typed,
 * optional quick amounts, Max, the tranche, a live estimate and one message at a time. The Deposit key
 * stays disabled while EARN_TRANCHE_DEPOSITS is off; nothing here sends anything.
 */
function DepositForm({
  bt,
  tranche,
  onTranche,
  book,
  amountRef,
}: {
  bt: Backtest;
  tranche: Tranche;
  onTranche: (t: Tranche) => void;
  book: HouseBookStatus;
  amountRef: RefObject<HTMLInputElement | null>;
}) {
  const app = useAppMaybe();
  const balances = app?.burner.balances ?? null;
  const balanceUsdc = balances ? balances.usdc : null;
  const balanceSol = balances ? balances.sol : null;
  const state = typeof book === "object" ? book : null;
  const room = state ? safeRoomFromState(state) : null;

  const field = useAmountField();
  const { typed, parsed, fill } = field;
  const [scenario, setScenario] = useState<Scenario>("typical");

  const check = checkTrancheAmount({ parsed, tranche, balanceUsdc, balanceSol, safeRoomUsdc: room });
  const message = shownMessage(check, field.touched);
  const isError = message?.tone === "error";
  const max = trancheMax({ tranche, balanceUsdc, safeRoomUsdc: room });
  const open = EARN_TRANCHE_DEPOSITS;
  const safe = tranche === "safe";

  const usable = typed.kind === "number" && typed.value >= AMOUNT_MIN ? typed.value : null;
  const previewAmount = useDebounced(usable, PREVIEW_DEBOUNCE_MS);
  const example = previewAmount == null;
  const amount = previewAmount ?? EXAMPLE_AMOUNT;
  const est = useMemo(() => estimateYear(bt, { amount, tranche, scenario, view: DEVNET_VIEW }), [bt, amount, tranche, scenario]);

  type ChipValue = number | "max" | "none";
  // Said on hover and to a screen reader even while the chip is shut (a disabled key's title alone often isn't shown).
  const maxTitle =
    max == null
      ? safe && balanceUsdc != null
        ? "Safe's room has not been read yet"
        : "The wallet's balance has not been read yet"
      : safe
        ? MAX_CHIP_TITLE
        : "Your balance";
  const chipOptions: { value: ChipValue; label: string; disabled?: boolean; title?: string; description?: string }[] = [
    ...AMOUNT_CHIPS.map((c) => {
      const over = balanceUsdc != null && c > balanceUsdc;
      return { value: c as ChipValue, label: `$${c}`, disabled: over, title: over ? "More than your balance" : undefined };
    }),
    {
      value: "max",
      label: "Max",
      disabled: max == null || max <= 0,
      title: maxTitle,
      description: maxTitle,
    },
  ];
  const chipValue: ChipValue =
    typed.kind !== "number" ? "none" : max != null && typed.value === max ? "max" : (AMOUNT_CHIPS as readonly number[]).includes(typed.value) ? typed.value : "none";

  const fee = `keep ${SOL_FEE_RESERVE} SOL for fees`;
  const hint = balanceUsdc != null ? `Wallet: ${fmtCents(floorCents(balanceUsdc))} mUSDC · Min $${AMOUNT_MIN} · ${fee}` : `Min $${AMOUNT_MIN} · ${fee}`;
  const share = state ? trancheSharePct(amount, state[tranche].nav) : null;
  const price = state?.[tranche].sharePrice;
  const priceNote = boostPriceNote(tranche, price);
  const showRoom = safe && room != null && room < 5 * amount;

  return (
    <Card className="h-full p-5 sm:p-6" part="deposit-form" labelledBy="deposit-title">
      <div className="sm:px-3">
        <span className="label">Deposit</span>
        <h3 id="deposit-title" className="font-display mt-1 text-[22px] font-bold leading-tight">
          Any amount from ${AMOUNT_MIN}
        </h3>

        <div className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="min-w-0 flex-1 basis-[15rem]">
            <label htmlFor="deposit-amount" className="label block">
              Amount
            </label>
            <AmountInput id="deposit-amount" part="deposit" describedBy="deposit-hint" placeholder="e.g. 1,000" field={field} error={isError} inputRef={amountRef} />
          </div>
          <div>
            <span className="label block">Tranche</span>
            <Pills label="Tranche" options={TRANCHES} value={tranche} onChange={onTranche} className="mt-2" />
          </div>
        </div>

        <Pills label="Amount shortcuts" options={chipOptions} value={chipValue} onChange={(v) => (v === "max" ? max != null && fill(max) : typeof v === "number" && fill(v))} className="mt-3" />

        <AmountLine
          id="deposit-hint"
          message={message}
          hint={hint}
          alert={field.submitted}
          onUseMax={max != null && max > 0 ? () => fill(max) : undefined}
          onSwitchBoost={() => onTranche("boost")}
        />

        <dl className="mt-4 border-t border-ink/15 pt-3" data-part="deposit-preview" data-example={example ? "true" : undefined}>
          <div>
            <dt className="label">{example ? `Example: ${fmtUsd(EXAMPLE_AMOUNT, 0)} in ${trancheName(tranche)}` : `${fmtAmountUsd(amount)} in ${trancheName(tranche)}`}</dt>
            <dd className={`mt-1.5 text-[15px] leading-snug ${example ? "text-ink-2" : "text-ink"}`} data-part="deposit-estimate">
              Est.{" "}
              <b className={`mono text-[22px] ${est.lowUsd < 0 ? "text-red" : example ? "text-ink-2" : "text-ink"}`} data-part="calc-estimate">
                {fmtEstimateRange(est)}
              </b>{" "}
              in 12 months (backtest, before pool rent)
            </dd>
          </div>
          <div className="mt-3">
            <dt className="label">Max loss</dt>
            <dd className="mt-1 text-[14px] leading-snug text-ink" data-part="calc-max-loss">
              {safe ? EARN_COPY.maxLossSafe : EARN_COPY.maxLossBoost}
            </dd>
          </div>
        </dl>
        {/* Detail lines with no term of their own, so under the list rather than in it (a <dl> holds terms and their values). */}
        <div className="mono mt-3 flex flex-col gap-1 text-[12.5px] leading-snug text-ink-2">
          {share != null && <span data-part="deposit-share">Your share of {trancheName(tranche)}: {fmtSharePct(share)}</span>}
          {typeof price === "number" && price > 0 && (
            <span data-part="deposit-shares">
              You&apos;d get {fmtNum(amount / price, 2)} shares at ${price.toFixed(4)}
            </span>
          )}
          {typeof price === "number" && price > 0 && priceNote && <span data-part="deposit-price-note">{priceNote}</span>}
          <span data-part="deposit-start">
            Starts at the next close · {state ? fmtEpochClose(state.nextCloseTs) : "6 PM CST"}
          </span>
          {showRoom && <span data-part="deposit-room">Room in Safe right now: ${fmtCents(room)}</span>}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-2">
          <select
              aria-label="Scenario"
              value={scenario}
              onChange={(e) => setScenario(e.target.value as Scenario)}
              className="min-h-[44px] cursor-pointer rounded-md border border-ink/30 bg-card px-2 py-1 text-[12.5px] font-semibold text-ink lg:min-h-0"
              data-part="deposit-scenario"
            >
              {SCENARIOS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
          </select>
          <span data-part="deposit-scenario-line">{scenarioLine(scenario, tranche)}</span>
        </div>

        <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
          <NumbersTip />
          <SplitTip />
        </p>

        <div className="mt-5">
          <button type="button" className="key key-primary w-full py-3 text-[14px]" disabled={!(open && check.ok)} data-part="deposit-key">
            {trancheKeyLabel(typed, open)}
          </button>
          {!open && (
            <p className="mt-2 text-[12.5px] leading-snug text-ink-2" data-part="deposit-closed-note">
              {EARN_COPY.depositsClosed}
            </p>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-ink/15 pt-3 text-[12.5px] leading-snug">
          <p className="text-ink-2" data-part="estimates-line">
            {EARN_COPY.faceLine}
          </p>
          {/* MASTER_DEV_HANDOFF §0: these words only, muted, and no info tap: its longer sentence talks of a reward (§2.4 E5). */}
          <p className="text-ink-3" data-part="token-boost" aria-disabled="true">
            {EARN_COPY.token}
          </p>
        </div>
      </div>
    </Card>
  );
}

/** §2.4 E6: everything the three paragraphs under the cards said, one tap away, with the data file anyone can check. */
function NumbersTip() {
  return (
    <InfoTip topic="how these numbers work" title="How these numbers work" label="How these numbers work" part="numbers-tip">
      <span className="font-medium text-ink" data-part="backtest-disclaimer">
        {EARN_COPY.disclaimer}
      </span>
      <span data-part="backtest-basis">{EARN_COPY.backtestBasis}</span>
      <span data-part="withdrawals">{EARN_COPY.withdrawals}</span>
      <span data-part="backtest-method">
        Backtest est.: full 2025 at launch pace (about 5 covers a day), honest buyers, from pool rent charged to a $20k book to
        before pool rent. Range: the launch-pace runs (full 2025 and Jan 2023 – Oct 2026) before pool rent, honest buyers to fast
        bots.{" "}
        <a href="/yield/backtest.json" className="mono underline decoration-ink/30 underline-offset-2 hover:decoration-orange">
          backtest data
        </a>
      </span>
    </InfoTip>
  );
}

/** §2.4 E8: how the split works, one tap away, and the guide's longer walk-through. */
function SplitTip() {
  return (
    <InfoTip topic="how Safe and Boost share" title="How Safe and Boost share" label="How Safe and Boost share" part="split-tip">
      <span className="text-ink" data-part="split-rule">
        {EARN_COPY.split}
      </span>
      <span>
        <Link href="/guide#earn" className="font-semibold text-ink underline decoration-orange decoration-2 underline-offset-[3px]">
          How the tranches work →
        </Link>
      </span>
    </InfoTip>
  );
}

/**
 * The one line under an amount field (§8.4): the message that applies, or the plain hint. Its height is kept
 * so nothing jumps when a message comes or goes. Errors are ink with a red bar (red means an error); a wallet
 * waiting on funds is calm ink. role="status", and "alert" for an error once the form was sent.
 */
export interface AmountField {
  text: string;
  /** The field as typed. */
  typed: ParsedAmount;
  /** As typed, flagged for a moment after digits past the second decimal were dropped. */
  parsed: ParsedAmount;
  /** Left once, or sent with Enter: the soft messages may show. */
  touched: boolean;
  /** Sent with Enter: an error is said aloud (role="alert"). */
  submitted: boolean;
  onChange: (value: string) => void;
  onBlur: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** A quick amount or Max: the field shows exactly that number. */
  fill: (v: number) => void;
}

/**
 * An amount field's text (DECLUTTER_SPEC §8.2, §8.4): kept as typed, never clamped or rounded. Digits past the
 * second decimal are dropped as they are typed, with "Up to 2 decimals." for a moment. Used by the Safe and Boost
 * form and by the direct pool deposit (§8.5).
 */
export function useAmountField(): AmountField {
  const [text, setText] = useState("");
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [decimalsNote, setDecimalsNote] = useState(false);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (noteTimer.current) clearTimeout(noteTimer.current);
  }, []);

  const typed = parseAmount(text);
  const parsed: ParsedAmount = typed.kind === "number" && decimalsNote ? { ...typed, extraDecimals: true } : typed;
  return {
    text,
    typed,
    parsed,
    touched: touched || submitted,
    submitted,
    onChange: (value) => {
      const kept = dropExtraDecimals(value);
      setText(kept ?? value);
      if (kept == null) return;
      setDecimalsNote(true);
      if (noteTimer.current) clearTimeout(noteTimer.current);
      noteTimer.current = setTimeout(() => setDecimalsNote(false), DECIMALS_NOTE_MS);
    },
    onBlur: () => setTouched(true),
    // Enter checks the amount (a disabled key cannot send the form): every message may show, and an error is said aloud.
    onKeyDown: (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      setTouched(true);
      setSubmitted(true);
    },
    fill: (v) => {
      setText(amountText(v));
      setTouched(true);
    },
  };
}

/** The amount box: `$` before, `mUSDC` after, a decimal keypad on a phone, a red border only on an error. */
export function AmountInput({
  id,
  part,
  describedBy,
  placeholder,
  field,
  error,
  inputRef,
}: {
  id: string;
  /** data-part prefix: `${part}-field` on the box, `${part}-amount` on the input. */
  part: string;
  describedBy: string;
  placeholder: string;
  field: AmountField;
  error: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div
      className={`mt-2 flex items-center gap-2 rounded-[10px] border-[1.5px] bg-bone px-3 ${error ? "border-red" : "border-ink"}`}
      data-part={`${part}-field`}
    >
      <span className="mono text-[15px] text-ink-2" aria-hidden>
        $
      </span>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-describedby={describedBy}
        aria-invalid={error || undefined}
        value={field.text}
        onChange={(e) => field.onChange(e.target.value)}
        onBlur={field.onBlur}
        onKeyDown={field.onKeyDown}
        className="mono min-w-0 flex-1 bg-transparent py-2.5 text-right text-[17px] font-bold text-ink placeholder:font-normal placeholder:text-ink-3"
        data-part={`${part}-amount`}
      />
      <span className="mono text-[12px] text-ink-2">mUSDC</span>
    </div>
  );
}

export function AmountLine({
  id,
  message,
  hint,
  alert,
  onUseMax,
  onSwitchBoost,
}: {
  id: string;
  message: AmountMessage | null;
  hint: string;
  alert: boolean;
  onUseMax?: () => void;
  onSwitchBoost?: () => void;
}) {
  const app = useAppMaybe();
  const error = message?.tone === "error";
  const link = "font-semibold text-ink underline decoration-orange decoration-2 underline-offset-[3px]";
  const funds = app?.funding;
  const sending = funds?.testFunds.phase === "sending";
  return (
    <div className="mt-2 min-h-[1.5rem]">
      <p
        id={id}
        role={alert && error ? "alert" : "status"}
        className={`text-[12.5px] leading-snug ${message ? (error ? "border-l-2 border-red pl-2 text-ink" : "text-ink") : "text-ink-2"}`}
        data-part="amount-line"
        data-issue={message?.issue}
      >
        {message ? message.text : hint}
        {message?.action === "use-max" && onUseMax && (
          <>
            {" "}
            <button type="button" className={link} onClick={onUseMax} data-part="use-max">
              Use max
            </button>
          </>
        )}
        {message?.action === "switch-boost" && onSwitchBoost && (
          <>
            {" "}
            <button type="button" className={link} onClick={onSwitchBoost} data-part="switch-boost">
              Switch to Boost
            </button>
          </>
        )}
      </p>
      {/* No mUSDC yet: the way to some is Liqback's own test funds, the same claim the cover card offers. */}
      {message?.action === "get-test-funds" && funds && (
        <div className="mt-2">
          <button
            type="button"
            className="key key-outline px-3 py-2 text-[13px]"
            onClick={funds.getTestFunds}
            disabled={sending}
            aria-busy={sending}
            data-part="get-test-funds"
          >
            {sending ? "Getting test funds…" : TEST_FUNDS_LABEL}
          </button>
          {funds.testFunds.phase === "refused" && funds.testFunds.error && (
            <p role="status" className="mt-1.5 text-[12px] leading-snug text-ink-2" data-part="test-funds-refused">
              {funds.testFunds.error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const FLOWS: { value: Scenario; label: string }[] = [
  { value: "typical", label: "Honest buyers" },
  { value: "stress", label: "With bots" },
];

/** /safety's whole-book line links here (EARN_WINDOW_RETURNS); the row opens when the address asks for it. */
const WINDOW_RETURNS_HASH = "#window-returns";

function RegimeChips({ bt, minDays, maxDays }: { bt: Backtest; minDays: number; maxDays: number }) {
  const [flow, setFlow] = useState<Scenario>("typical");
  const chips = regimeChips(bt, flow);
  const tone = (v: number) => (v < 0 ? "text-red" : "text-ink");
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const openIfAsked = () => {
      const d = details.current;
      if (!d || window.location.hash !== WINDOW_RETURNS_HASH) return;
      d.open = true;
      d.scrollIntoView({ block: "start" });
    };
    openIfAsked();
    window.addEventListener("hashchange", openIfAsked);
    return () => window.removeEventListener("hashchange", openIfAsked);
  }, []);
  return (
    // `window-returns`: /safety links here from its whole-book backtest line.
    <section id="window-returns" className="scroll-mt-24" aria-labelledby="regimes-title" data-part="regimes">
      <Accordion
        part="regimes-row"
        detailsRef={details}
        summary={
          <>
            <h3 id="regimes-title" className="font-display text-[17px] font-bold leading-snug sm:text-[19px]">
              See the {chips.length} backtests
            </h3>
            <span className="mt-0.5 block text-[13px] text-ink-2">Window returns for {chips.length} markets, Safe and Boost</span>
          </>
        }
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <span className="label">Backtest by market</span>
          <Pills label="Buyer flow" options={FLOWS} value={flow} onChange={setFlow} />
        </div>
        <p className="mt-2 max-w-[80ch] text-[13px] leading-snug text-ink-2">
          Each test ran only as long as its market ({minDays}–{maxDays} days). These are returns over that window, not yearly
          rates. Medium demand (6 buyers an hour), $1k book, before pool rent.{" "}
          {flow === "stress" ? STRESS_COPY.regimes : ""}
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
      </Accordion>
    </section>
  );
}

/** The summary row's words: the three balances, or what stands in their place. Never a zero for a failed read. */
export function houseBookSummary(state: HouseBookStatus): string {
  if (state === "loading") return "reading…";
  if (state === "unavailable") return "unavailable";
  return `Safe ${fmtBookUsd(state.safe.nav)} · Boost ${fmtBookUsd(state.boost.nav)} · reserve ${fmtBookUsd(state.reserve)}`;
}

/**
 * The live house book (§2.4 E10): one row, "House book (test capital): Safe $43.2k · Boost $21.6k · reserve $0",
 * that opens to the four figures and the epochs. What the endpoint says, or "unavailable"; never a stand-in zero.
 */
export function HouseBookView({ state }: { state: HouseBookStatus }) {
  const settled = state === "loading" ? "loading" : state === "unavailable" ? "unavailable" : "figures";
  return (
    <Accordion
      part="house-book"
      summary={
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5" data-state={settled}>
          <h3 id="house-book-title" className="font-display text-[17px] font-bold leading-snug sm:text-[19px]">
            House book (test capital):
          </h3>
          <span className="mono text-[14px] font-bold text-ink" data-part="house-book-summary">
            {houseBookSummary(state)}
          </span>
        </span>
      }
    >
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="label">Live house book</span>
          <span className="badge">Devnet</span>
        </div>
        <p className="mt-2 font-display text-[17px] font-bold leading-tight">The keeper&apos;s own capital, split Safe and Boost</p>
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
    </Accordion>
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
      {/* Under the figures, full width: a phone's two-column grid has no room for a sentence in one cell. */}
      {boostPriceNote("boost", s.boost.sharePrice) && (
        <p className="mt-3 max-w-[80ch] text-[12.5px] leading-snug text-ink-2" data-part="hb-boost-price-note">
          {BOOST_PRICE_NOTE}
        </p>
      )}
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

/** §2.4 E11: the risks, one row next to the form, the five lines word for word once opened. */
function Caveats() {
  return (
    <Accordion
      part="yield-caveats"
      summary={
        <>
          <h3 className="font-display text-[17px] font-bold leading-snug sm:text-[19px]">Risks</h3>
          <span className="mt-0.5 block text-[13px] text-ink-2">Read before you back a tranche</span>
        </>
      }
    >
      <ul className="flex flex-col gap-2 text-[13px] leading-relaxed text-ink-2">
        <li>· Demand is assumed. Every figure scales with how many covers sell per dollar of book; launch pace is the default here.</li>
        <li>· Quotes today sit well above real touch rates, so margins will shrink once others sell the NO side.</li>
        <li>· The bot tests are perfect-foresight upper bounds on 1-minute bars, and Binance prices are not the Phoenix mark.</li>
        <li>· Pool rent is the largest single cost at small book sizes.</li>
        <li>· Not modelled: smart-contract risk (pm-AMM is unaudited and upgradeable), keeper key compromise, legal risk.</li>
      </ul>
    </Accordion>
  );
}
