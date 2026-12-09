"use client";

import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { X } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { fmtLeverage, fmtPrice, fmtUsd, shortAddr, sideLabel } from "@/lib/format";
import { liqDistance } from "@/lib/engine/strikes";
import { sigmaOf } from "@/lib/embed/card";
import type { LiveRead } from "@/lib/engine/live-read";
import {
  PORTFOLIO_FOOT,
  PORTFOLIO_LABEL,
  POOL_OPEN_NOTE,
  buildPortfolio,
  nudgeCount,
  nudgeDismissKey,
  nudgeLine,
  nudgeVisible,
  readNudgeClosed,
  sizeLabel,
  tooSmallNote,
  countLine,
  type CoverState,
  type PortfolioRow,
} from "@/lib/portfolio";
import type { PerpPosition } from "@/lib/types";

/** The panel's own read of a connected wallet that is not the one on the card: slower than the card's. */
const OWN_READ_EVERY_MS = 30_000;

const CHIP: Record<CoverState, string> = {
  "not-covered": "badge-orange",
  unknown: "badge-muted",
  "pool-open": "",
  covered: "badge-green",
  "too-small": "badge-muted",
};

/**
 * Portfolio: every open Phoenix position of the wallet in view (pasted, or the connected Solflare
 * wallet), whether it has Liqback cover, its liquidation price and distance, and an estimate for the
 * ones that do not. Covered comes from this browser's own receipts; otherwise the pool rule
 * (src/lib/portfolio.ts). Above the list, one notification card with the count and the lowest
 * estimate: closed per wallet, and shown again only when that wallet has a new uncovered position.
 *
 * Reads nothing new for a pasted wallet (the card's own read is passed in). A connected wallet that is
 * not the one on the card is read here, every 30 s while the tab is in view.
 */
