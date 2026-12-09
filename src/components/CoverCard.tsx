"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Zap } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { DECLUTTER_N2, DECLUTTER_V2, HOME_SIMPLE, PARAMETRIC_LINE, SETTLEMENT_LINE, solscanTx } from "@/lib/config";
import {
  adjustChanged,
  adjustLabel,
  adjustSummary,
  DEMO_SIDE_LABEL,
  ESTIMATE_WORD,
  PARAMETRIC_SHORT,
  sizeTipBody,
  TIPS,
  triggerSentence,
  triggerTip,
  UNDER_KEY_LINE,
  whyNotLines,
  youGetLabel,
  PAST_LIQ_TITLE,
} from "@/lib/cover-face";
import { retryableError } from "@/lib/engine/calm";
import { coverPaysLine, coverSizeLabel } from "@/lib/engine/cover-base";
import { poolClosedText } from "@/lib/engine/model-floor";
import { PAYOUT_LOCKED, STATUS_LABEL, policyBar } from "@/lib/engine/policy";
import { keeperWatchLine, POLICY_STEPS, policySteps, policyVenue, realPoolLine, WICK_TOOL_LABEL, WICK_TOOL_TITLE } from "@/lib/policy-face";
import { DURATIONS, DURATION_LABEL, MOVE_OPTIONS, type MovePct, type Trigger } from "@/lib/engine/strikes";
import { fmtClock, fmtCountdown, fmtPct, fmtPrice, fmtUsd, shortAddr, sideLabel } from "@/lib/format";
import { BREAKER_SANDBOX, cardChips, regimeChips, SANDBOX_HREF } from "@/lib/risk/breaker";
import { RISK, RISK_MODES } from "@/lib/risk/config";
import { modeDuration, SURGE_CARD_COPY } from "@/lib/risk/modes";
import { busySurchargeText } from "@/lib/risk/pricing";
import type { CoverPct, DurationPreset, PerpPosition, PolicyReceipt, RiskMode, Side } from "@/lib/types";
import type { CoverState } from "@/lib/use-cover";
import type { PolicyView } from "@/lib/use-policy";
import { bringIntoView } from "@/lib/viewport";
import { AirbagLogo } from "./AirbagLogo";
import { CalmNotice } from "./CalmNotice";
import { CashOutPanel } from "./CashOutPanel";
import { FundingNotice } from "./FundingNotice";
import { FUND_FIRST_LABEL, fundsFirst, fundsFirstLine } from "@/lib/funding";
import { fullUntilLabel } from "@/lib/engine/pool-full";
import { soldBackLine } from "@/lib/engine/sold-back";
import { InfoTip, TIP_LINK } from "./InfoTip";
import { PreviewCycle } from "./PreviewCycle";
import { RegimeChips } from "./RegimeChip";
import { WalletReconnect } from "./WalletReconnect";
import { TestFundsOffer } from "./TestFundsOffer";
import { Card, Pills, TxLink } from "./ui";
import { WickTool } from "./WickTool";

const COVER_OPTS: { value: CoverPct; label: string }[] = [
  { value: 50, label: "50%" },
  { value: 80, label: "80%" },
  { value: 100, label: "100%" },
];
const DURATION_OPTS = DURATIONS.map((d) => ({ value: d, label: DURATION_LABEL[d] }));
const RENEW_OPTS = [
  { value: 0, label: "Off" },
  { value: 3, label: "3 windows" },
  { value: 10, label: "10 windows" },
];

/** What the SANDBOX badge on a simulated position means, for a pointer that rests on it. */
export const SANDBOX_BADGE_NOTE =
  "A simulated position on a sandbox pool. The cover purchase and its settlement are real devnet transactions; the wick is simulated.";

/**
 * The one name of the key that buys cover, on every screen size (DECLUTTER_SPEC §4.5). "Arm" stays only as
 * the step name in Arm → Wick → Paid and in the status LIQBACK ARMED.
 */
export const ACTIVATE_LABEL = "Activate Liqback";
/** The key while the wallet is being given its test funds. */
export const GETTING_FUNDS = "Getting test funds…";
/** The key after the live pool priced above the estimate: the real price, and one more tap. */
export const acceptLabel = (price: string) => `Accept ${price} and activate`;

const STAGE_LABEL: Record<CoverState["stage"], string> = {
  idle: ACTIVATE_LABEL,
  opening: "Opening cover pool…",
  quoting: "Pricing on pm-AMM…",
  signing: "Arming…",
  confirming: "Confirming…",
};

interface Props {
  position: PerpPosition | null;
  cover: CoverState;
  duration: DurationPreset;
  onDuration: (d: DurationPreset) => void;
  coverPct: CoverPct;
  onCoverPct: (c: CoverPct) => void;
  trigger: Trigger;
  onTrigger: (t: Trigger) => void;
  /** Price-move triggers that sit safely before this position's liquidation line. */
  moveChoices: MovePct[];
  /** False when the liquidation line is missing or too far to price (or, in SURGE, under 4% away). */
  liqAvailable: boolean;
  /** RISK_MODES_V2: the live position's asset mode on /state (null: none published, or a simulated position). */
  mode?: RiskMode | null;
  /** Renewals left on the auto-renew plan (0 = off). */
  renewLeft: number;
  onRenew: (left: number) => void;
  /** Why auto-renew stopped by itself, if it did. */
  renewNote: string | null;
  policy: PolicyReceipt | null;
  policyView: PolicyView;
  onActivate: () => void;
  onSimulate: () => void;
  onReset: () => void;
  wickPlaying: boolean;
  /** FINAL_SWEEP J4: switch the card to the simulated position (the sandbox) while live cover is paused. */
  onSandbox?: () => void;
  /** The demo position's side, while the demo position is on screen and may be changed; null otherwise (§1.1 row 5). */
  demoSide?: Side | null;
  onDemoSide?: (s: Side) => void;
  /** Set (with `position` null) when the position on screen is on a venue cover is not sold on: said in place of a quote. */
  venueHold?: string | null;
  /**
   * Any position mode (src/config/any-position.ts): the basis-risk box, said right above Activate in either
   * layout. With it, the phone's quick bar is not offered: the key is reached past the box, not around it.
   */
  basisNote?: ReactNode;
}

/** FINAL_SWEEP J3: the sandbox's badge while it runs during a circuit breaker. */
export const SANDBOX_CRISIS_BADGE = "SANDBOX · runs during the circuit breaker · test mUSDC · simulated wick";
export const SANDBOX_PRICE_LINE = "Sandbox price (model, no live liquidity)";
export const PAUSED_BY_BREAKER = "Paused by circuit breaker";

/** In place of Activate when the position on the card is under the margin cover needs. */
export const USE_DEMO_LABEL = "Use the demo position instead";

/**
 * Adjust, open or closed, and whether the user has changed a choice in it: kept by the card, so it is still
 * as the user left it after a policy comes and goes. "(changed)" shows only after a change of the user's own.
 */
interface AdjustState {
  adjustOpen: boolean;
  onAdjustOpen: (open: boolean) => void;
  touched: boolean;
  onTouched: () => void;
}

