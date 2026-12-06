"use client";

/**
 * Applies a cover link (`/?wallet=…&symbol=…&autostart=1`, see cover-link.ts) to the Get Covered view
 * once, on a cold load: paste mode on that wallet, the linked symbol's position picked, the quote
 * brought on screen, and with `autostart=1` keyboard focus on the Activate key. It never presses it.
 *
 * The query is read from `window.location` after mount rather than through `useSearchParams`, so the
 * home page stays a static page. Each step goes through the view's own handlers, which refuse while
 * an open policy holds the card: an armed policy is never put away by a link.
 */
import { useEffect, useRef } from "react";
import { isSolanaAddress } from "./engine/guards";
import { linkedPositionId, linkWindow, parseCoverLink, type CoverLink } from "./cover-link";
import type { DurationPreset, PerpPosition } from "./types";
import { bringIntoView } from "./viewport";

/** A link whose wallet Phoenix has not answered for within this long is left alone. */
const LINK_PATIENCE_MS = 60_000;
/** How often the Activate key is checked for whether it can take focus yet. */
const FOCUS_POLL_MS = 400;

type Phase = "idle" | "reading" | "done";

export function useCoverLink(v: {
  /** The view has read back its saved state: nothing may be decided before. */
  ready: boolean;
  authority: string;
  livePositions: readonly PerpPosition[] | null;
  onMode: (m: "live") => void;
  onAuthority: (a: string) => void;
  onSelect: (id: string) => void;
  onDuration: (d: DurationPreset) => void;
}): void {
  const link = useRef<CoverLink | null>(null);
  const phase = useRef<Phase>("idle");
  const since = useRef(0);
  const moved = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // 1. Once: open paste mode on the linked wallet.
  useEffect(() => {
    if (!v.ready || phase.current !== "idle") return;
    // `window=1h` picks the cover window, with or without a wallet (Replay's link opens on 1h).
    const picked = linkWindow(new URLSearchParams(window.location.search).get("window"));
    if (picked) v.onDuration(picked);
    const l = parseCoverLink(window.location.search);
    if (!l) {
      phase.current = "done";
      return;
    }
    link.current = l;
    since.current = Date.now();
    phase.current = "reading";
    v.onMode("live");
    v.onAuthority(l.wallet);
    // A visitor who starts scrolling before Phoenix answers is not pulled back down.
    const stop = () => {
      moved.current = true;
    };
    const events = ["wheel", "touchmove", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, stop, { once: true, passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, stop));
  }, [v.ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2. When the wallet's positions are in hand: pick the linked one and bring the quote up.
  useEffect(() => {
    const l = link.current;
    if (phase.current !== "reading" || !l) return;
    if (Date.now() - since.current > LINK_PATIENCE_MS) {
      phase.current = "done";
      return;
    }
    // Not yet the linked wallet: step 1's change has not rendered, or the view refused it (an open
    // policy holds the card), or the visitor has typed another wallet. Nothing to do for any of those.
    if (v.authority !== l.wallet) return;
    const answered = !isSolanaAddress(l.wallet) || v.livePositions != null;
    if (!answered) return;
    const id = v.livePositions ? linkedPositionId(v.livePositions, l.symbol) : null;
    if (id) v.onSelect(id);
    const hasPosition = Boolean(v.livePositions && v.livePositions.length > 0);
    // With a position: the quote. Without one (no account, nothing open, a malformed address): the
    // paste flow, which says why in its own words.
    if (!moved.current) bringIntoView(document.getElementById(hasPosition ? "cover-quote" : "instrument"), { jump: true });
    phase.current = "done";
    if (hasPosition && l.autostart) focusWhenEnabled(timer, () => moved.current);
  }, [v.authority, v.livePositions]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );
}

/** 3. autostart: focus the Activate key as soon as it is enabled (quote ready, wallet funded). */
function focusWhenEnabled(timer: { current: ReturnType<typeof setInterval> | null }, moved: () => boolean): void {
  if (timer.current) clearInterval(timer.current);
  const started = Date.now();
  timer.current = setInterval(() => {
    const key = document.getElementById("activate-key") as HTMLButtonElement | null;
    const done = (key != null && !key.disabled) || Date.now() - started > LINK_PATIENCE_MS;
    if (key && !key.disabled) key.focus({ preventScroll: moved() });
    if (done && timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }, FOCUS_POLL_MS);
}
