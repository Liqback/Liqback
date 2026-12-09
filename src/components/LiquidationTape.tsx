"use client";

import { useState, type KeyboardEvent } from "react";

/**
 * The home page's one-row tape: the latest Phoenix liquidations as chips, between the hero and the story
 * panel. The same snapshot the Wick Tape reads (the `tape` in the keeper state the app already polls),
 * and the same honest states (src/lib/home/strip.ts): "reading…" until the keeper answers, "unavailable"
 * with no snapshot, and the plain sentence when the window holds no liquidation. A snapshot older than 30
 * minutes collapses the whole row to one line, "Phoenix liquidations: feed paused · see Wick Tape"
 * (`tapeFeedPaused`, trader walkthrough #21): old chips beside the call to action read as a broken page.
 * Each chip opens its transaction on Solscan mainnet; the link at the end goes to the full Wick Tape list
 * lower on the page (`#wick-tape`).
 *
 * The chips are one Tab stop (trader walkthrough #25): the arrow keys, Home and End move between them
 * (roving focus), so a keyboard reaches the position card without stepping through six liquidations.
 *
 * `LiquidationTapeView` takes the snapshot as a prop (its only state is which chip holds the Tab stop);
 * `LiquidationTape` feeds it.
 */
import { useApp } from "@/lib/app-context";
import { fmtAgo } from "@/lib/format";
import { TAPE_PAUSED_LEAD, tapeChips, tapeFeedPaused, tapeRead } from "@/lib/home/strip";
import { isTapeSnapshot, solscanMainnetTx, type TapeSnapshot } from "@/lib/tape/tape";
import { fmtCst } from "./WickTapeView";

/** Where the full list lives on the home page. */
export const WICK_TAPE_ID = "wick-tape";

/** The chip a key moves the focus to, from chip `i` of `n`; null for any other key. */
export function rovingTarget(key: string, i: number, n: number): number | null {
  if (n <= 0) return null;
  if (key === "ArrowRight" || key === "ArrowDown") return (i + 1) % n;
  if (key === "ArrowLeft" || key === "ArrowUp") return (i - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}

const MORE_LINK = "inline-flex min-h-[44px] shrink-0 items-center font-bold text-ink underline decoration-orange decoration-[1.5px] underline-offset-[4px] hover:text-orange";

export function LiquidationTapeView({
  tape,
  now,
  loading = false,
  className = "",
}: {
  tape: TapeSnapshot | null | undefined;
  /** Unix seconds. */
  now: number;
  /** The keeper state has not answered yet. */
  loading?: boolean;
  className?: string;
}) {
  const state = tapeRead(tape, now, loading);
  const t = isTapeSnapshot(tape) ? tape : null;
  const chips = state === "loading" ? [] : tapeChips(t, now);
  // Which chip holds the row's one Tab stop: the one last focused while it is still on the row, else the first.
  const [current, setCurrent] = useState<string | null>(null);
  const stop = chips.some((c) => c.key === current) ? current : (chips[0]?.key ?? null);

  if (t && tapeFeedPaused(t, now)) {
    return (
      <section
        aria-label="Phoenix liquidation tape"
        data-part="liq-tape"
        data-state={state}
        className={`mono flex flex-wrap items-center border-y border-line py-2 text-[12px] font-medium tracking-[0.04em] text-ink-2 ${className}`}
      >
        <span data-part="liq-tape-paused" title={`Last read ${fmtCst(t.asOf)} (${fmtAgo(t.asOf, now)})`}>
          {TAPE_PAUSED_LEAD}{" "}
          <a href={`#${WICK_TAPE_ID}`} data-part="liq-tape-more" className={MORE_LINK}>
            Wick Tape
          </a>
        </span>
      </section>
    );
  }

  const onKey = (e: KeyboardEvent<HTMLAnchorElement>, i: number) => {
    const to = rovingTarget(e.key, i, chips.length);
    if (to == null) return;
    e.preventDefault();
    const row = e.currentTarget.parentElement;
    row?.querySelectorAll<HTMLAnchorElement>("[data-part='liq-tape-chip']")[to]?.focus();
  };

  return (
    <section
      aria-label="Phoenix liquidation tape"
      data-part="liq-tape"
      data-state={state}
      className={`scroll-x mono strip-fade flex items-center gap-x-3.5 border-y border-line py-2 pr-8 text-[12px] font-medium tracking-[0.04em] text-ink-2 sm:pr-px ${className}`}
    >
      {/* On a phone the label is two lines, so the first value (or "unavailable") is on screen beside it; what
          the edge still cuts fades out, and the right padding lets the last link clear the fade. */}
      <span className="mr-1 shrink-0 font-bold tracking-[0.08em] text-ink max-sm:leading-[1.35]">
        LATEST PHOENIX <br className="sm:hidden" />
        LIQUIDATIONS <span className="font-medium text-ink-3">· MAINNET</span>
      </span>
      {state === "loading" && (
        <span className="shrink-0 text-ink-3" data-part="liq-tape-state">
          reading…
        </span>
      )}
      {state === "unavailable" && (
        <span className="shrink-0 font-bold text-ink" data-part="liq-tape-state">
          unavailable
        </span>
      )}
      {t && state !== "loading" && chips.length === 0 && (
        <span className="shrink-0 text-ink-3" data-part="liq-tape-empty">
          No SOL, BTC or ETH liquidations in the window.
        </span>
      )}
      {chips.map((c, i) => (
        <a
          key={c.key}
          href={solscanMainnetTx(c.sig)}
          target="_blank"
          rel="noreferrer"
          data-part="liq-tape-chip"
          title="Open this liquidation on Solscan (mainnet)"
          tabIndex={c.key === stop ? 0 : -1}
          onFocus={() => setCurrent(c.key)}
          onKeyDown={(e) => onKey(e, i)}
          className="inline-flex min-h-[44px] shrink-0 items-center no-underline sm:min-h-0"
        >
          <span className="rounded-md border border-line bg-card px-2.5 py-1.5 text-ink-2 hover:border-edge-soft hover:text-ink">{c.text}</span>
        </a>
      ))}
      <a
        href={`#${WICK_TAPE_ID}`}
        data-part="liq-tape-more"
        className={`ml-auto pl-3 ${MORE_LINK}`}
      >
        Wick Tape <span aria-hidden className="ml-1">→</span>
      </a>
    </section>
  );
}

export function LiquidationTape({ className }: { className?: string }) {
  const { keeper, keeperUnreachable, now } = useApp();
  return <LiquidationTapeView tape={keeper?.tape} now={now} loading={!keeper && !keeperUnreachable} className={className} />;
}