export function CoverCard(p: Props) {
  const { keeperUnreachable, refreshKeeper } = useApp();
  // DECLUTTER_SPEC §1.1: closed on first load.
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const onTouched = useCallback(() => setTouched(true), []);
  return (
    <Card className="flex w-full flex-1 flex-col px-2 py-5 sm:p-7">
      {keeperUnreachable && (
        // The last good state stays on screen; this says it is not current, and asks again now on a tap.
        <CalmNotice
          title="The keeper is not answering right now."
          onRetry={refreshKeeper}
          retryLabel="Retry now"
          part="keeper-notice"
          className="mx-3 mb-5"
        >
          The page keeps its last state and asks again every 3 seconds. A new cover pool can only be opened once it answers.
        </CalmNotice>
      )}
      {p.policy ? <PolicyPanel {...p} policy={p.policy} /> : <QuotePanel {...p} adjustOpen={adjustOpen} onAdjustOpen={setAdjustOpen} touched={touched} onTouched={onTouched} />}
    </Card>
  );
}

function QuotePanel(p: Props & AdjustState) {
  const { position, cover, duration, coverPct, trigger } = p;
  const surge = p.mode === "SURGE";
  const surgeWhy = `Surge terms: the trigger must sit at least ${RISK_MODES.SURGE_MIN_STRIKE_PCT}% from the price right now.`;
  // SURGE sells live positions the 1-hour window only (spec §4.5): the others are shown, not offered.
  const durationOpts = DURATION_OPTS.map((o) =>
    surge && modeDuration(o.value, p.mode) !== o.value ? { ...o, disabled: true, title: "Surge terms: 1-hour cover only right now." } : o,
  );
  const { burner, keeper, keeperUnreachable, now, retryFunding, funding: fund } = useApp();
  // Funding is lazy: the first pick or tap here asks for test funds, not the page load (FINAL_SWEEP P2-3).
  const wantTo =
    <T,>(f: (v: T) => void) =>
    (v: T) => {
      fund.request();
      p.onTouched();
      f(v);
    };
  const onDuration = wantTo(p.onDuration);
  const onCoverPct = wantTo(p.onCoverPct);
  const onTrigger = wantTo(p.onTrigger);
  const onRenew = wantTo(p.onRenew);
  const q = cover.quote;
  // What one cover costs: under it, Liqback's test funds are on offer here and in the wallet menu.
  const setCoverCost = fund.setCoverCost;
  const premium = q?.premiumUsdc ?? null;
  useEffect(() => setCoverCost(premium), [setCoverCost, premium]);
  useEffect(() => () => setCoverCost(null), [setCoverCost]);
  // How old the on-chain pool read behind this quote is. The price itself re-computes every second.
  const readAge = cover.poolReadAt != null ? Math.max(0, now - cover.poolReadAt) : null;
  const move = trigger === "liq" ? null : trigger;
  const sign = position?.side === "short" ? "+" : "−";
  const triggerOpts: { value: Trigger; label: string; disabled?: boolean; title?: string }[] = [
    {
      value: "liq",
      label: "Liquidation",
      disabled: Boolean(position) && !p.liqAvailable,
      title:
        position && !p.liqAvailable
          ? surge && position.liqPrice != null
            ? surgeWhy
            : "This position's liquidation price is missing or too far away to price."
          : undefined,
    },
    ...MOVE_OPTIONS.map((m) => ({
      value: m as Trigger,
      label: `${sign}${m}%`,
      disabled: Boolean(position) && !p.moveChoices.includes(m),
      title:
        position && !p.moveChoices.includes(m)
          ? position.source !== "simulated" && m <= RISK.HALT_ZONE_PCT
            ? `Inside the ${RISK.HALT_ZONE_PCT}% zone near the price where live pools sell no cover: pick a wider trigger.`
            : surge && m < RISK_MODES.SURGE_MIN_STRIKE_PCT
              ? surgeWhy
              : PAST_LIQ_TITLE
          : undefined,
    })),
  ];
  const busy = cover.stage !== "idle";
  const funding = burner.status === "loading" || burner.status === "funding";
  // No test funds yet and nobody has asked, or the balance could not be read yet: Activate stays live, and its
  // tap reads the wallet and asks for test funds only if it is low.
  const needsFunds = burner.status === "unfunded" || burner.status === "unavailable";
  // The faucet refused (or funding failed): the reason and Liqback's own test funds sit right under the key, and
  // the key stays live (DECLUTTER_SPEC §4.6): its tap uses Liqback's backup when it is on offer, or retries funding.
  const noFunds = burner.status === "waiting" || burner.status === "error";
  const keeperDown = keeper != null && !keeper.configured;
  // Finding 6: a wallet that holds less than this cover costs sees why before any tap, and the one orange key
  // gets the test funds ("Get test funds to activate"); once funded it is "Activate Liqback" again.
  const usdcHeld = burner.balances?.usdc;
  const lowFunds = q != null && typeof usdcHeld === "number" && Number.isFinite(usdcHeld) && usdcHeld < q.premiumUsdc;
  const fallbackSending = fund.testFunds.phase === "sending" || fund.notice?.kind === "fallback-sending";
  const fundFirst = fundsFirst({
    lowFunds,
    unfunded: burner.status === "unfunded" || noFunds,
    busy: busy || funding,
    held: cover.tooSmall || cover.pausedByBreaker || keeperDown,
  });
  const fallbackSpent = fund.testFunds.phase === "refused" && !fund.testFunds.retryable;
  const fundTap = (fund.notice?.offerFallback || fund.testFunds.offer) && !fallbackSpent ? fund.getTestFunds : noFunds ? retryFunding : fund.request;
  // Finding 9: the asset is at its cap until its next pool closes; the key says until when, and waits.
  const full = cover.fullUntil != null && !busy;
  const blocked = busy || funding || !cover.insurable || !q || keeperDown || (fundFirst && fallbackSending) || full;
  const onActivate = fundFirst ? fundTap : needsFunds ? fund.request : noFunds ? (fund.notice?.offerFallback ? fund.getTestFunds : retryFunding) : p.onActivate;
  const quickBar = useQuickBar();
  const endsAt = cover.pool
    ? cover.pool.endTs
    : Math.floor(Date.now() / 1000) + { "5m": 300, "15m": 900, "1h": 3600, "24h": 86_400 }[duration];

  // ---- the pieces both layouts are made of (DECLUTTER_V2 only decides where each one sits) ----------
  const sandboxBadge = position?.source === "simulated" && (
    // The simulated position buys on a sandbox pool: said on the card before anything is bought.
    <span className="inline-flex items-center gap-1">
      <span className="badge badge-orange" data-part="sandbox-badge" title={SANDBOX_BADGE_NOTE}>
        Practice pool
      </span>
      <InfoTip topic="the practice pool" title="Practice pool" part="tip-practice-pool">
        <span>{SANDBOX_BADGE_NOTE}</span>
      </InfoTip>
    </span>
  );
  // DECLUTTER_SPEC B1/RR2: each asset's cover right now, said here whichever position is on screen (the
  // banner above the position is for this position's asset only). Nothing until the keeper's first answer.
  const assetChips = (keeper != null || keeperUnreachable) && (
    <RegimeChips
      chips={cardChips(regimeChips(keeper, keeperUnreachable), position?.symbol ?? null, now)}
      compact
      part="cover-asset-chips"
      label="Cover by asset"
      className="mt-3 px-3"
    />
  );
  const surgeNote = surge && (
    <p className="rounded-lg border border-orange px-3 py-2 text-[12.5px] leading-snug text-ink" data-part="surge-terms">
      {SURGE_CARD_COPY}{" "}
      <Link href="/guide#why-paused" className="underline decoration-orange underline-offset-2" data-part="surge-why">
        Why?
      </Link>
    </p>
  );
  const windowPills = <Pills label="Cover window" options={durationOpts} value={duration} onChange={onDuration} disabled={busy} />;
  const triggerPills = (
    // Six choices: one row where they fit, else two even rows of three (never one left alone).
    <div className="@container">
      <Pills label="Cover trigger" options={triggerOpts} value={trigger} onChange={onTrigger} disabled={busy} className="pill-six" />
    </div>
  );
  const sizePills = <Pills label="Cover size" options={COVER_OPTS} value={coverPct} onChange={onCoverPct} disabled={busy} />;
  const renewPills = (
    <Pills
      label="Auto-renew"
      options={RENEW_OPTS.some((o) => o.value === p.renewLeft) ? RENEW_OPTS : [...RENEW_OPTS, { value: p.renewLeft, label: `${p.renewLeft} left` }]}
      value={p.renewLeft}
      onChange={onRenew}
      disabled={busy}
    />
  );
  const renewHelp = p.renewLeft > 0 && (
    <p className="mt-2 text-[12px] leading-snug text-ink-3">
      Rebuys this cover each time a window closes untouched, while this tab is open. Never pays more than 1.5x the first
      premium.
    </p>
  );
  const renewStopped = p.renewNote && (
    <p className="mt-2 text-[12.5px] leading-snug text-ink-2" data-part="renew-note">
      {p.renewNote}
    </p>
  );
  // The pool's own numbers behind the price: on the face in the old layout, behind "See the math" in the new one.
  const mathLine = q && (
    <>
      pool price {fmtPct(q.poolPrice * 100, 1)} · avg fill {fmtPct(q.avgPrice * 100, 1)}
      {/* A typed-in position with no leverage typed has no notional to work it from. */}
      {cover.coverBaseKind === "margin" && !(position?.source === "declared" && !(position.leverage > 0)) ? ` · eff. leverage ${q.effectiveLeverage.toFixed(1)}x` : ""}
      {busySurchargeText(cover.busyMult) ? ` · ${busySurchargeText(cover.busyMult)}` : ""}
      {surge ? ` · fast-market premium ×${RISK_MODES.SURGE_PRICE_MULT}` : ""}
      {cover.indicative ? (cover.pool ? " · indicative: pool just opened, reading it" : " · indicative: pool opens when you activate") : ""}
      {!cover.indicative && readAge != null ? ` · live pool, read ${readAge < 2 ? "just now" : `${readAge}s ago`}` : ""}
    </>
  );
  // "% of margin" only where the margin is the position's own.
  const priceShare =
    q && (cover.coverBaseKind === "margin" ? `${fmtPct(q.premiumPctOfMargin, 1)} of margin` : `hedges a ${fmtUsd(q.coverBaseUsdc, q.coverBaseUsdc >= 1000 ? 0 : 2)} loss`);
  // What the quote has to say about itself: these are states, so they stay on the face in both layouts.
  const quoteNotes = q && (
    <>
      {cover.sandboxInCrisis && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] leading-snug text-ink-2">
          <span className="badge badge-strong" style={{ whiteSpace: "normal" }} data-part="sandbox-crisis">
            {SANDBOX_CRISIS_BADGE}
          </span>
          <span className="mono" data-part="sandbox-price">
            {SANDBOX_PRICE_LINE}
          </span>
        </p>
      )}
      {q.clamped && (
        <p className="mt-2 rounded-lg border border-ink/25 px-3 py-2 text-[12px] leading-snug text-ink-2">
          {q.depthLimited ? (
            <>
              You asked for {fmtUsd(q.requestedUsdc, 0)}. This pool is shallow, so Liqback sells{" "}
              <span className="mono font-medium text-ink">{fmtUsd(q.payoutUsdc, 0)}</span> at a fair price instead of the
              full amount at a poor one. More underwriter liquidity lifts the cap.
            </>
          ) : (
            <>
              {surge
                ? `On surge terms one cover pays at most ${fmtUsd(q.payoutUsdc, 0)}, a third of the usual cap.`
                : `Cover is capped at ${fmtUsd(q.payoutUsdc, 0)} per policy on this deployment.`}
            </>
          )}
        </p>
      )}
      {cover.requote && (
        <p className="mt-2 rounded-lg border border-orange bg-bone px-3 py-2 text-[12.5px] leading-snug text-ink">
          The live pool priced higher than the estimate. This is the real quote — tap again to accept it.
        </p>
      )}
    </>
  );
  /** Everything the quote area says when there is no quote to show; `quote` is the layout's own rows. */
  const quoteArea = (quote: ReactNode) => (
    <div className="mt-5 min-h-[168px] px-3" aria-live="polite">
      {!position ? (
        <p className="text-[14px] text-ink-2">Cover is priced as soon as a position is loaded.</p>
      ) : cover.pausedByBreaker ? (
        // FINAL_SWEEP J4: live cover on this asset is paused. What it would cost once it resumes (a model
        // figure, never on a stale input), and the sandbox, which keeps running.
        <div data-part="breaker-paused">
          <p className="text-[14px] leading-snug text-ink-2">{cover.blocker}</p>
          {cover.openAssets && (
            <p className="mt-2 text-[13px] leading-snug text-ink" data-part="open-assets">
              {cover.openAssets}
            </p>
          )}
          {cover.indicativePaused && (
            <p className="mono mt-3 rounded-lg border border-ink/20 px-3 py-2 text-[12px] leading-snug text-ink-3" data-part="indicative-paused">
              {cover.indicativePaused}
            </p>
          )}
          {p.onSandbox && (
            <a
              href={SANDBOX_HREF}
              onClick={(e) => {
                e.preventDefault();
                p.onSandbox?.();
              }}
              className="mt-3 inline-block text-[13px] font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[3px]"
              data-part="breaker-sandbox-link"
            >
              {BREAKER_SANDBOX} <span aria-hidden>→</span>
            </a>
          )}
        </div>
      ) : cover.previewWhy ? (
        // J3's fallback: the sandbox cannot run right now, so a cycle the keeper already ran, labelled as such.
        <PreviewCycle why={cover.previewWhy} />
      ) : cover.blocker ? (
        <>
          <p className="text-[14px] leading-snug text-ink-2" data-part="cover-blocker">
            {cover.blocker}
          </p>
          {cover.openAssets && (
            <p className="mt-2 text-[13px] leading-snug text-ink" data-part="open-assets">
              {cover.openAssets}
            </p>
          )}
        </>
      ) : !q ? (
        <p className="mono text-[12.5px] text-ink-3">{cover.loading ? "Finding a cover pool…" : "Pricing on pm-AMM…"}</p>
      ) : (
        quote
      )}
    </div>
  );
  // A position too small to cover: no dimmed key, but the way forward (the demo position), as a secondary key.
  const activateKey = cover.tooSmall && p.onSandbox ? (
    <button type="button" className="key key-outline w-full py-4 text-[15px]" id="activate-key" data-part="use-demo-key" onClick={p.onSandbox}>
      {USE_DEMO_LABEL} <ArrowRight size={16} aria-hidden />
    </button>
  ) : (
    <button type="button" className="key key-primary w-full py-4 text-[16px]" id="activate-key" onClick={onActivate} disabled={blocked}>
      <AirbagLogo size={22} title="" />
      {cover.pausedByBreaker && !busy
        ? PAUSED_BY_BREAKER
        : full && cover.fullUntil != null
          ? fullUntilLabel(cover.fullUntil)
          : funding || (fundFirst && fallbackSending)
          ? GETTING_FUNDS
          : fundFirst
            ? FUND_FIRST_LABEL
            : cover.requote && !busy
              ? acceptLabel(fmtUsd(q?.premiumUsdc))
              : STAGE_LABEL[cover.stage]}
    </button>
  );
  // What went wrong with the tap or the wallet, right under the key in both layouts.
  const keyNotices = (
    <>
      {cover.error &&
        (retryableError(cover.error) ? (
          // A rate-limited or slow devnet: nothing to fix but the timing, so a calm line and the same tap again.
          <CalmNotice title={cover.error} onRetry={onActivate} busy={busy} alert part="activate-retry" className="mt-3" />
        ) : (
          <p role="alert" className="mt-3 text-[13px] leading-snug text-red">
            {cover.error}
          </p>
        ))}
      {keeperDown && (
        <p className="mt-3 text-[12.5px] leading-snug text-ink-2">
          The keeper wallet is not configured on this deployment, so cover pools cannot be opened yet.
        </p>
      )}
      {fund.notice ? (
        <FundingNotice part="wallet-funding" className="mt-3" retry keyAbove={fundFirst} />
      ) : fundFirst && q ? (
        <p className="mt-3 text-[12.5px] leading-snug text-ink-2" role="status" data-part="funds-first">
          {fundsFirstLine(lowFunds ? usdcHeld : null, q.premiumUsdc)}
        </p>
      ) : burner.status === "funding" ? (
        <p className="mt-3 text-[12.5px] leading-snug text-ink-2" role="status" data-part="wallet-funding-progress">
          Getting free test funds for this devnet wallet…
        </p>
      ) : (
        burner.status === "error" &&
        !keeperDown && (
          <CalmNotice
            title={`The wallet is not ready: ${(burner.error ?? "funding did not complete").replace(/\.$/, "")}.`}
            onRetry={retryFunding}
            retryLabel="Retry funding"
            part="wallet-not-ready"
            className="mt-3"
          >
            Open the wallet pill to retry.
          </CalmNotice>
        )
      )}
      <TestFundsOffer variant="card" part="cover-test-funds" className="mt-3" keyAbove={fundFirst} />
    </>
  );
  // Liqback and a stop-loss, by what this cover is a share of.
  const stopLossLine = (
    <>
      {coverPaysLine(cover.coverBaseKind)}
      priced by a pm-AMM whose liquidity decays to expiry so underwriters are not wiped at the bell.
    </>
  );

  // DECLUTTER_SPEC §1.1: why a choice is not on offer, as a line under its control (its tooltip says the same).
  const whyNot = (options: Parameters<typeof whyNotLines>[0]) =>
    DECLUTTER_N2 &&
    whyNotLines(options).map((line) => (
      <p key={line} className="mt-2 text-[12px] leading-snug text-ink-2" data-part="choice-why">
        {line}
      </p>
    ));
  const changed = p.touched && adjustChanged({ duration, trigger, coverPct, renewLeft: p.renewLeft });
  const tip = position ? triggerTip({ symbol: position.symbol, side: position.side, simulated: position.source === "simulated", trigger, strike: cover.strike, liqPrice: position.liqPrice ?? null, markPrice: position.markPrice }) : null;
  /** One choice inside Adjust: its name, what it is (one tap), its pills. The tap is beside the name, never inside it. */
  const choice = (name: ReactNode, about: { topic: string; title: string }, body: string, pills: ReactNode, after?: ReactNode) => (
    <div>
      <div className="mb-2 flex items-center gap-2">
        {name}
        <InfoTip topic={about.topic} title={about.title}>
          <span>{body}</span>
        </InfoTip>
      </div>
      {pills}
      {after}
    </div>
  );

  // A position on a venue cover is not sold on (src/config/venues.ts): why, and nothing to pick, price or activate.
  if (!position && p.venueHold) {
    return (
      <>
        <header className="flex items-start justify-between gap-3 px-3">
          <h2 className="font-display text-[26px] font-bold leading-none tracking-tight">Crash cover</h2>
        </header>
        <p className="mt-5 px-3 text-[14px] leading-snug text-ink-2" data-part="venue-hold">
          {p.venueHold}
        </p>
        <div aria-hidden className="flex-1" />
      </>
    );
  }

  return (
    <>
      {DECLUTTER_V2 ? (
        <>
          {/* DECLUTTER_SPEC §1.1, R1–R13: one price, one payout, one key. The choices are behind Adjust, with
              the line above it saying what they are; the math and the fine print are one tap away each. */}
          <header className="flex items-start justify-between gap-3 px-3">
            <h2 className="font-display text-[26px] font-bold leading-none tracking-tight">Crash cover</h2>
            {sandboxBadge}
          </header>
          {assetChips}
          {/* Beside the hero the card is as tall as the hero, which is taller than what the card holds while
              Adjust is closed. The spare height goes here, under the card's name, so the price, its line and the
              key stay together at the card's foot, and nothing looks missing above the key. In one column, and
              with Adjust open, there is no spare height and this is nothing. */}
          <div aria-hidden className="flex-1" data-part="card-spare" />
          {surgeNote && <div className="mt-4 px-3">{surgeNote}</div>}

          {quoteArea(
            position && q && (
              <>
                {/* The quote as rows: what a touch pays, then the price (the larger figure, last, over the key). */}
                <div className="flex flex-col" data-part="quote-rows">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-line py-3">
                    <div className="text-[15px] text-ink-2" data-part="you-get-label">
                      {youGetLabel(position.symbol, cover.strike != null ? fmtPrice(position.symbol, cover.strike) : null)}
                    </div>
                    <div className="mono text-[20px] font-bold leading-none text-green">{fmtUsd(q.payoutUsdc)}</div>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-edge pt-4">
                    <div className="text-[15px] font-semibold text-ink">You pay</div>
                    <div className="mono text-[30px] font-bold leading-none text-ink">{fmtUsd(q.premiumUsdc)}</div>
                    <div className="mt-1.5 flex w-full items-center justify-end gap-2">
                      {/* Until the live pool is read the price is an estimate, and says so in one word. */}
                      {cover.indicative && (
                        <span className="badge badge-muted" data-part="estimate" title={cover.pool ? "The pool just opened and is being read." : "The pool opens when you activate; the price is then read from it."}>
                          {ESTIMATE_WORD}
                        </span>
                      )}
                      <InfoTip topic={TIPS.price.topic} title={TIPS.price.title} part="tip-price">
                        <span>{TIPS.price.body}</span>
                        <span className="mono text-[12px] text-ink" data-part="price-share">
                          {priceShare} · {q.payoutMultiple.toFixed(1)}x payout
                        </span>
                      </InfoTip>
                    </div>
                  </div>
                </div>
                <p className="mt-4 text-[13.5px] font-medium leading-snug text-ink" data-part="trigger-line">
                  <span data-part="trigger-sentence">{triggerSentence({ symbol: position.symbol, side: position.side, trigger, strike: cover.strike }, endsAt)}</span>{" "}
                  {tip && (
                    <InfoTip topic="when this cover pays" title={tip.title} part="tip-trigger">
                      {tip.body.map((line) => (
                        <span key={line}>{line}</span>
                      ))}
                      <span data-part="parametric-line">{PARAMETRIC_SHORT}</span>
                      <span>{SETTLEMENT_LINE}</span>
                      {tip.far && (
                        <span className="mono text-[12px] text-ink-3" data-part="trigger-far">
                          {fmtPrice(position.symbol, cover.strike)} is {tip.far}
                        </span>
                      )}
                    </InfoTip>
                  )}
                </p>
                {quoteNotes}
              </>
            ),
          )}

          <div className="relative mt-3 px-3" data-part="adjust-block">
            <p className={`text-[12.5px] leading-snug ${changed ? "font-bold text-ink" : "text-ink-2"}`} data-part="adjust-summary">
              {adjustSummary({ duration, trigger, coverPct, renewLeft: p.renewLeft, side: position?.side ?? null, coverBaseKind: cover.coverBaseKind })}
            </p>
            {renewStopped}
            <div className="relative">
              <details data-part="adjust" open={p.adjustOpen} onToggle={(e) => p.onAdjustOpen(e.currentTarget.open)}>
                <summary className="flex min-h-[44px] w-fit cursor-pointer list-none items-center gap-1.5 text-[13.5px] font-semibold text-ink lg:min-h-[34px] [&::-webkit-details-marker]:hidden">
                  <span className="underline decoration-orange decoration-2 underline-offset-[3px]" data-part="adjust-label">
                    {adjustLabel(changed)}
                  </span>
                  <span aria-hidden className={`text-[11px] text-ink-2 transition-transform ${p.adjustOpen ? "rotate-180" : ""}`}>
                    ▾
                  </span>
                </summary>
                <div className="mt-2 flex flex-col gap-4 pb-2" data-part="adjust-choices">
                  {choice(<div className="label">Window</div>, TIPS.window, TIPS.window.body, windowPills, whyNot(durationOpts))}
                  {choice(<div className="label">Pay when price hits</div>, TIPS.trigger, TIPS.trigger.body, triggerPills, whyNot(triggerOpts))}
                  {choice(
                    <div className="label" data-part="cover-size-label">
                      {coverSizeLabel(cover.coverBaseKind, sign, move)}
                    </div>,
                    TIPS.size,
                    sizeTipBody(cover.coverBaseKind),
                    sizePills,
                  )}
                  {choice(<div className="label">Auto{"\u2011"}renew</div>, TIPS.renew, TIPS.renew.body, renewPills, renewHelp)}
                  {/* §1.1 row 5: the demo's side, only while the demo position is the one on screen. Long is the default. */}
                  {DECLUTTER_N2 && p.demoSide && p.onDemoSide && (
                    <div data-part="adjust-demo-side">
                      <div className="label mb-2">{DEMO_SIDE_LABEL}</div>
                      <Pills
                        label={DEMO_SIDE_LABEL}
                        options={(["long", "short"] as const).map((s) => ({ value: s, label: `25x ${sideLabel(s)} SOL` }))}
                        value={p.demoSide}
                        onChange={p.onDemoSide}
                        disabled={busy}
                      />
                    </div>
                  )}
                </div>
              </details>
              {q && (
                <span className="absolute right-0 top-0 flex h-[44px] items-center lg:h-[34px]">
                  <InfoTip topic={TIPS.math.topic} label={TIPS.math.label} title={TIPS.math.title} part="tip-math">
                    <span>{TIPS.math.body}</span>
                    <span className="mono text-[11px] leading-relaxed text-ink-3" data-part="math-line">
                      {mathLine}
                    </span>
                    <Link href={TIPS.math.link.href} className={TIP_LINK}>
                      {TIPS.math.link.label}
                    </Link>
                  </InfoTip>
                </span>
              )}
            </div>
          </div>

          {/* Any position mode: the basis box right above the key's block, nothing between them. */}
          {p.basisNote && <div className="px-3 pt-3">{p.basisNote}</div>}
          <div className="px-3 pt-3" data-part="key-block">
            {activateKey}
            {keyNotices}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="text-[12.5px] leading-snug text-ink-2" data-part="under-key">
                {UNDER_KEY_LINE}
              </p>
              <InfoTip topic={TIPS.stopLoss.topic} label={TIPS.stopLoss.label} title={TIPS.stopLoss.title} part="tip-stop-loss">
                <span data-part="stop-loss-line">{stopLossLine}</span>
              </InfoTip>
            </div>
          </div>
        </>
      ) : (
        <>
          <header className="flex items-start justify-between gap-3 px-3">
            <div>
              <span className="label">Activate Liqback</span>
              <h2 className="font-display mt-2 text-[26px] font-bold leading-none tracking-tight">Crash cover</h2>
            </div>
            {sandboxBadge}
          </header>
          {assetChips}

          <div className="mt-5 flex flex-col gap-4 px-3">
            <div>
              <div className="label mb-2">Window</div>
              {windowPills}
            </div>
            {surgeNote}
            <div>
              <div className="label mb-2">Pays when price hits</div>
              {triggerPills}
            </div>
            <div>
              <div className="label mb-2" data-part="cover-size-label">
                {coverSizeLabel(cover.coverBaseKind, sign, move)}
              </div>
              {sizePills}
            </div>
            <div>
              <div className="label mb-2">Stay covered — auto{"\u2011"}renew</div>
              {renewPills}
              {renewHelp}
              {renewStopped}
            </div>
          </div>

          <hr className="rule mx-3 mt-5" />

          {quoteArea(
            position && q && (
              <>
                {/* The quote as rows: what a touch pays, then the price (the larger figure, last, over the key). */}
                <div className="flex flex-col" data-part="quote-rows">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-line py-3">
                    <div className="text-[15px] text-ink-2">You receive if touched</div>
                    <div className="mono text-[20px] font-bold leading-none text-green">{fmtUsd(q.payoutUsdc)}</div>
                    <div className="mono mt-1.5 w-full text-right text-[12px] text-ink-2">{q.payoutMultiple.toFixed(1)}x payout</div>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-edge pt-4">
                    <div className="text-[15px] font-semibold text-ink">You pay</div>
                    <div className="mono text-[30px] font-bold leading-none text-ink">{fmtUsd(q.premiumUsdc)}</div>
                    <div className="mono mt-1.5 w-full text-right text-[12px] text-ink-2">{priceShare}</div>
                  </div>
                </div>
                <p className="mt-4 text-[13.5px] leading-snug text-ink">
                  Pays if <span className="mono font-medium">{position.symbol}</span> touches{" "}
                  <span className="mono font-bold text-ink">{fmtPrice(position.symbol, cover.strike)}</span>
                  {cover.strike != null && position.markPrice > 0 && (
                    <span className="mono text-ink-2">
                      {" "}
                      ({sign}
                      {fmtPct((Math.abs(cover.strike - position.markPrice) / position.markPrice) * 100, 2)} from here)
                    </span>
                  )}{" "}
                  before <span className="mono font-medium">{fmtClock(endsAt)}</span>.{move != null && " Your position stays open."}
                </p>
                <p className="mono mt-2 text-[11px] leading-relaxed text-ink-3">{mathLine}</p>
                {quoteNotes}
              </>
            ),
          )}

          <div className="mt-auto px-3 pt-4">
            <p className="mb-1 text-[12.5px] font-medium text-ink-2">{SETTLEMENT_LINE}</p>
            <p className="mb-3 text-[12.5px] leading-snug text-ink-2" data-part="parametric-line">
              {PARAMETRIC_LINE}
              {cover.marginExempt && (
                <span className="badge badge-muted ml-2 align-middle" data-part="margin-exempt">
                  Simulated · demo · no margin check
                </span>
              )}
            </p>
            {p.basisNote}
            {activateKey}
            {keyNotices}
            <p className="mt-4 text-[12px] leading-snug text-ink-3">{stopLossLine}</p>
          </div>
        </>
      )}

      {/* Phone: the key above sits a screen and a half below the chart. Keep the one tap within thumb reach. */}
      {quickBar && position && q && !cover.blocker && !p.basisNote && (
        <div role="region" aria-label="Quick activate" className="fixed inset-x-0 bottom-0 z-20 border-t-[1.5px] border-ink bg-bone px-4 py-3 lg:hidden">
          <div className="mx-auto flex max-w-[640px] items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="mono text-[15px] font-bold leading-none text-ink">
                {fmtUsd(q.premiumUsdc)} <span className="font-medium text-ink-2">→</span>{" "}
                <span className="text-green">{fmtUsd(q.payoutUsdc)}</span>
              </div>
              {/* Shown whole: it wraps to a second line on a narrow phone rather than be cut. */}
              <div className="mono mt-1 text-[10.5px] leading-[1.3] text-ink-2 max-sm:text-balance">
                if {position.symbol} touches {fmtPrice(position.symbol, cover.strike)} · {DURATION_LABEL[duration]}
              </div>
            </div>
            {fundFirst ? (
              // Finding 6: the one tap here gets the test funds; Activate comes back once they land.
              <button type="button" className="key key-primary shrink-0 px-4 py-3 text-[14px]" onClick={onActivate} disabled={blocked} data-part="quick-fund-first">
                {fallbackSending ? GETTING_FUNDS : FUND_FIRST_LABEL}
              </button>
            ) : noFunds && fund.notice?.offerFallback ? (
              // The faucet refused: the one tap here is Liqback's own test funds, not a dead key.
              <button type="button" className="key key-primary shrink-0 px-4 py-3 text-[14px]" onClick={fund.getTestFunds}>
                Get test funds
              </button>
            ) : (
              <button
                type="button"
                className="key key-primary shrink-0 px-4 py-3 text-[14px]"
                onClick={onActivate}
                disabled={blocked}
                // The key's name starts with the words on it (DECLUTTER_SPEC §4.5); only the idle key adds the price.
                aria-label={full || funding || busy || cover.requote ? undefined : `${ACTIVATE_LABEL} for ${fmtUsd(q.premiumUsdc)}`}
              >
                {full && cover.fullUntil != null
                  ? fullUntilLabel(cover.fullUntil)
                  : funding
                    ? GETTING_FUNDS
                    : busy
                      ? STAGE_LABEL[cover.stage]
                      : cover.requote
                        ? acceptLabel(fmtUsd(q.premiumUsdc))
                        : ACTIVATE_LABEL}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * True on a phone once the reader has reached the instrument while the main
 * Activate key is off screen: that is when the fixed bar earns its space.
 */
/**
 * Runs `fn` at the next animation frame, once however often it is asked before then. The checks below read element
 * positions: read from a scroll event or a timer, each read forced the browser to lay the whole page out there and
 * then (on a phone, several times a second while scrolling); in a frame, the layout is the one the frame does anyway.
 */
function onNextFrame(fn: () => void): { schedule: () => void; cancel: () => void } {
  let raf = 0;
  return {
    schedule: () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        fn();
      });
    },
    cancel: () => cancelAnimationFrame(raf),
  };
}

function useQuickBar(): boolean {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const check = () => {
      const key = document.getElementById("activate-key");
      const instrument = document.getElementById("instrument");
      if (!key || !instrument) return setShow(false);
      const k = key.getBoundingClientRect();
      const keyVisible = k.top < window.innerHeight - 8 && k.bottom > 72;
      // HOME_SIMPLE: from the first screen, so a phone sees the price, the payout and the key without scrolling.
      const reached = HOME_SIMPLE || instrument.getBoundingClientRect().top < window.innerHeight * 0.6;
      // Never sit on top of the footer's protocol line.
      const footer = document.querySelector("footer");
      const atFooter = footer ? footer.getBoundingClientRect().top < window.innerHeight : false;
      setShow(reached && !keyVisible && !atFooter);
    };
    const frame = onNextFrame(check);
    check();
    window.addEventListener("scroll", frame.schedule, { passive: true });
    window.addEventListener("resize", frame.schedule);
    const id = setInterval(frame.schedule, 1000); // layout also moves when quotes and rows arrive
    return () => {
      window.removeEventListener("scroll", frame.schedule);
      window.removeEventListener("resize", frame.schedule);
      clearInterval(id);
      frame.cancel();
    };
  }, []);
  return show;
}