export function PortfolioPanel({
  wallet,
  positions: given,
  givenFailed = false,
  locked,
  onCover,
  onOpenPolicy,
}: {
  /** The wallet to show, or null (no wallet pasted or connected): then nothing is drawn. */
  wallet: string | null;
  /** The card's own read of this wallet, when the card is on it; undefined: read here. */
  positions: readonly PerpPosition[] | null | undefined;
  /** The card's read of this wallet failed (the card says why). */
  givenFailed?: boolean;
  /** An open policy holds the card: Cover this waits until it has finished. */
  locked: boolean;
  onCover: (wallet: string, row: PortfolioRow) => void;
  onOpenPolicy: (id: string) => void;
}) {
  const { keeper, policies, now, prices } = useApp();
  const ownKey = wallet && given === undefined ? `/api/phoenix/position?authority=${encodeURIComponent(wallet)}` : null;
  const { data: own } = useSWR<LiveRead>(ownKey, (url: string) => fetch(url, { cache: "no-store" }).then((r) => r.json() as Promise<LiveRead>), {
    refreshInterval: OWN_READ_EVERY_MS,
    keepPreviousData: true,
  });
  const ownPositions = own?.ok && own.authority === wallet ? (own.positions ?? []) : null;
  const positions = given === undefined ? ownPositions : given;
  const readFailed = positions == null && (given === undefined ? own != null && !own.ok : givenFailed);

  const portfolio = useMemo(
    () => (wallet && positions ? buildPortfolio({ authority: wallet, positions, markets: keeper?.markets ?? null, receipts: policies, now, sigma: sigmaOf(keeper?.risk) }) : null),
    [wallet, positions, keeper?.markets, keeper?.risk, policies, now],
  );

  const [open, setOpen] = useState(false);
  const [closedAt, setClosedAt] = useState<number | null>(null);
  useEffect(() => {
    if (!wallet) return;
    try {
      setClosedAt(readNudgeClosed(localStorage.getItem(nudgeDismissKey(wallet))));
    } catch {
      setClosedAt(null);
    }
  }, [wallet]);

  if (!wallet) return null;
  // What the card is about: the uncovered rows, or, when every row is under the margin cover needs, those.
  const about = portfolio ? nudgeCount(portfolio) : 0;
  const line = portfolio ? nudgeLine(portfolio) : null;
  const showNudge = portfolio != null && line != null && nudgeVisible(about, closedAt);

  const closeNudge = () => {
    setClosedAt(about);
    try {
      localStorage.setItem(nudgeDismissKey(wallet), String(about));
    } catch {
      // non-fatal: the card closes for this visit
    }
  };
  const seePositions = () => {
    setOpen(true);
    requestAnimationFrame(() => document.getElementById("portfolio-list")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };

  return (
    <section className="card mt-5 p-5" aria-labelledby="portfolio-title" data-part="portfolio">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="portfolio-title" className="label">
            Portfolio
          </h2>
          <span className="mono text-[10.5px] text-ink-3">{shortAddr(wallet)} · Phoenix</span>
          {portfolio && (
            <span className="mono text-[11px] text-ink-2" data-part="portfolio-count">
              {countLine(portfolio)}
            </span>
          )}
        </div>
        {portfolio && portfolio.rows.length > 0 && (
          <button
            type="button"
            className="key key-outline px-3 py-1.5 text-[11.5px]"
            aria-expanded={open}
            aria-controls="portfolio-list"
            onClick={() => setOpen((x) => !x)}
          >
            {open ? "Hide positions" : "Show positions"}
          </button>
        )}
      </div>

      {!portfolio && !readFailed && <p className="mono mt-3 text-[12px] text-ink-3">Reading this wallet&apos;s positions on Phoenix…</p>}
      {readFailed && (
        <p className="mt-3 text-[13px] text-ink-2">Phoenix did not answer for this wallet just now. The panel asks again by itself.</p>
      )}

      {showNudge && (
        <div
          role="status"
          data-part="portfolio-nudge"
          className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[12px] border-[1.5px] border-orange bg-card px-4 py-3"
        >
          <p className="w-full min-w-0 text-[14px] font-medium leading-snug text-ink sm:w-auto sm:flex-1">{line}</p>
          <div className="flex items-center gap-2">
            {/* With the list already open, "Hide positions" above says the rest. */}
            {!open && (
              <button type="button" className="key key-primary px-3.5 py-2 text-[12.5px]" onClick={seePositions}>
                See positions
              </button>
            )}
            <button type="button" className="key key-outline p-2" aria-label="Close this notice" onClick={closeNudge}>
              <X size={14} aria-hidden />
            </button>
          </div>
        </div>
      )}

      {portfolio && portfolio.rows.length === 0 && (
        <p className="mt-3 text-[13px] text-ink-2">No open SOL, BTC or ETH perps on this wallet.</p>
      )}

      {portfolio && portfolio.rows.length > 0 && open && (
        <>
          <ul id="portfolio-list" className="mt-2 flex flex-col">
            {portfolio.rows.map((r) => (
              <PortfolioItem key={r.id} row={r} liveMark={prices[r.symbol]?.mark ?? null} locked={locked} onCover={() => onCover(wallet, r)} onOpenPolicy={onOpenPolicy} />
            ))}
          </ul>
          {locked && (
            <p className="mono mt-2 text-[11.5px] text-ink-2">Your open cover holds the card until its window ends; Cover this works after that.</p>
          )}
        </>
      )}

      <p className="mono mt-3 text-[10.5px] leading-relaxed text-ink-3">
        {PORTFOLIO_FOOT} Covered means this browser holds the policy. Estimates are for a 1h window at 100% cover; the cover card gives the price.
      </p>
    </section>
  );
}

function PortfolioItem({
  row,
  liveMark,
  locked,
  onCover,
  onOpenPolicy,
}: {
  row: PortfolioRow;
  /** The live mark, when the price feed has one: every distance on the page is from it. */
  liveMark: number | null;
  locked: boolean;
  onCover: () => void;
  onOpenPolicy: (id: string) => void;
}) {
  const note = row.state === "pool-open" ? POOL_OPEN_NOTE : row.state === "too-small" ? tooSmallNote(row.collateralUsd) : null;
  // The same distance the position card shows: from the live mark, else Phoenix's own at read time.
  const live = liveMark != null && liveMark > 0 ? liqDistance(row.side, liveMark, row.liqPrice) : null;
  const awayPct = live != null ? live * 100 : row.liqAwayPct;
  // On shared collateral a position has no leverage of its own (as on the position card).
  const lev = row.marginShared > 1 ? "" : `${fmtLeverage(row.leverage)} `;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-ink/12 py-3 last:border-0" data-part="portfolio-row" data-state={row.state}>
      <span
        className={`badge ${CHIP[row.state]} order-1 justify-center sm:order-none sm:w-[132px]`}
        title={note ?? undefined}
        aria-description={note ?? undefined}
      >
        {PORTFOLIO_LABEL[row.state]}
      </span>

      <div className="order-3 w-full min-w-0 sm:order-none sm:w-auto sm:min-w-[180px] sm:flex-1">
        <div className="font-display text-[15px] font-bold leading-tight text-ink">
          {lev}
          {sideLabel(row.side)} {row.symbol}
          <span className="mono ml-2 text-[11.5px] font-medium text-ink-2" data-part="portfolio-size">
            {sizeLabel(row.notionalUsd, row.marginShared > 1 ? null : row.collateralUsd)}
          </span>
        </div>
        {note && (
          <div className="mt-0.5 text-[12px] text-ink-2" data-part="portfolio-note">
            {note}
          </div>
        )}
        <div className="mono mt-0.5 text-[11.5px] text-ink-2" data-part="portfolio-liq">
          {row.liqPrice != null ? (
            <>
              liquidation {fmtPrice(row.symbol, row.liqPrice)}
              {awayPct != null && <> · {awayPct.toFixed(1)}% away</>}
            </>
          ) : (
            <>no liquidation price</>
          )}
        </div>
        {row.estimate && (
          <div className="mono mt-0.5 text-[11.5px] text-ink" data-part="portfolio-estimate">
            {fmtUsd(row.estimate.premiumUsdc)} (estimate) · {row.estimate.window} · test money
          </div>
        )}
      </div>

      <div className="order-2 ml-auto flex items-center gap-2 sm:order-none">
        {row.state === "covered" && row.policyId ? (
          <button type="button" className="key key-outline px-3 py-2 text-[12px]" onClick={() => onOpenPolicy(row.policyId as string)}>
            Open policy
          </button>
        ) : row.state === "too-small" ? null : (
          <button type="button" className="key key-outline px-3 py-2 text-[12px]" disabled={locked} onClick={onCover}>
            Cover this
          </button>
        )}
      </div>
    </li>
  );
}
