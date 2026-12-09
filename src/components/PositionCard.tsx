"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import Link from "next/link";
import { ANY_POSITION } from "@/config/any-position";
import type { AnyCheck, AnyPositionDraft } from "@/lib/any-position";
import { useApp } from "@/lib/app-context";
import { DECLUTTER_N2, DECLUTTER_V2 } from "@/lib/config";
import { NO_MARGIN_CHECK, practiceBody, REAL_TRADER_LINE, realTraderPicked, realTraderWhy, TIPS } from "@/lib/cover-face";
import { TOO_SMALL_TRADER_NOTE, type RealTraderSource } from "@/lib/engine/real-trader";
import { fmtLeverage, fmtNum, fmtPct, fmtPrice, fmtUsd, serial, shortAddr, sideLabel } from "@/lib/format";
import { liveLiqPct } from "@/lib/portfolio";
import type { PerpPosition, Side, Sym, VenueId } from "@/lib/types";
import { positionVenue, VENUE_META, venuePriceNote } from "@/lib/venues/meta";
import { AnyPositionForm } from "./AnyPosition";
import { saleVenue } from "@/lib/venues/hl-sale";
import { CalmNotice } from "./CalmNotice";
import { InfoTip } from "./InfoTip";
import { PriceChart, type WickView } from "./PriceChart";
import type { PositionMode, RealTraderNote } from "./ProtectView";
import { Card, Stat } from "./ui";

export interface WickOverlay {
  phase: 1 | 2 | 3;
  lowPx: number;
  lossUsd: number;
  symbol: Sym;
  side: Side;
  /** Set for price-move cover: the position is not liquidated, it took this move. */
  movePct: number | null;
  payoutUsd: number;
  /** Counter value for phase 3 (animates up to payoutUsd). */
  counterUsd: number;
  simulated: boolean;
  settled: boolean;
  /** Draw the crimson candle (only right after a demo wick, not for an old touch). */
  showCandle: boolean;
  /** When the touch was recorded (ms); null until the keeper has recorded it. */
  atMs: number | null;
}

interface Props {
  position: PerpPosition | null;
  strike: number | null;
  armed: boolean;
  wick: WickOverlay | null;
  mode: PositionMode;
  onMode: (m: PositionMode) => void;
  /** Side of the simulated position (Long by default). */
  demoSide: Side;
  onDemoSide: (s: Side) => void;
  /** "Try a real trader" is asking the server which account to open. */
  realBusy: boolean;
  /** Why "Try a real trader" left the simulated position on the card, if it did. */
  realNote: RealTraderNote | null;
  /** Where the real trader came from: the short list, or the most recent traders on Phoenix. */
  realSource: RealTraderSource;
  /** The real trader's positions are all under the margin cover needs: shown read-only, and the card says so. */
  realTooSmall?: boolean;
  onRetryReal: () => void;
  /** An open policy that has not finished: the position shown is the one it covers, and stays. */
  sourceLocked: boolean;
  authority: string;
  onAuthority: (a: string) => void;
  livePositions: PerpPosition[] | null;
  liveError: string | null;
  /** Phoenix asked us to wait and the page is asking again by itself: a status, not an error. */
  liveNote: string | null;
  liveLoading: boolean;
  onSelect: (id: string) => void;
  /** The venue the pasted address is read on (Phoenix unless another venue is on: src/config/venues.ts). */
  venue?: VenueId;
  /** Venues the paste flow offers; a picker shows only when there is more than one. */
  venues?: VenueId[];
  onVenue?: (v: VenueId) => void;
  /** Any position mode (src/config/any-position.ts): the position last typed in, its check, and putting a new one on the card. */
  anyApplied?: AnyPositionDraft | null;
  anyCheck?: AnyCheck | null;
  onAnyApply?: (d: AnyPositionDraft) => void;
}

/** The demo position's label by its headline. */
export const SIMULATED_LABEL = "Simulated";

const NARROW = "(max-width: 639px)";