/**
 * True while the element with this id exists and no part of it is on screen
 * (and the footer's protocol line is not, either: the bar never sits on it).
 */
function useOffScreen(id: string): boolean {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const check = () => {
      const el = document.getElementById(id);
      // From `lg` up the policy sits beside the chart: nothing to bring within reach.
      if (!el || window.matchMedia("(min-width: 1024px)").matches) return setOff(false);
      const r = el.getBoundingClientRect();
      const visible = r.top < window.innerHeight - 8 && r.bottom > 72;
      const footer = document.querySelector("footer");
      const atFooter = footer ? footer.getBoundingClientRect().top < window.innerHeight : false;
      setOff(!visible && !atFooter);
    };
    const frame = onNextFrame(check);
    check();
    window.addEventListener("scroll", frame.schedule, { passive: true });
    window.addEventListener("resize", frame.schedule);
    const timer = setInterval(frame.schedule, 1000); // layout also moves when rows and receipts arrive
    return () => {
      window.removeEventListener("scroll", frame.schedule);
      window.removeEventListener("resize", frame.schedule);
      clearInterval(timer);
      frame.cancel();
    };
  }, [id]);
  return off;
}

function PolicyPanel({
  policy,
  policyView: v,
  onSimulate,
  onReset,
  wickPlaying,
  position,
  renewLeft,
  onRenew,
}: Props & { policy: PolicyReceipt }) {
  const { keeper } = useApp();
  const tone =
    v.status === "claimable" || v.status === "claimed"
      ? "bg-green-tint text-green border-green"
      : v.status === "expired" || v.status === "exited"
        ? "bg-bone text-ink-2 border-ink/40"
        : "bg-orange text-ink border-ink";
  const simulated = Boolean(v.touch?.simulated);
  const touched = Boolean(v.touch);
  const canSimulate = policy.demo && v.status === "active" && Boolean(keeper?.demoSimEnabled);
  const barOn = useOffScreen("policy-actions");
  // A claim made from the bar is confirmed in the bar for a few seconds: the policy itself is off screen.
  const [claimedHere, setClaimedHere] = useState<string | null>(null);
  useEffect(() => {
    if (claimedHere == null) return;
    const timer = setTimeout(() => setClaimedHere(null), 8000);
    return () => clearTimeout(timer);
  }, [claimedHere]);
  // DECLUTTER_SPEC §3.3: one message and one key per moment. Off = the card as it was.
  const n2 = DECLUTTER_N2;
  const steps = n2 ? policySteps(v.status, touched) : null;
  const wickKey = (
    <button
      type="button"
      className="key key-ink w-full py-3.5 text-[15px]"
      onClick={onSimulate}
      disabled={v.busy !== null || wickPlaying}
      title={WICK_TOOL_TITLE}
    >
      <Zap size={16} aria-hidden />{" "}
      {v.busy === "sim" ? "Sending wick…" : `Simulate ${policy.side === "short" ? "+" : "-"}${Math.max(4, policy.movePct ?? 4)}% Scam Wick`}
    </button>
  );
  // Finding 10: a cover sold back is over: no window countdown, no "pays".
  const exited = v.status === "exited";
  const bar = policyBar(v.status, {
    payout: fmtUsd(v.payoutUsdc),
    symbol: policy.symbol,
    strike: fmtPrice(policy.symbol, policy.strike),
    countdown: fmtCountdown(v.secondsLeft),
    touched,
    ownsWallet: v.ownsWallet,
    justClaimed: claimedHere === policy.id,
  });

  return (
    <>
      {/* Phone: the policy sits a screen and a half down the page. While it is out of sight, what it is
          doing, and the claim once there is one, stay within thumb reach. Not during the wick itself. */}
      {barOn && bar && !wickPlaying && (
        <div role="region" aria-label="Policy status" className="fixed inset-x-0 bottom-0 z-20 border-t-[1.5px] border-ink bg-bone px-4 py-3 lg:hidden">
          <div className="mx-auto flex max-w-[640px] items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="mono truncate text-[15px] font-bold leading-none text-ink">{bar.headline}</div>
              {v.error ? (
                <div role="alert" className="mt-1 line-clamp-2 text-[11px] leading-tight text-red">
                  {v.error}
                </div>
              ) : (
                <div className="mono mt-1 text-[10.5px] leading-[1.3] text-ink-2 max-sm:text-balance">{bar.sub}</div>
              )}
            </div>
            {bar.action === "claim" ? (
              <button
                type="button"
                data-avoid-overlay="claim"
                className="key key-primary shrink-0 px-4 py-3 text-[14px]"
                onClick={() => void v.claim().then((ok) => ok && setClaimedHere(policy.id))}
                disabled={v.busy !== null}
              >
                {v.busy === "claim" ? "Claiming…" : `Claim ${fmtUsd(v.payoutUsdc)}`}
              </button>
            ) : (
              <button
                type="button"
                className="key key-outline shrink-0 px-4 py-3 text-[14px]"
                onClick={() => bringIntoView(document.getElementById("policy-top"))}
                aria-label="Show my policy"
              >
                View
              </button>
            )}
          </div>
        </div>
      )}

      {/* Label and link share the first row; the status gets the full width under them, so the
          longest one ("LIQBACK TRIGGERED — PAYOUT LOCKED") does not squeeze the link onto two lines. */}
      <header className="px-3" id="policy-top">
        {/* Arm → Wick → Claim: where this policy stands. The one in bold, by the dot, is what comes next. */}
        {steps && (
          <ol className="mono mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]" aria-label="Policy steps" data-part="policy-steps">
            {POLICY_STEPS.map((name, i) => (
              <li
                key={name}
                data-step={steps[i]}
                aria-current={steps[i] === "now" ? "step" : undefined}
                className={`inline-flex items-center gap-1.5 ${steps[i] === "now" ? "font-bold text-ink" : steps[i] === "done" ? "text-ink-2" : "text-ink-3"}`}
              >
                {i > 0 && (
                  <span aria-hidden className="font-normal text-ink-3">
                    →
                  </span>
                )}
                {steps[i] === "now" && <span aria-hidden className="h-2 w-2 rounded-full bg-orange" />}
                <span>{name}</span>
                {steps[i] === "done" && <span aria-hidden>✓</span>}
              </li>
            ))}
          </ol>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="label">Your policy</span>
          <Link
            href={`/cover/${policy.market}`}
            className="mono inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] text-ink-2 underline decoration-ink/30 underline-offset-2 hover:decoration-orange"
          >
            Policy page <ArrowRight size={12} aria-hidden />
          </Link>
        </div>
        <div className={`font-display mt-2 inline-block rounded-lg border-[1.5px] px-3 py-1.5 text-[17px] font-bold leading-tight ${tone}`}>
          {v.status === "triggered" ? (
            // Finding 20: on a phone the stamp is "PAYOUT LOCKED" on one line; the steps above already say "Wick ✓".
            <>
              <span className="max-sm:hidden">{STATUS_LABEL.triggered.replace(PAYOUT_LOCKED, "")}</span>
              {PAYOUT_LOCKED}
            </>
          ) : (
            STATUS_LABEL[v.status]
          )}
        </div>
        {/* Locked: the amount sits with the status the moment the touch is in, the claim in small type. */}
        {touched && (v.status === "triggered" || v.status === "settling") && (
          <div className="mt-2" data-part="locked-amount">
            <div className="mono text-[24px] font-bold leading-none text-green">+{fmtUsd(v.payoutUsdc)} USDC</div>
            <div className="mono mt-1 text-[10.5px] uppercase tracking-wider text-ink-3">
              {v.secondsLeft > 0 ? `Claim opens at expiry · ${fmtCountdown(v.secondsLeft)}` : "Claim opens once the keeper resolves"}
            </div>
          </div>
        )}
        {/* Armed: the whole cover in one sentence. After that the amount is in the status, the key or the result. */}
        {n2 && v.status === "active" && (
          <p className="mt-3 text-[17px] font-semibold leading-snug text-ink" data-part="policy-line">
            Pays{" "}
            <span className="mono" data-part="policy-payout">
              {fmtUsd(v.payoutUsdc)}
            </span>{" "}
            if {policy.symbol} touches{" "}
            <span className="mono" data-part="policy-strike">
              {fmtPrice(policy.symbol, policy.strike)}
            </span>
          </p>
        )}
      </header>

      {n2 ? (
        <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3 px-3" data-part="policy-facts">
          {v.status !== "active" && (
            <div>
              <dt className="label">Strike</dt>
              <dd className="mono mt-1 text-[15px] font-bold text-ink" data-part="policy-strike">
                {fmtPrice(policy.symbol, policy.strike)}
              </dd>
            </div>
          )}
          {exited ? (
            <div>
              <dt className="label">Sold back for</dt>
              <dd className="mono mt-1 text-[15px] font-medium">{fmtUsd((policy.proceedsRaw ?? 0) / 1_000_000)}</dd>
            </div>
          ) : (
            <div>
              <dt className="label">{v.secondsLeft > 0 ? "Window closes in" : "Window closed"}</dt>
              <dd className="mono mt-1 text-[15px] font-medium">{v.secondsLeft > 0 ? fmtCountdown(v.secondsLeft) : fmtClock(policy.endTs)}</dd>
            </div>
          )}
          <div>
            <dt className="label">Premium paid</dt>
            <dd className="mono mt-1 text-[15px] font-bold text-ink">{fmtUsd(v.premiumUsdc)}</dd>
          </div>
        </dl>
      ) : (
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 px-3">
          <div>
            <dt className="label">{exited ? "Sold back for" : touched ? "Payout" : "Payout if touched"}</dt>
            <dd className={`mono mt-1 text-[24px] font-bold leading-none ${exited ? "text-ink" : "text-green"}`}>
              {fmtUsd(exited ? (policy.proceedsRaw ?? 0) / 1_000_000 : v.payoutUsdc)}
            </dd>
          </div>
          <div>
            <dt className="label">Premium paid</dt>
            <dd className="mono mt-1 text-[24px] font-bold leading-none text-ink">{fmtUsd(v.premiumUsdc)}</dd>
          </div>
          <div>
            <dt className="label">Strike</dt>
            <dd className="mono mt-1 text-[15px] font-bold text-ink">{fmtPrice(policy.symbol, policy.strike)}</dd>
          </div>
          {!exited && (
            <div>
              <dt className="label">{v.secondsLeft > 0 ? "Window closes in" : "Window closed"}</dt>
              <dd className="mono mt-1 text-[15px] font-medium">{v.secondsLeft > 0 ? fmtCountdown(v.secondsLeft) : fmtClock(policy.endTs)}</dd>
            </div>
          )}
        </dl>
      )}

      <div className="mt-4 flex flex-col gap-1.5 px-3">
        {policy.buySig ? (
          <TxLink href={solscanTx(policy.buySig)}>cover tx {shortAddr(policy.buySig, 6)} ↗</TxLink>
        ) : (
          <span className="mono text-[12px] text-ink-2">cover tx landed · signature not returned by the RPC</span>
        )}
        {v.touch?.memoSig && <TxLink href={solscanTx(v.touch.memoSig)}>proof receipt {shortAddr(v.touch.memoSig, 6)} ↗</TxLink>}
        {v.market?.resolved?.sig && <TxLink href={solscanTx(v.market.resolved.sig)}>keeper resolution {shortAddr(v.market.resolved.sig, 6)} ↗</TxLink>}
        {policy.claimSig && <TxLink href={solscanTx(policy.claimSig)}>claim tx {shortAddr(policy.claimSig, 6)} ↗</TxLink>}
      </div>

      <hr className="rule mx-3 mt-5" />

      <div className="mt-5 px-3" aria-live="polite" id="policy-actions">
        {v.status === "active" &&
          (n2 ? (
            <p className="text-[13.5px] leading-snug text-ink-2" data-part="keeper-watch">
              {keeperWatchLine(Boolean(keeper?.pythEnabled), policyVenue(policy))}
            </p>
          ) : (
            <p className="text-[13.5px] leading-snug text-ink-2">
              Armed. The keeper is watching{" "}
              {policyVenue(policy) === "hyperliquid"
                ? "Hyperliquid's mark"
                : policyVenue(policy) === "jupiter"
                  ? "Jupiter's oracle"
                  : `Phoenix mark and oracle${keeper?.pythEnabled ? " and Pyth" : ""}`}. If{" "}
              {policy.symbol} touches <span className="mono text-ink">{fmtPrice(policy.symbol, policy.strike)}</span>, your payout locks.
            </p>
          ))}
        {/* The keeper pulled its liquidity (halt zone, crisis): the pool sells no more cover, this policy still pays. */}
        {v.status === "active" && v.market?.pull && (
          <p className="mt-2 text-[12.5px] leading-snug text-ink-2" data-part="pool-closed">
            {poolClosedText(v.market)}
          </p>
        )}
        {/* The armed moment's one key, beside the status it changes. Sandbox pools only, under one label. */}
        {n2 && canSimulate && <WickTool>{wickKey}</WickTool>}
        {v.status === "active" && (
          <p className="mono mt-2 flex flex-wrap items-center gap-x-2 text-[11.5px] text-ink-2">
            {renewLeft > 0 ? (
              <>
                <span>
                  auto{"\u2011"}renew on · {renewLeft} {renewLeft === 1 ? "window" : "windows"} left
                </span>
                <button type="button" className="underline underline-offset-2" onClick={() => onRenew(0)}>
                  stop
                </button>
              </>
            ) : (
              <button type="button" className="underline underline-offset-2" onClick={() => onRenew(3)}>
                stay covered: auto{"\u2011"}renew 3 more windows
              </button>
            )}
          </p>
        )}
        {touched && (v.status === "triggered" || v.status === "settling") && (
          <>
            <p className="text-[13.5px] leading-snug text-ink">
              Touched at <span className="mono">{fmtPrice(policy.symbol, v.touch!.price)}</span> ·{" "}
              <span className="mono">{simulated ? "simulated wick" : v.touch!.source}</span> ·{" "}
              <span className="mono">{fmtClock(v.touch!.ts)}</span>. Your payout is locked.
            </p>
            <button type="button" data-avoid-overlay="claim" className="key key-outline mt-3 w-full py-3.5 text-[15px]" disabled>
              <span className="mono">{v.secondsLeft > 0 ? `Claim in ${fmtCountdown(v.secondsLeft)}` : "Keeper is resolving on-chain…"}</span>
            </button>
            {simulated && <p className="mono mt-2 text-[10.5px] uppercase tracking-wider text-ink-3">Simulated wick · the on-chain claim opens at expiry</p>}
          </>
        )}
        {!touched && v.status === "settling" && (
          <p className="text-[13.5px] leading-snug text-ink-2">Window closed. The keeper is resolving this pool on-chain…</p>
        )}
        {v.status === "claimable" && (
          <>
            <button type="button" data-avoid-overlay="claim" className="key key-primary w-full py-4 text-[16px]" onClick={() => void v.claim()} disabled={v.busy !== null || !v.ownsWallet}>
              {v.busy === "claim" ? "Claiming…" : `Claim ${fmtUsd(v.payoutUsdc)}`}
            </button>
            <p className="mono mt-2 text-[11px] text-ink-3">$1.00 per YES · resolved YES by the keeper</p>
            {!v.ownsWallet && <p className="mt-2 text-[12.5px] text-ink-2">This policy belongs to a different wallet ({shortAddr(policy.wallet)}).</p>}
            {!v.ownsWallet && <WalletReconnect wallet={policy.wallet} className="mt-2" />}
          </>
        )}
        {v.status === "claimed" && (
          <p className="text-[13.5px] leading-snug text-ink">
            <span className="mono font-bold text-green">+{fmtUsd(v.payoutUsdc)}</span> claimed to your wallet for a{" "}
            <span className="mono">{fmtUsd(v.premiumUsdc)}</span> premium.
          </p>
        )}
        {v.status === "expired" && (
          <p className="text-[13.5px] leading-snug text-ink-2">
            The window closed without a touch, so the pool resolved NO. Your position survived; underwriters keep the premium.
          </p>
        )}
        {v.status === "exited" && (
          <p className="text-[13.5px] leading-snug text-ink-2">
            {soldBackLine(policy.proceedsRaw != null ? policy.proceedsRaw / 1_000_000 : null)}
          </p>
        )}

        <CashOutPanel policy={policy} v={v} />

        {v.error && (
          <p role="alert" className="mt-3 text-[13px] leading-snug text-red">
            {v.error}
          </p>
        )}
      </div>

      <div className="mt-auto px-3 pt-5">
        {!n2 && canSimulate && (
          <div className="rounded-xl border-[1.5px] border-dashed border-ink/50 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="badge">{WICK_TOOL_LABEL}</span>
              <span className="mono text-[10.5px] text-ink-3">sandbox pools only · cannot resolve early</span>
            </div>
            {wickKey}
          </div>
        )}
        {(v.status === "expired" || v.status === "exited" || v.status === "claimed") && (
          <button type="button" className="key key-outline w-full py-3.5 text-[15px]" onClick={onReset}>
            Cover another position
          </button>
        )}
        {v.status === "active" && !policy.demo && position && (
          <p className="text-[12px] leading-snug text-ink-3" data-part="real-pool">
            {realPoolLine(policyVenue(policy))}
          </p>
        )}
      </div>
    </>
  );
}
