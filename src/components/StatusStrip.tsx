"use client";

import { useApp } from "@/lib/app-context";
import { useScrollFocus } from "@/lib/use-scroll-focus";
import { RELEASE_LABEL, RELEASE_NOTE } from "@/lib/config";
import { keeperStatus, type KeeperTone } from "@/lib/engine/keeper-status";
import { assetStripStatus, tape24h, tapeFeedPaused, type StripTone } from "@/lib/home/strip";
import { SYMBOLS } from "@/lib/types";
import { Skeleton } from "./Skeleton";
import { WARN_TEXT } from "./ui";

const DOT: Record<KeeperTone, string> = {
  live: "bg-green pulse-dot",
  warn: "bg-orange",
  down: "bg-red",
  quiet: "bg-ink-3",
};

const TONE: Record<StripTone, string> = {
  ok: "text-ink",
  warn: WARN_TEXT,
  quiet: "text-ink-2",
};

/**
 * The control room's status strip, above the header on every page: the keeper, each asset's cover right
 * now, Phoenix liquidations over 24 hours (left out while that feed is paused), and the release label
 * (what this is: a public beta on devnet).
 * Every value is live, from the keeper state the app already polls (src/lib/home/strip.ts): a first read
 * in flight is a grey bar or "reading…", a failed one says "unavailable", zero is 0.
 *
 * One row. On a phone it scrolls sideways rather than wrap, and its first screen is laid out, not cut: the
 * release label at the left, the keeper at the right, then the first asset's name fading out at the edge
 * (`.strip-fade`), which is what says there is more to swipe to. The "Mainnet coming soon" note is for wider
 * screens. From `sm` up the label sits at the right end, and stays there when the row is longer than the
 * screen.
 * The row is as low as its words allow: with the bar and the row under it, the header at the top of the
 * page stays under 22% of a phone screen and 13% of a wide one (e2e/visual-audit.spec.ts). The badge's
 * padding is set inline: `.badge` is plain CSS, which utilities do not override.
 */
export function StatusStrip() {
  const { keeper, keeperUnreachable, now } = useApp();
  // Ticking is not the whole of "live": a keeper under its SOL floors refuses what a tap asks of it.
  const status = keeperStatus(keeper, keeperUnreachable);
  const liq = tape24h(keeper?.tape, now, !keeper && !keeperUnreachable);
  // On a phone the row scrolls sideways: then it is a tab stop of its own (lib/use-scroll-focus).
  const row = useScrollFocus<HTMLDivElement>();
  // A feed older than 30 minutes is not news to put above the header: the item goes, and the hero's tape says
  // "feed paused" once, with the way to the Wick Tape (trader walkthrough #21).
  const liqPaused = tapeFeedPaused(keeper?.tape, now);

  return (
    <div className="border-b border-line bg-bone" data-part="control-strip">
      <div
        ref={row}
        role="group"
        aria-label="Keeper and market status"
        className="scroll-x mono strip-fade mx-auto flex max-w-[1240px] items-center gap-x-6 py-1 pl-4 pr-8 text-[11px] font-medium uppercase leading-[16px] tracking-[0.06em] text-ink-2 sm:gap-x-7 sm:px-6">
        {/* A phone's first screen of the row: the label and the keeper, 27px short of the row, so the next
            asset's name (and no part of its status word) shows under the fade. From `sm` up this wrapper is
            not a box (`contents`). */}
        <div className="flex min-w-[calc(100%-27px)] shrink-0 items-center justify-between gap-x-6 sm:contents" data-part="strip-lead">
          {/* The release label: what this is and what is next, with no date. */}
          <span className="flex shrink-0 items-center gap-2 sm:sticky sm:right-0 sm:order-last sm:ml-auto sm:bg-bone sm:pl-3" data-part="release">
            <span className="badge" style={{ padding: "2px 8px", lineHeight: 1 }} data-part="release-badge" data-tour="beta">
              {RELEASE_LABEL}
            </span>
            <span className="hidden text-[9.5px] normal-case leading-none tracking-normal text-ink-3 sm:inline" data-part="release-note">
              {RELEASE_NOTE}
            </span>
          </span>
          <dl className="flex shrink-0 items-center" aria-label="System status">
            <div className="flex items-center gap-2">
              <span className={`h-[7px] w-[7px] rounded-full ${DOT[status.tone]}`} aria-hidden />
              <dt>KEEPER</dt>
              <dd className="font-bold text-ink" data-part="keeper-status" title={status.note ?? undefined}>
                {/* "—" is the first read still in flight: a grey bar, as for the numbers. */}
                {status.label === "—" ? <Skeleton w="2.4em" /> : status.label}
              </dd>
            </div>
          </dl>
        </div>
        <dl className="flex shrink-0 items-center gap-x-6 sm:gap-x-7" aria-label="Cover and liquidations">
          {SYMBOLS.map((s) => {
            const v = assetStripStatus(keeper, keeperUnreachable, s);
            return (
              <div key={s} className="flex items-center gap-1.5" data-part="strip-asset" data-asset={s}>
                <dt>{s}</dt>
                <span aria-hidden>·</span>
                <dd className={`font-bold ${TONE[v.tone]}`} title={v.note}>
                  {v.text}
                </dd>
              </div>
            );
          })}
          {!liqPaused && (
            <div className="flex items-center gap-1.5" data-part="strip-liq24" data-state={liq.state}>
              <dt>Phoenix liquidations 24h</dt>
              <span aria-hidden>·</span>
              <dd className={`font-bold ${TONE[liq.tone]}`}>{liq.text}</dd>
            </div>
          )}
        </dl>
      </div>
    </div>
  );
}