/** True on a phone-width screen (below Tailwind's `sm`). False until the page is running in a browser. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return narrow;
}

export function PositionCard(p: Props) {
  const { history, walletKind, burner, external, feed, refreshPrices, prices } = useApp();
  // Health of the feed this card is drawn from: the selected position's symbol, or SOL for the demo.
  const health = feed[p.position?.symbol ?? "SOL"];
  const feedNote: { title: string; body: string } | null =
    health.state === "stale"
      ? { title: `Price delayed · Phoenix last answered ${health.ageSecs}s ago.`, body: "Nothing is priced or armed until it is live again." }
      : health.state === "down"
        ? { title: "Phoenix is not answering. Retrying every 2 seconds;", body: "nothing is priced or armed until it does." }
        : null;
  const feedNotice = feedNote && (
    <CalmNotice title={feedNote.title} onRetry={refreshPrices} retryLabel="Retry now" part="feed-notice">
      {feedNote.body}
    </CalmNotice>
  );
  const demoName = `25x ${sideLabel(p.demoSide)} SOL`;
  // A connected wallet (Phantom, Solflare, …) is a real mainnet address: its Phoenix perps can be read directly.
  const connected = walletKind === "connected" ? (burner.publicKey?.toBase58() ?? null) : null;
  const [draft, setDraft] = useState(p.authority);
  // The wallet can also be set from outside the field: opening a policy bought on a Phoenix position.
  useEffect(() => {
    if (p.authority) setDraft(p.authority);
  }, [p.authority]);
  const pos = p.position;
  const venue = p.venue ?? "phoenix";
  const venueName = VENUE_META[venue].name;
  /** More than one venue on: every live position says which one it is on. */
  const multiVenue = (p.venues?.length ?? 1) > 1;
  /** The position on the card is on another venue than Phoenix: the site's prices, chart and feed notices are Phoenix's. */
  const offVenue = pos != null && positionVenue(pos) !== "phoenix";
  const shares = (x: PerpPosition | null) => (x?.marginShared ?? 1) > 1;
  const cross = shares(pos);
  const wickView: WickView | null = p.wick?.showCandle ? { phase: p.wick.phase, lowPx: p.wick.lowPx, atMs: p.wick.atMs } : null;
  const narrow = useNarrow();
  // What the wick did, then "payout locked" and the counter: over the chart's empty left half on a
  // wide screen, under the chart on a phone.
  const struck =
    p.wick && p.wick.phase === 1 ? (
      <div className="flash font-display mt-1 text-[22px] font-bold leading-tight text-red sm:text-[28px]">
        {p.wick.movePct == null ? "POSITION LIQUIDATED" : `${p.wick.symbol} ${p.wick.side === "short" ? "+" : "−"}${p.wick.movePct}% WICK`}{" "}
        <span className="mono">−{fmtUsd(p.wick.lossUsd, 0).replace("−", "")}</span>
      </div>
    ) : null;
  // The moment the keeper has the touch: the stamp and the amount together, the claim in small type.
  const locked =
    p.wick && p.wick.phase >= 2 ? (
      <>
        <div className="flash mt-1 rounded-lg border-[1.5px] border-ink bg-orange px-3 py-2" data-part="payout-locked">
          <div className="font-display text-[17px] font-bold leading-tight text-ink sm:text-[21px]">LIQBACK TRIGGERED — PAYOUT LOCKED</div>
          <div className="mono mt-0.5 text-[10.5px] uppercase tracking-wider text-ink">
            {p.wick.simulated ? "Simulated trigger" : "Phoenix price trigger verified"}
          </div>
        </div>
        <div className="flash rounded-lg border-[1.5px] border-green bg-green-tint px-3 py-2" data-part="payout-amount">
          <div className="mono text-[26px] font-bold leading-none text-green sm:text-[34px]">
            +{fmtUsd(p.wick.counterUsd)} <span className="text-[15px]">USDC</span>
          </div>
          {!p.wick.settled && (
            <div className="mono mt-1 text-[10.5px] uppercase tracking-wider text-green">
              {p.wick.simulated ? "Simulated wick · " : ""}Claim opens at expiry
            </div>
          )}
        </div>
      </>
    ) : null;

  return (
    <Card id="instrument" className="flex w-full flex-col px-2 py-5 sm:p-7">
      <header className="flex flex-wrap items-start justify-between gap-3 pl-3 pr-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="label">Position</span>
            {pos?.source === "simulated" ? (
              // The one label of this card (DECLUTTER_SPEC §5.3), only while the demo position is on it.
              <>
                <span className="badge" data-part="simulated-label">
                  {SIMULATED_LABEL}
                </span>
                {/* What "Simulated" means, one tap away (DECLUTTER_SPEC §4.3, R10): it is where "no margin check" is said now. */}
                {DECLUTTER_V2 && (
                  <InfoTip topic={TIPS.simulated.topic} title={TIPS.simulated.title} part="tip-simulated">
                    <span>{practiceBody(pos.side)}</span>
                    <span data-part="margin-exempt">{NO_MARGIN_CHECK}</span>
                  </InfoTip>
                )}
              </>
            ) : pos?.source === "declared" ? (
              // Any position mode: typed in by the trader, nothing read from a venue.
              <span className="badge" data-part="declared-label">
                Typed in · not read from a venue
              </span>
            ) : pos?.recorded ? (
              // Not a live read: the position as the policy's receipt recorded it.
              <span className="badge" data-part="position-recorded">{VENUE_META[positionVenue(pos)].name} · as covered</span>
            ) : pos && offVenue ? (
              <span className="badge badge-green" data-part="venue-badge">
                {VENUE_META[positionVenue(pos)].name} · Mainnet read
              </span>
            ) : pos && multiVenue ? (
              <span className="badge badge-green" data-part="venue-badge">
                Phoenix · Mainnet read
              </span>
            ) : pos ? (
              <span className="badge badge-green">On-chain · Mainnet read</span>
            ) : null}
            {pos && cross && (
              <span className="badge" data-part="cross-margin">
                Cross margin{pos.accountLeverage != null ? ` · account ${fmtLeverage(pos.accountLeverage)}` : ""}
              </span>
            )}
          </div>
          <h2 className="font-display mt-2 text-[26px] font-bold leading-none tracking-tight text-ink">
            {pos
              ? // On shared collateral a position has no leverage of its own: the account's is on the badge.
                `${cross || !(pos.leverage > 0) ? "" : `${fmtLeverage(pos.leverage)} `}${sideLabel(pos.side)} ${pos.symbol}`
              : p.mode === "demo"
                ? demoName
                : p.mode === "real" && p.realBusy
                  ? "Finding a real trader…"
                  : "No position selected"}
          </h2>
        </div>
        {pos && pos.source !== "declared" && (
          <span className="mono rounded-full border border-ink/25 px-2.5 py-1 text-[11px] text-ink-2">{serial(pos.symbol, pos.leverage)}</span>
        )}
      </header>

      {offVenue && pos && (
        <p className="mono mx-3 mt-3 text-[11.5px] leading-snug text-ink-2" data-part="venue-label">
          {VENUE_META[positionVenue(pos)].label}
        </p>
      )}

      {pos?.source === "declared" && (
        // Typed in: only the Phoenix price is read. No profit and loss: the venue's own price is not known here.
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 px-3 sm:grid-cols-4" data-part="declared-stats">
          <Stat label="Phoenix mark" value={fmtPrice(pos.symbol, pos.markPrice)} sub="what the cover pays on" />
          <Stat label="Entry" value={pos.entryPrice > 0 ? fmtPrice(pos.symbol, pos.entryPrice) : "not given"} sub="typed in" />
          <Stat
            label="Liq price"
            tone="red"
            value={fmtPrice(pos.symbol, pos.liqPrice)}
            sub={pos.distanceToLiqPct == null ? "typed in" : pos.distanceToLiqPct <= 0 ? "reached on Phoenix" : `${fmtPct(pos.distanceToLiqPct, 2)} from Phoenix mark`}
          />
          <Stat label="Margin" value={fmtUsd(pos.collateralUsd)} sub="typed in" />
        </div>
      )}

      {pos && pos.source !== "declared" && (
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 px-3 sm:grid-cols-4">
          <Stat label="Mark" value={fmtPrice(pos.symbol, pos.markPrice)} sub={`oracle ${fmtPrice(pos.symbol, pos.oraclePrice)}`} />
          <Stat label="Entry" value={fmtPrice(pos.symbol, pos.entryPrice)} sub={`${fmtNum(pos.sizeBase, pos.sizeBase < 1 ? 4 : 2)} ${pos.symbol}`} />
          {pos.distanceToLiqPct != null && pos.distanceToLiqPct > 100 ? (
            // Cross-margin accounts report liquidation prices many multiples away: not a number worth reading.
            <Stat label="Liq price" value="out of range" sub="more than 100% away" />
          ) : (
            <Stat
              label="Liq price"
              tone="red"
              value={pos.liqPrice == null ? "none" : fmtPrice(pos.symbol, pos.liqPrice)}
              sub={
                pos.distanceToLiqPct == null
                  ? "no boundary"
                  : pos.distanceToLiqPct <= 0 && pos.source === "simulated"
                    ? // The simulated position is not re-opened under a policy: say what the price has done to it.
                      "crossed · liquidated"
                    : pos.distanceToLiqPct <= 0 && pos.recorded
                      ? // A recorded line the price has since crossed. What Phoenix did is not claimed here.
                        "crossed since"
                      : `${fmtPct(pos.distanceToLiqPct, 2)} away`
              }
            />
          )}
          <Stat
            // Shared collateral is the account's, not this position's margin: show what the position is worth.
            label={cross ? "Position value" : "Margin"}
            value={fmtUsd(cross ? pos.notionalUsd : pos.collateralUsd)}
            sub={
              pos.recorded ? (
                // No live read, so no live profit and loss.
                cross ? "size at purchase" : "at purchase"
              ) : (
                <span className={pos.unrealizedPnlUsd >= 0 ? "text-green" : "text-red"}>
                  uPnL {pos.unrealizedPnlUsd >= 0 ? "+" : ""}
                  {fmtUsd(pos.unrealizedPnlUsd)}
                </span>
              )
            }
          />
        </div>
      )}

      {pos && cross && (
        <p className="mono mx-3 mt-4 text-[11.5px] leading-snug text-ink-2" data-part="cross-note">
          {pos.recorded
            ? `Collateral of ${fmtUsd(pos.collateralUsd)} was shared by ${pos.marginShared} positions on this account when the cover was bought.`
            : `Collateral of ${fmtUsd(pos.collateralUsd)} is shared by ${pos.marginShared} positions on this account. This one has no margin of its own.`}
        </p>
      )}

      {pos?.recorded && pos.source !== "declared" && (
        <p role="status" className="mx-3 mt-4 rounded-lg border-[1.5px] border-ink/25 px-3 py-2 text-[12.5px] leading-snug text-ink-2" data-part="position-note">
          {pos.recorded === "gone"
            ? `${VENUE_META[positionVenue(pos)].name} no longer lists this position: it was closed or liquidated after the cover was bought. Size, entry, margin and liquidation line are shown as they stood at purchase; prices are live.`
            : "Shown as it stood when the cover was bought: size, entry, margin and liquidation line. Prices are live."}
        </p>
      )}

      {!pos && p.mode === "demo" && (
        // Same four cells the live position fills in: the card keeps its height while the first price loads.
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 px-3 sm:grid-cols-4" aria-hidden>
          {["Mark", "Entry", "Liq price", "Margin"].map((label) => (
            <Stat key={label} label={label} value="—" sub={" "} />
          ))}
        </div>
      )}

      {pos && !offVenue && feedNotice && <div className="mx-3 mt-4">{feedNotice}</div>}

      {/* The chart takes whatever height the row has spare, so this card ends level with the cover card. */}
      <div id="wick-stage" className={`relative mt-5 flex flex-col ${pos && offVenue ? "" : "min-h-[300px] flex-1"}`}>
        {pos && offVenue ? (
          // The chart draws the site's own price history, which is Phoenix's: not this position's prices.
          // A one-line note in place of the chart, so the card leaves no tall empty stage.
          <p className="mono px-3 text-[12px] leading-snug text-ink-3" data-part="venue-no-chart">
            No chart for {VENUE_META[positionVenue(pos)].name} positions yet. {venuePriceNote(positionVenue(pos))}
          </p>
        ) : pos ? (
          <PriceChart
            symbol={pos.symbol}
            side={pos.side}
            history={history}
            // A cross-margin liquidation price can be 100x away: keep it off the scale.
            liqPrice={pos.liqPrice != null && Math.abs(pos.liqPrice - pos.markPrice) / pos.markPrice <= 0.25 ? pos.liqPrice : null}
            strike={p.strike}
            armed={p.armed}
            wick={wickView}
            fill
            compact={narrow}
            // Phone: the "Simulated wick" label sits above the plot, not on the price line.
            topRoom={narrow && p.wick?.simulated ? 22 : 0}
          />
        ) : (
          <div className="flex min-h-[300px] flex-1 items-center justify-center">
            {p.mode === "demo" && feedNotice ? (
              <div className="max-w-[52ch] px-4">{feedNotice}</div>
            ) : (
              <span className="mono max-w-[44ch] px-4 text-center text-[12px] text-ink-3">
                {p.mode === "real"
                  ? p.realBusy
                    ? "Reading a public Phoenix trader's open position from mainnet…"
                    : "Reading Phoenix…"
                  : p.mode === "any"
                    ? "Type your position in below. The chart draws the Phoenix price the cover pays on."
                    : p.mode !== "demo"
                    ? multiVenue
                      ? `Paste a ${venueName} address, or switch back to the demo position.`
                      : "Paste a Phoenix wallet, or switch back to the demo position."
                    : "Waiting for the Phoenix price…"}
              </span>
            )}
          </div>
        )}

        {/* 3-second choreographed wick overlay (demo tool) */}
        {p.wick && (
          <div className={`pointer-events-none absolute inset-0 flex flex-col items-start gap-2 ${narrow ? "px-3 pt-1.5" : "p-4"}`} data-part="wick-overlay">
            {p.wick.simulated && <span className="badge badge-red flash">Simulated wick</span>}
            {!narrow && struck}
            {!narrow && locked}
          </div>
        )}
      </div>
      {/* Phone: the chart is as wide as the screen, so the result goes under it and the candle,
          the strike and the cushion it is about stay in sight. */}
      {narrow && (struck || locked) && (
        <div className="mt-3 flex flex-col gap-2 px-3" data-part="wick-result">
          {struck}
          {locked}
        </div>
      )}

      <hr className="rule mx-3 mt-5" />

      {/* position source */}
      <div className="mt-4 flex flex-col gap-3 px-3">
        <div className="pill-group pill-source" role="group" aria-label="Position source">
          <button type="button" className="pill" aria-pressed={p.mode === "demo"} disabled={p.sourceLocked} onClick={() => p.onMode("demo")}>
            Demo position
          </button>
          <button
            type="button"
            className="pill"
            aria-pressed={p.mode === "real"}
            disabled={p.sourceLocked || p.realBusy}
            onClick={() => p.onMode("real")}
            title="Reads a public Phoenix mainnet trader with an open SOL, BTC or ETH perp. Read-only."
          >
            Try a real trader
          </button>
          {/* With more than one venue on, Any position is an entry in the venue picker below "Paste wallet". */}
          <button
            type="button"
            className="pill"
            aria-pressed={p.mode === "live" || (multiVenue && p.mode === "any")}
            disabled={p.sourceLocked}
            onClick={() => p.onMode("live")}
          >
            {multiVenue ? "Paste wallet" : "Paste Phoenix wallet"}
          </button>
          {ANY_POSITION.ENABLED && !multiVenue && (
            <button
              type="button"
              className="pill"
              aria-pressed={p.mode === "any"}
              disabled={p.sourceLocked}
              onClick={() => p.onMode("any")}
              data-part="any-position-pill"
              title="For a perp on any venue: type your position in. The cover pays on the Phoenix price."
            >
              Any position
            </button>
          )}
        </div>
        {/* GUIDE_AND_TOUR_SPEC §3.3: Replay, next to the real traders, so it is not buried. */}
        <Link
          href="/replay"
          data-part="replay-position-link"
          className="self-start text-[13px] font-semibold text-ink underline decoration-orange decoration-[2px] underline-offset-[4px] hover:text-orange"
        >
          Replay a trader&apos;s liquidations →
        </Link>
        {p.sourceLocked && (
          <p className="text-[12px] leading-snug text-ink-3" data-part="source-locked">
            This is the position your open policy covers. You can pick another once the policy has settled.
          </p>
        )}

        {/* DECLUTTER_SPEC C5: with Adjust on the cover card, the demo's side is its fifth row, not a row here. */}
        {p.mode === "demo" && !p.sourceLocked && !(DECLUTTER_V2 && DECLUTTER_N2) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="label">Practice position</span>
            <div className="pill-group" role="group" aria-label="Practice position">
              {(["long", "short"] as const).map((s) => (
                <button key={s} type="button" className="pill" aria-pressed={p.demoSide === s} onClick={() => p.onDemoSide(s)}>
                  25x {sideLabel(s)} SOL
                </button>
              ))}
            </div>
          </div>
        )}

        {p.mode === "demo" && p.realNote && (
          <CalmNotice title={p.realNote.text} onRetry={p.onRetryReal} busy={p.realBusy} part="real-trader-note" />
        )}

        {p.mode === "real" && !p.sourceLocked && p.realBusy && (
          <p className="mono text-[12px] text-ink-3" role="status" data-part="real-trader-finding">
            Finding a public Phoenix trader with an open SOL, BTC or ETH perp…
          </p>
        )}
        {p.mode === "real" &&
          !p.sourceLocked &&
          !p.realBusy &&
          p.authority &&
          (DECLUTTER_N2 ? (
            // DECLUTTER_SPEC C6, §4.4: one line; which wallet, why this one and the read-only promise are one tap away.
            <p className="text-[12px] leading-snug text-ink-2" data-part="real-trader">
              <span data-part="real-trader-line">{REAL_TRADER_LINE}</span>{" "}
              <InfoTip topic={TIPS.realTrader.topic} title={TIPS.realTrader.title} part="tip-real-trader">
                <span>{TIPS.realTrader.body}</span>
                <span className="mono text-[12px] text-ink" data-part="real-trader-picked">
                  {realTraderPicked(shortAddr(p.authority), p.realSource)}
                </span>
              </InfoTip>
              {p.realTooSmall && (
                <span className="mt-1 block text-ink" data-part="real-trader-too-small">
                  {TOO_SMALL_TRADER_NOTE}
                </span>
              )}
            </p>
          ) : (
            <p className="text-[12px] leading-snug text-ink-2" data-part="real-trader">
              A public Phoenix trader, <span className="mono text-ink">{shortAddr(p.authority)}</span>, read live from mainnet. {realTraderWhy(p.realSource)}{" "}
              Read-only: nothing here is simulated or touched.
              {p.realTooSmall && (
                <span className="mt-1 block text-ink" data-part="real-trader-too-small">
                  {TOO_SMALL_TRADER_NOTE}
                </span>
              )}
            </p>
          ))}

        {/* The venue picker. With Any position mode on, its last entry is "Any position": the typed-in form. */}
        {(p.mode === "live" || p.mode === "any") && !p.sourceLocked && multiVenue && p.onVenue && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="label">Venue</span>
            <div className="pill-group" role="group" aria-label="Venue">
              {(p.venues ?? []).map((v) => (
                <button key={v} type="button" className="pill" aria-pressed={p.mode === "live" && venue === v} onClick={() => p.onVenue?.(v)}>
                  {VENUE_META[v].name}
                </button>
              ))}
              {ANY_POSITION.ENABLED && (
                <button
                  type="button"
                  className="pill"
                  aria-pressed={p.mode === "any"}
                  onClick={() => p.onMode("any")}
                  data-part="any-position-venue"
                  title="For a perp on any venue: type your position in. The cover pays on the Phoenix price."
                >
                  Any position
                </button>
              )}
            </div>
          </div>
        )}

        {p.mode === "any" && !p.sourceLocked && p.onAnyApply && (
          <AnyPositionForm applied={p.anyApplied ?? null} check={p.anyCheck ?? null} marks={{ SOL: prices.SOL?.mark, BTC: prices.BTC?.mark, ETH: prices.ETH?.mark }} onApply={p.onAnyApply} />
        )}

        {p.mode !== "demo" && p.mode !== "any" && !p.sourceLocked && !(p.mode === "real" && p.realBusy) && (
          <div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                p.onAuthority(draft.trim());
              }}
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={multiVenue ? VENUE_META[venue].placeholder : "Phoenix trader wallet (mainnet pubkey)"}
                aria-label={multiVenue ? `${venueName} address` : "Phoenix trader wallet address"}
                spellCheck={false}
                autoComplete="off"
                className="mono min-w-0 flex-1 rounded-[10px] border-[1.5px] border-ink bg-bone px-3 py-2.5 text-[12.5px] text-ink placeholder:text-ink-3"
              />
              <button type="submit" className="key key-ink px-4 py-2.5 text-[13px]" disabled={!draft.trim()}>
                <Search size={15} aria-hidden /> Read
              </button>
            </form>
            {connected && connected !== p.authority && venue === "phoenix" && (
              <button
                type="button"
                className="mono mt-2 text-[12px] text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange"
                onClick={() => {
                  setDraft(connected);
                  p.onAuthority(connected);
                }}
              >
                Read my connected {external.name ?? "wallet"} wallet ({shortAddr(connected)})
              </button>
            )}
            {/* A pasted wallet keeps the promise at the field; for the real trader the line above and its tap say it (C6). */}
            {!(DECLUTTER_N2 && p.mode === "real") && (
              <p className="mt-2 text-[12px] leading-snug text-ink-3" data-part="read-only-note">
                Read-only. Liqback never asks you to connect the wallet that holds your perp, and never touches the position.
              </p>
            )}

            {p.liveLoading && <p className="mono mt-3 text-[12px] text-ink-3">Reading {venueName}…</p>}
            {p.liveNote && !p.liveLoading && (
              <p className="mono mt-3 text-[12px] text-ink-3" role="status" data-part="live-retrying">
                {p.liveNote}
              </p>
            )}
            {p.liveError && <p className="mt-3 text-[13px] text-red">{p.liveError}</p>}
            {p.livePositions && !p.liveLoading && !p.liveError && p.livePositions.length === 0 && p.authority && (
              <p className="mt-3 text-[13px] text-ink-2">
                No open SOL, BTC or ETH perps on {shortAddr(p.authority)}.
              </p>
            )}
            {p.livePositions && p.livePositions.length > 0 && (
              <ul className="mt-3 flex flex-col gap-2">
                {p.livePositions.map((lp) => {
                  const selected = pos?.id === lp.id;
                  const hasLiq = lp.liqPrice != null;
                  // Finding 18: the distance from the live mark, as the position card and the Portfolio list give it.
                  const distPct = liveLiqPct(lp.side, prices[lp.symbol]?.mark ?? null, lp.liqPrice, lp.distanceToLiqPct);
                  return (
                    <li key={lp.id}>
                      <button
                        type="button"
                        onClick={() => p.onSelect(lp.id)}
                        aria-pressed={selected}
                        className={`flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[10px] border-[1.5px] px-3 py-2.5 text-left ${
                          selected ? "border-ink bg-bone" : "border-ink/25 bg-card hover:border-ink"
                        } disabled:cursor-not-allowed disabled:opacity-50`}
                      >
                        <span className="font-display text-[15px] font-bold">
                          {shares(lp) ? "" : `${fmtLeverage(lp.leverage)} `}
                          {sideLabel(lp.side)} {lp.symbol}
                          {multiVenue && (
                            <span className="mono ml-2 text-[11px] font-normal text-ink-2" data-part="venue-name">
                              {VENUE_META[positionVenue(lp)].name}
                            </span>
                          )}
                        </span>
                        <span className="mono text-[11.5px] text-ink-2">
                          {shares(lp) ? `position ${fmtUsd(lp.notionalUsd)}` : `margin ${fmtUsd(lp.collateralUsd)}`} · entry {fmtPrice(lp.symbol, lp.entryPrice)} ·{" "}
                          {saleVenue(lp) == null ? (
                            // Cover is not sold on this venue (its switch is off): the line only, no cover offer.
                            hasLiq ? (
                              `liq ${fmtPrice(lp.symbol, lp.liqPrice)} (${(lp.distanceToLiqPct ?? 0) > 100 ? "100%+" : fmtPct(lp.distanceToLiqPct, 1)} away)`
                            ) : (
                              "no liq price"
                            )
                          ) : hasLiq && (distPct ?? 0) <= 15 ? (
                            <span className="text-red">
                              liq {fmtPrice(lp.symbol, lp.liqPrice)} ({fmtPct(distPct, 1)})
                            </span>
                          ) : hasLiq ? (
                            `liq ${(distPct ?? 0) > 100 ? "100%+" : fmtPct(distPct, 0)} away · price-move cover`
                          ) : (
                            "no liq price · no cover"
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
