"use client";

/**
 * The home page's one-row tape: the latest Phoenix liquidations as chips, between the hero and the story
 * panel. The same snapshot the Wick Tape reads (the `tape` in the keeper state the app already polls),
 * and the same honest states (src/lib/home/strip.ts): "reading…" until the keeper answers, "unavailable"
 * with no snapshot, a "stale" tag on one older than 30 minutes, and the plain sentence when the window
 * holds no liquidation. Each chip opens its transaction on Solscan mainnet; the link at the end goes to
 * the full Wick Tape list lower on the page (`#wick-tape`).
 *
 * `LiquidationTapeView` takes the snapshot as a prop and uses no hooks; `LiquidationTape` feeds it.
 */
import { useApp } from "@/lib/app-context";
import { fmtAgo } from "@/lib/format";
import { tapeChips, tapeRead } from "@/lib/home/strip";
import { isTapeSnapshot, solscanMainnetTx, type TapeSnapshot } from "@/lib/tape/tape";
import { fmtCst } from "./WickTapeView";
import { WARN_TEXT } from "./ui";

/** Where the full list lives on the home page. */
export const WICK_TAPE_ID = "wick-tape";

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
      {state === "stale" && t && (
        <span className="shrink-0" data-part="liq-tape-state">
          <span className={`font-bold ${WARN_TEXT}`}>stale</span> · last read {fmtCst(t.asOf)} ({fmtAgo(t.asOf, now)})
        </span>
      )}
      {t && state !== "loading" && chips.length === 0 && (
        <span className="shrink-0 text-ink-3" data-part="liq-tape-empty">
          No SOL, BTC or ETH liquidations in the window.
        </span>
      )}
      {chips.map((c) => (
        <a
          key={c.key}
          href={solscanMainnetTx(c.sig)}
          target="_blank"
          rel="noreferrer"
          data-part="liq-tape-chip"
          title="Open this liquidation on Solscan (mainnet)"
          className="inline-flex min-h-[44px] shrink-0 items-center no-underline sm:min-h-0"
        >
          <span className="rounded-md border border-line bg-card px-2.5 py-1.5 text-ink-2 hover:border-edge-soft hover:text-ink">{c.text}</span>
        </a>
      ))}
      <a
        href={`#${WICK_TAPE_ID}`}
        data-part="liq-tape-more"
        className="ml-auto inline-flex min-h-[44px] shrink-0 items-center pl-3 font-bold text-ink underline decoration-orange decoration-[1.5px] underline-offset-[4px] hover:text-orange"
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
